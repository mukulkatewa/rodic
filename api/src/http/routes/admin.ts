import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { withTx, type Pool } from '../../db/pool.js';
import { parseOrThrow } from '../../domain/grievances.js';
import { getSettings, updateSettings } from '../../domain/settings.js';
import { addHoliday, removeHoliday } from '../../domain/holidays.js';
import { writeAudit } from '../../domain/audit.js';
import { CATEGORIES, DomainError, NotFoundError, ValidationError } from '../../domain/types.js';
import { clock } from '../../sla/clock.js';
import { config } from '../../config.js';
import type { AppHooks } from '../app.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export function adminRoutes(pool: Pool, hooks: AppHooks): Router {
  const r = Router();
  const now = () => clock.now(pool);

  // ---------------------------------------------------------------- test clock
  r.get('/clock', async (_req, res) => {
    res.json({ realNow: new Date(), appNow: await clock.now(pool), offsetMs: await clock.offsetMs(pool), enabled: config.devClock });
  });

  r.post('/clock', async (req, res) => {
    const body = parseOrThrow(
      z.object({ set: z.string().datetime({ offset: true }).optional(), advanceMs: z.number().int().optional(), reset: z.boolean().optional() }),
      req.body,
    );
    const before = await clock.now(pool);
    if (body.reset) await clock.reset(pool);
    else if (body.set) await clock.set(pool, new Date(body.set));
    else if (body.advanceMs !== undefined) await clock.advance(pool, body.advanceMs);
    else throw new ValidationError('Give set, advanceMs or reset');
    const after = await clock.now(pool);
    await writeAudit(pool, { actorId: req.user!.id, entity: 'clock', entityId: 0, action: 'CLOCK_CHANGED', changes: [{ field: 'app_now', old: before, new: after }], at: after });
    // Run the escalation worker right away so the panel sees the result without waiting for a tick.
    const sweep = hooks.afterClockChange ? await hooks.afterClockChange() : null;
    res.json({ realNow: new Date(), appNow: await clock.now(pool), offsetMs: await clock.offsetMs(pool), enabled: config.devClock, sweep });
  });

  // ---------------------------------------------------------------- settings (variants)
  r.get('/settings', async (_req, res) => res.json(await getSettings(pool)));
  r.put('/settings', async (req, res) => {
    const patch = parseOrThrow(
      z.object({
        variantA: z.boolean().optional(), variantB: z.boolean().optional(), variantC: z.boolean().optional(), variantD: z.boolean().optional(),
        variantAThreshold: z.number().positive().max(1e12).optional(),
      }).strict(),
      req.body,
    );
    res.json(await updateSettings(pool, patch, req.user!.id, await now()));
  });

  // ---------------------------------------------------------------- demo reset (dev mode only)
  r.post('/demo/reset', async (_req, res) => {
    if (!config.devClock) throw new DomainError(403, 'DEV_ONLY', 'Resetting the demo data is only possible in dev mode');
    const { resetDemo } = await import('../../db/seed.js');
    await resetDemo(pool);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- users
  r.get('/users', async (_req, res) => {
    const u = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.designation, u.officer_level, u.active, u.company_id, c.name AS company
         FROM users u LEFT JOIN companies c ON c.id = u.company_id ORDER BY u.role, u.officer_level NULLS LAST, u.name`,
    );
    res.json(u.rows.map((x) => ({ id: x.id, name: x.name, email: x.email, role: x.role, designation: x.designation, officerLevel: x.officer_level, active: x.active, companyId: x.company_id, company: x.company })));
  });

  const userSchema = z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().toLowerCase().email().or(z.string().trim().toLowerCase().regex(/^[^\s@]+@[^\s@]+$/)),
    password: z.string().min(8, 'At least 8 characters').max(100),
    role: z.enum(['CONTRACTOR', 'OFFICER', 'ADMIN']),
    companyId: z.number().int().positive().optional(),
    designation: z.string().trim().max(100).optional(),
    officerLevel: z.number().int().min(1).max(3).optional(),
  });

  r.post('/users', async (req, res) => {
    const b = parseOrThrow(userSchema, req.body);
    if (b.role === 'CONTRACTOR' && !b.companyId) throw new ValidationError('Contractors need a company', { companyId: 'Required' });
    const exists = await pool.query(`SELECT 1 FROM users WHERE lower(email) = $1`, [b.email]);
    if (exists.rowCount) throw new DomainError(409, 'EMAIL_TAKEN', 'A user with this email already exists');
    const hash = await bcrypt.hash(b.password, 10);
    const u = (await pool.query(
      `INSERT INTO users(name, email, password_hash, role, company_id, designation, officer_level) VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, name, email, role, company_id, designation, officer_level, active`,
      [b.name, b.email, hash, b.role, b.companyId ?? null, b.designation ?? null, b.officerLevel ?? null],
    )).rows[0];
    await writeAudit(pool, { actorId: req.user!.id, entity: 'user', entityId: u.id, action: 'USER_CREATED', changes: [{ field: 'email', old: null, new: u.email }], at: await now() });
    res.status(201).json(u);
  });

  r.patch('/users/:id', async (req, res) => {
    const b = parseOrThrow(
      z.object({ name: z.string().trim().min(2).max(100).optional(), active: z.boolean().optional(), password: z.string().min(8).max(100).optional(), designation: z.string().max(100).optional() }).strict(),
      req.body,
    );
    const id = Number(req.params.id);
    const old = (await pool.query(`SELECT * FROM users WHERE id=$1`, [id])).rows[0];
    if (!old) throw new NotFoundError('User not found');
    const at = await now();
    if (b.name !== undefined) await pool.query(`UPDATE users SET name=$2 WHERE id=$1`, [id, b.name]);
    if (b.designation !== undefined) await pool.query(`UPDATE users SET designation=$2 WHERE id=$1`, [id, b.designation]);
    if (b.active !== undefined) await pool.query(`UPDATE users SET active=$2 WHERE id=$1`, [id, b.active]);
    if (b.password) await pool.query(`UPDATE users SET password_hash=$2 WHERE id=$1`, [id, await bcrypt.hash(b.password, 10)]);
    await writeAudit(pool, {
      actorId: req.user!.id, entity: 'user', entityId: id, action: 'USER_UPDATED', at,
      changes: [
        ...(b.name !== undefined ? [{ field: 'name', old: old.name, new: b.name }] : []),
        ...(b.active !== undefined ? [{ field: 'active', old: old.active, new: b.active }] : []),
        ...(b.password ? [{ field: 'password', old: '***', new: '***' }] : []),
      ],
    });
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- companies & packages
  r.get('/companies', async (_req, res) => res.json((await pool.query(`SELECT id, name, type FROM companies ORDER BY type, name`)).rows));
  r.post('/companies', async (req, res) => {
    const b = parseOrThrow(z.object({ name: z.string().trim().min(2).max(200), type: z.enum(['CONTRACTOR', 'CLIENT']) }), req.body);
    const c = (await pool.query(`INSERT INTO companies(name, type) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING RETURNING *`, [b.name, b.type])).rows[0];
    if (!c) throw new DomainError(409, 'EXISTS', 'A company with this name already exists');
    res.status(201).json(c);
  });

  r.get('/packages', async (_req, res) => {
    res.json((await pool.query(
      `SELECT p.id, p.code, p.name, p.chainage_from AS "chainageFrom", p.chainage_to AS "chainageTo", p.contractor_company_id AS "companyId", c.name AS contractor
         FROM packages p JOIN companies c ON c.id = p.contractor_company_id ORDER BY p.code`,
    )).rows);
  });
  const chainage = z.string().trim().regex(/^\d{1,4}\+\d{3}$/, 'Use km+m, e.g. 12+300').optional();
  r.post('/packages', async (req, res) => {
    const b = parseOrThrow(z.object({ code: z.string().trim().min(2).max(30), name: z.string().trim().min(2).max(200), companyId: z.number().int().positive(), chainageFrom: chainage, chainageTo: chainage }), req.body);
    const dup = await pool.query(`SELECT 1 FROM packages WHERE code=$1`, [b.code]);
    if (dup.rowCount) throw new DomainError(409, 'EXISTS', 'Package code already exists');
    const p = (await pool.query(
      `INSERT INTO packages(code, name, contractor_company_id, chainage_from, chainage_to) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [b.code, b.name, b.companyId, b.chainageFrom ?? null, b.chainageTo ?? null],
    )).rows[0];
    await writeAudit(pool, { actorId: req.user!.id, entity: 'package', entityId: p.id, action: 'PACKAGE_CREATED', changes: [{ field: 'code', old: null, new: p.code }], at: await now() });
    res.status(201).json(p);
  });

  // ---------------------------------------------------------------- routing table
  r.get('/routing', async (_req, res) => {
    res.json((await pool.query(
      `SELECT r.package_id AS "packageId", p.code AS "packageCode", r.category, r.level, r.officer_id AS "officerId", u.name AS officer, r.updated_at AS "updatedAt"
         FROM routing_rules r JOIN packages p ON p.id = r.package_id JOIN users u ON u.id = r.officer_id
        ORDER BY p.code, r.category, r.level`,
    )).rows);
  });
  r.put('/routing', async (req, res) => {
    const b = parseOrThrow(z.object({ packageId: z.number().int().positive(), category: z.enum(CATEGORIES), level: z.number().int().min(1).max(3), officerId: z.number().int().positive() }), req.body);
    const officer = (await pool.query(`SELECT id FROM users WHERE id=$1 AND role='OFFICER' AND active`, [b.officerId])).rows[0];
    if (!officer) throw new ValidationError('Pick an active officer', { officerId: 'Not an officer' });
    await withTx(pool, async (c) => {
      const old = (await c.query(`SELECT officer_id FROM routing_rules WHERE package_id=$1 AND category=$2 AND level=$3`, [b.packageId, b.category, b.level])).rows[0];
      await c.query(
        `INSERT INTO routing_rules(package_id, category, level, officer_id, updated_at) VALUES ($1,$2,$3,$4, now())
         ON CONFLICT (package_id, category, level) DO UPDATE SET officer_id = EXCLUDED.officer_id, updated_at = now()`,
        [b.packageId, b.category, b.level, b.officerId],
      );
      await writeAudit(c, {
        actorId: req.user!.id, entity: 'routing', entityId: b.packageId, action: 'ROUTING_UPDATED', at: await clock.now(c),
        changes: [{ field: `${b.category}/L${b.level}`, old: old?.officer_id ?? null, new: b.officerId }],
      });
    });
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- holidays
  r.get('/holidays', async (_req, res) => res.json((await pool.query(`SELECT date, name FROM holidays ORDER BY date`)).rows));
  r.post('/holidays', async (req, res) => {
    const b = parseOrThrow(z.object({ date: isoDate, name: z.string().trim().min(1).max(100) }), req.body);
    const recomputed = await withTx(pool, (c) => addHoliday(c, b.date, b.name, req.user!.id));
    res.status(201).json({ ok: true, recomputed });
  });
  r.delete('/holidays/:date', async (req, res) => {
    const recomputed = await withTx(pool, (c) => removeHoliday(c, String(req.params.date), req.user!.id));
    res.json({ ok: true, recomputed });
  });

  // ---------------------------------------------------------------- officer leave (variant D)
  r.get('/leave', async (_req, res) => {
    res.json((await pool.query(
      `SELECT l.id, l.officer_id AS "officerId", o.name AS officer, l.from_date AS "fromDate", l.to_date AS "toDate",
              l.alternate_officer_id AS "alternateOfficerId", a.name AS alternate, l.reason
         FROM officer_leave l JOIN users o ON o.id = l.officer_id JOIN users a ON a.id = l.alternate_officer_id ORDER BY l.from_date DESC`,
    )).rows);
  });
  r.post('/leave', async (req, res) => {
    const b = parseOrThrow(
      z.object({ officerId: z.number().int().positive(), fromDate: isoDate, toDate: isoDate, alternateOfficerId: z.number().int().positive(), reason: z.string().max(200).optional() })
        .refine((x) => x.toDate >= x.fromDate, { message: 'End date must be on or after the start date', path: ['toDate'] })
        .refine((x) => x.alternateOfficerId !== x.officerId, { message: 'The alternate must be a different officer', path: ['alternateOfficerId'] }),
      req.body,
    );
    const officers = await pool.query(`SELECT id FROM users WHERE id = ANY($1) AND role='OFFICER'`, [[b.officerId, b.alternateOfficerId]]);
    if (officers.rowCount !== 2) throw new ValidationError('Both people must be officers');
    const l = (await pool.query(
      `INSERT INTO officer_leave(officer_id, from_date, to_date, alternate_officer_id, reason) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [b.officerId, b.fromDate, b.toDate, b.alternateOfficerId, b.reason ?? null],
    )).rows[0];
    await writeAudit(pool, { actorId: req.user!.id, entity: 'leave', entityId: l.id, action: 'LEAVE_ADDED', changes: [{ field: 'period', old: null, new: `${b.fromDate}..${b.toDate}` }], at: await now() });
    res.status(201).json({ id: l.id });
  });
  r.delete('/leave/:id', async (req, res) => {
    const d = await pool.query(`DELETE FROM officer_leave WHERE id=$1 RETURNING id`, [Number(req.params.id)]);
    if (!d.rowCount) throw new NotFoundError('Leave not found');
    await writeAudit(pool, { actorId: req.user!.id, entity: 'leave', entityId: Number(req.params.id), action: 'LEAVE_REMOVED', at: await now() });
    res.status(204).end();
  });

  // ---------------------------------------------------------------- audit & outbox
  r.get('/audit', async (req, res) => {
    const q = parseOrThrow(z.object({ entity: z.string().max(40).optional(), entityId: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(1000).default(300) }), req.query);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.entity) { params.push(q.entity); where.push(`a.entity = $${params.length}`); }
    if (q.entityId) { params.push(q.entityId); where.push(`a.entity_id = $${params.length}`); }
    const rows = await pool.query(
      `SELECT a.id, a.at_clock AS "at", a.at_real AS "atReal", a.entity, a.entity_id AS "entityId", a.action, a.field, a.old_value AS "old", a.new_value AS "new",
              coalesce(u.name, 'System') AS actor, g.number AS "grievanceNumber"
         FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
         LEFT JOIN grievances g ON a.entity = 'grievance' AND g.id = a.entity_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${q.limit}`,
      params,
    );
    res.json({ items: rows.rows });
  });

  r.get('/outbox', async (_req, res) => {
    const rows = await pool.query(
      `SELECT n.id, n.channel, n.subject, n.body, n.created_at AS "createdAt", n.read_at AS "readAt", u.name AS "to", u.email, g.number AS "grievanceNumber"
         FROM notifications n JOIN users u ON u.id = n.user_id LEFT JOIN grievances g ON g.id = n.grievance_id
        ORDER BY n.id DESC LIMIT 500`,
    );
    res.json({ items: rows.rows });
  });

  return r;
}
