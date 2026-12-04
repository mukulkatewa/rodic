import { Router, type Request } from 'express';
import { z } from 'zod';
import { withTx, type Pool } from '../../db/pool.js';
import { createGrievance, parseOrThrow, transition } from '../../domain/grievances.js';
import { findDuplicates } from '../../domain/duplicates.js';
import { writeAudit } from '../../domain/audit.js';
import { CATEGORIES, STATUSES, ValidationError, ForbiddenError } from '../../domain/types.js';
import { clock } from '../../sla/clock.js';
import { requireRole } from '../auth.js';
import { acceptFiles, filesOf, saveAttachments } from '../uploads.js';
import { ACTION_SLUGS, OFFICER_SCOPE, grievanceView, listItem, loadVisible } from '../views.js';

const idOf = (req: Request) => Number(req.params.id);

const listQuery = z.object({
  status: z.enum(STATUSES).optional(),
  level: z.coerce.number().int().min(1).max(3).optional(),
  category: z.enum(CATEGORIES).optional(),
  packageId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(100).optional(),
  mine: z.enum(['1', 'true']).optional(),
  breached: z.enum(['1', 'true']).optional(),
  open: z.enum(['1', 'true']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export function grievanceRoutes(pool: Pool): Router {
  const r = Router();

  r.get('/', async (req, res) => {
    const q = parseOrThrow(listQuery, req.query);
    const user = req.user!;
    const where: string[] = [];
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v); return '$' + params.length; };

    if (user.role === 'CONTRACTOR') where.push(`g.company_id = ${p(user.company_id)}`);
    else if (user.role === 'OFFICER') where.push(OFFICER_SCOPE.replaceAll('$OFFICER', p(user.id)));
    if (q.status) where.push(`g.status = ${p(q.status)}`);
    if (q.level) where.push(`g.current_level = ${p(q.level)}`);
    if (q.category) where.push(`g.category = ${p(q.category)}`);
    if (q.packageId) where.push(`g.package_id = ${p(q.packageId)}`);
    if (q.mine) where.push(`g.assigned_officer_id = ${p(user.id)}`);
    if (q.breached) where.push(`g.breached`);
    if (q.open) where.push(`g.status <> 'CLOSED'`);
    if (q.q) where.push(`(g.number ILIKE ${p('%' + q.q + '%')} OR g.subject ILIKE $${params.length} OR g.reference ILIKE $${params.length})`);
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';

    const total = (await pool.query(`SELECT count(*)::int AS n FROM grievances g ${w}`, params)).rows[0].n;
    const rows = await pool.query(
      `SELECT g.*, pk.code AS package_code, pk.name AS package_name, co.name AS company_name, u.name AS officer_name
         FROM grievances g
         JOIN packages pk ON pk.id = g.package_id
         JOIN companies co ON co.id = g.company_id
         LEFT JOIN users u ON u.id = g.assigned_officer_id
         ${w}
        ORDER BY g.submitted_at DESC, g.id DESC
        LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      params,
    );
    res.json({ items: rows.rows.map(listItem), total, page: q.page, pageSize: q.pageSize });
  });

  r.post('/duplicate-check', requireRole('CONTRACTOR'), async (req, res) => {
    const body = parseOrThrow(
      z.object({ packageId: z.coerce.number().int().positive(), category: z.enum(CATEGORIES), subject: z.string().trim().min(3).max(200) }),
      req.body,
    );
    const matches = await findDuplicates(pool, { companyId: req.user!.company_id!, ...body });
    res.json({ matches });
  });

  r.post('/', requireRole('CONTRACTOR'), acceptFiles, async (req, res) => {
    const files = filesOf(req);
    const g = await withTx(pool, async (c) => {
      const created = await createGrievance(c, req.body, req.user!);
      if (files.length) {
        const m = (await c.query(`SELECT id FROM messages WHERE grievance_id=$1 AND kind='SUBMISSION'`, [created.id])).rows[0];
        await saveAttachments(c, files, { grievanceId: created.id, uploadedBy: req.user!.id, at: created.submitted_at, visibility: 'PUBLIC', messageId: m?.id });
      }
      return created;
    });
    res.status(201).json(await grievanceView(pool, g, req.user!));
  });

  r.get('/:id', async (req, res) => {
    const g = await loadVisible(pool, idOf(req), req.user!);
    res.json(await grievanceView(pool, g, req.user!));
  });

  r.post('/:id/actions/:action', acceptFiles, async (req, res) => {
    const action = ACTION_SLUGS[String(req.params.action)];
    if (!action) throw new ValidationError(`Unknown action "${req.params.action}"`);
    await loadVisible(pool, idOf(req), req.user!); // 404 for anything the user may not see
    const files = filesOf(req);
    const user = req.user!;
    const g = await transition(pool, idOf(req), action, user, req.body ?? {}, async (c, updated, messageId) => {
      if (!files.length) return;
      if (!messageId) throw new ValidationError('Add a message to go with the attachment', { message: 'Required with attachments' });
      await saveAttachments(c, files, { grievanceId: updated.id, uploadedBy: user.id, at: await clock.now(c), visibility: 'PUBLIC', messageId });
    });
    res.json(await grievanceView(pool, g, user));
  });

  // ---------- internal notes: officers and admin only. Role check runs BEFORE anything is loaded. ----------
  r.get('/:id/internal-notes', requireRole('OFFICER', 'ADMIN'), async (req, res) => {
    const g = await loadVisible(pool, idOf(req), req.user!);
    const notes = await pool.query(
      `SELECT n.id, n.body, n.created_at, u.name AS author FROM internal_notes n JOIN users u ON u.id = n.author_id WHERE n.grievance_id=$1 ORDER BY n.id`,
      [g.id],
    );
    res.json({ items: notes.rows.map((n) => ({ id: n.id, body: n.body, createdAt: n.created_at, author: n.author })) });
  });

  r.post('/:id/internal-notes', requireRole('OFFICER', 'ADMIN'), acceptFiles, async (req, res) => {
    const user = req.user!;
    if (user.role === 'CONTRACTOR') throw new ForbiddenError(); // belt and braces
    const { body } = parseOrThrow(z.object({ body: z.string().trim().min(1, 'Required').max(5000) }), req.body ?? {});
    const g = await loadVisible(pool, idOf(req), user);
    const files = filesOf(req);
    const note = await withTx(pool, async (c) => {
      const now = await clock.now(c);
      const n = (await c.query(
        `INSERT INTO internal_notes(grievance_id, author_id, body, created_at) VALUES ($1,$2,$3,$4) RETURNING id, body, created_at`,
        [g.id, user.id, body, now],
      )).rows[0];
      await saveAttachments(c, files, { grievanceId: g.id, uploadedBy: user.id, at: now, visibility: 'INTERNAL', internalNoteId: n.id });
      // Audited under its own entity so it never appears in the contractor's history.
      await writeAudit(c, { actorId: user.id, entity: 'internal_note', entityId: n.id, action: 'INTERNAL_NOTE_ADDED', changes: [{ field: 'grievance_id', old: null, new: g.id }], at: now });
      const atts = await c.query(`SELECT id, filename, mime, size FROM attachments WHERE internal_note_id=$1 ORDER BY id`, [n.id]);
      return { id: n.id, body: n.body, createdAt: n.created_at, author: user.name, attachments: atts.rows };
    });
    res.status(201).json(note);
  });

  return r;
}
