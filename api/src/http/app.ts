import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import path from 'node:path';
import type { Pool } from '../db/pool.js';
import { config } from '../config.js';
import { DomainError, NotFoundError } from '../domain/types.js';
import { loginHandler, registerHandler, publicUser, requireAuth, requireRole } from './auth.js';
import { grievanceRoutes } from './routes/grievances.js';
import { loadVisible } from './views.js';
import { adminRoutes } from './routes/admin.js';
import { exportRoutes } from './routes/exports.js';
import { clock } from '../sla/clock.js';
import { getDashboard } from '../domain/dashboard.js';
import { getSettings } from '../domain/settings.js';

export interface AppHooks {
  /** Called after an admin moves the test clock (server.ts wires it to an immediate sweep). */
  afterClockChange?: () => Promise<unknown>;
}

export function buildApp(pool: Pool, hooks: AppHooks = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true, instance: config.instanceId });
  });
  app.post('/api/auth/login', loginHandler(pool));
  app.post('/api/auth/register', registerHandler(pool));

  // Everything below requires a signed-in user.
  app.use('/api', requireAuth(pool));
  app.get('/api/me', async (req, res) => res.json(await publicUser(pool, req.user!)));

  app.get('/api/packages', async (req, res) => {
    const u = req.user!;
    const r = u.role === 'CONTRACTOR'
      ? await pool.query(`SELECT id, code, name, chainage_from, chainage_to FROM packages WHERE contractor_company_id=$1 ORDER BY code`, [u.company_id])
      : await pool.query(`SELECT p.id, p.code, p.name, p.chainage_from, p.chainage_to, c.name AS contractor FROM packages p JOIN companies c ON c.id = p.contractor_company_id ORDER BY p.code`);
    res.json(r.rows.map((p) => ({ id: p.id, code: p.code, name: p.name, chainageFrom: p.chainage_from, chainageTo: p.chainage_to, contractor: p.contractor })));
  });

  app.use('/api/grievances', grievanceRoutes(pool));

  app.get('/api/attachments/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new NotFoundError('File not found');
    const a = (await pool.query(`SELECT * FROM attachments WHERE id=$1`, [id])).rows[0];
    if (!a) throw new NotFoundError('File not found');
    try {
      await loadVisible(pool, a.grievance_id, req.user!);
    } catch {
      throw new NotFoundError('File not found');
    }
    if (a.visibility === 'INTERNAL' && req.user!.role === 'CONTRACTOR') throw new NotFoundError('File not found');
    res.setHeader('Content-Type', a.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(a.filename)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(a.content);
  });

  app.use('/api/admin', requireRole('ADMIN'));
  mountLater(app, pool, hooks);

  app.use('/api', (_req, _res, next) => next(new NotFoundError('No such endpoint')));

  const web = config.webDist;
  if (web) {
    app.use('/assets', express.static(path.join(web, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(web, { index: false }));
    app.get(/^(?!\/api(\/|$)).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(path.resolve(web), 'index.html'));
    });
  }

  // One error format for the whole API.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, fields: err.fields } });
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON body' } });
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'The request body is too large' } });
    }
    // Postgres: bad number or id ('abc', out of range) and references to records that do not exist.
    const pg = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (pg === '22P02' || pg === '22003') {
      return res.status(400).json({ error: { code: 'VALIDATION', message: 'An id or number in the request is not valid' } });
    }
    if (pg === '23503') {
      return res.status(400).json({ error: { code: 'VALIDATION', message: 'The request refers to a record that does not exist' } });
    }
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
  });
  return app;
}

function mountLater(app: express.Express, pool: Pool, hooks: AppHooks): void {
  app.use('/api/admin', adminRoutes(pool, hooks));
  app.use('/api', exportRoutes(pool));

  app.get('/api/clock', async (_req, res) => {
    const rules = await getSettings(pool);
    res.json({
      appNow: await clock.now(pool), offsetMs: await clock.offsetMs(pool), devClock: config.devClock,
      // Shown on the raise form so a contractor knows a big claim goes straight to Level 2.
      rules: { variantA: rules.variantA, variantAThreshold: rules.variantAThreshold, variantB: rules.variantB },
    });
  });

  app.get('/api/dashboard', requireRole('OFFICER', 'ADMIN'), async (_req, res) => {
    res.json(await getDashboard(pool));
  });

  // Notifications screen: the user's own in-app messages only.
  app.get('/api/notifications', async (req, res) => {
    const rows = await pool.query(
      `SELECT n.id, n.subject, n.body, n.created_at AS "createdAt", n.read_at AS "readAt", n.grievance_id AS "grievanceId", g.number AS "grievanceNumber"
         FROM notifications n LEFT JOIN grievances g ON g.id = n.grievance_id
        WHERE n.user_id = $1 AND n.channel = 'IN_APP' ORDER BY n.created_at DESC, n.id DESC LIMIT 200`,
      [req.user!.id],
    );
    const unread = (await pool.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND channel='IN_APP' AND read_at IS NULL`, [req.user!.id])).rows[0].n;
    res.json({ items: rows.rows, unread });
  });
  app.post('/api/notifications/read-all', async (req, res) => {
    await pool.query(`UPDATE notifications SET read_at = now() WHERE user_id=$1 AND channel='IN_APP' AND read_at IS NULL`, [req.user!.id]);
    res.json({ ok: true });
  });
  app.post('/api/notifications/:id/read', async (req, res) => {
    const r = await pool.query(`UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE id=$1 AND user_id=$2 RETURNING id`, [Number(req.params.id), req.user!.id]);
    if (!r.rowCount) throw new NotFoundError('Notification not found');
    res.json({ ok: true });
  });
}
