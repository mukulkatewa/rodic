/**
 * Grievance lifecycle. Every change of status goes through this file, inside a transaction,
 * and is written to the audit trail and the notification outbox.
 */
import { z } from 'zod';
import { DateTime } from 'luxon';
import type { PoolClient, Queryable } from '../db/pool.js';
import { clock } from '../sla/clock.js';
import { computeDue, loadHolidays, levelLength, SLA, toUnits } from '../sla/deadlines.js';
import { ZONE } from '../sla/calendar.js';
import { getSettings } from './settings.js';
import { assignLevel, snapshotRouting } from './routing.js';
import { recordChange } from './events.js';
import {
  CATEGORIES, ForbiddenError, NotFoundError, ValidationError, CATEGORY_LABELS,
  type GrievanceRow, type User,
} from './types.js';

export const newGrievanceSchema = z.object({
  packageId: z.coerce.number().int().positive(),
  category: z.enum(CATEGORIES),
  subject: z.string().trim().min(3, 'At least 3 characters').max(200, 'At most 200 characters'),
  description: z.string().trim().min(1, 'Required').max(5000, 'At most 5000 characters'),
  amount: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : v),
    z.coerce.number({ message: 'Must be a number' }).finite('Must be a number').min(0, 'Cannot be negative').max(1e13, 'Too large').optional(),
  ),
  reference: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(100).optional()),
  linkedGrievanceId: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
});
export type NewGrievanceInput = z.input<typeof newGrievanceSchema>;

export function parseOrThrow<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const issue of r.error.issues) fields[issue.path.join('.') || '_'] = issue.message;
  throw new ValidationError('Please correct the highlighted fields', fields);
}

export async function getGrievance(db: Queryable, id: number, forUpdate = false): Promise<GrievanceRow> {
  const r = await db.query(`SELECT * FROM grievances WHERE id=$1 ${forUpdate ? 'FOR UPDATE' : ''}`, [id]);
  if (!r.rows[0]) throw new NotFoundError('Grievance not found');
  return r.rows[0];
}

export async function createGrievance(c: PoolClient, raw: NewGrievanceInput, actor: User): Promise<GrievanceRow> {
  if (actor.role !== 'CONTRACTOR' || !actor.company_id) throw new ForbiddenError('Only contractors can raise grievances');
  const input = parseOrThrow(newGrievanceSchema, raw);

  const pkg = (await c.query(`SELECT * FROM packages WHERE id=$1`, [input.packageId])).rows[0];
  if (!pkg || pkg.contractor_company_id !== actor.company_id) throw new ForbiddenError('This package does not belong to your company');
  if (input.linkedGrievanceId) {
    const l = (await c.query(`SELECT company_id FROM grievances WHERE id=$1`, [input.linkedGrievanceId])).rows[0];
    if (!l || l.company_id !== actor.company_id) throw new ValidationError('Linked grievance not found', { linkedGrievanceId: 'Not found' });
  }

  const now = await clock.now(c);
  const rules = await getSettings(c);
  const h = await loadHolidays(c);
  const mode = rules.variantB ? 'HOURS' : 'DAYS';
  // Variant A: big claims skip Level 1.
  const startLevel = rules.variantA && input.amount !== undefined && input.amount > rules.variantAThreshold ? 2 : 1;
  const slaLength = levelLength(startLevel, mode);
  const ackLength = startLevel === 1 ? toUnits(SLA.ACK, mode) : null;
  const due = computeDue({ mode, anchorAt: now, anchorRule: 'START', length: slaLength, paused: 0 }, h);
  const ackDue = ackLength ? computeDue({ mode, anchorAt: now, anchorRule: 'START', length: ackLength, paused: 0 }, h).originalDue : null;

  const seq = (await c.query(`SELECT nextval('grievance_number_seq') AS n`)).rows[0].n;
  const number = `GRV-${DateTime.fromJSDate(now, { zone: ZONE }).year}-${String(seq).padStart(4, '0')}`;

  const g: GrievanceRow = (
    await c.query(
      `INSERT INTO grievances(number, company_id, raised_by, package_id, category, subject, description, amount, reference,
         status, current_level, sla_mode, rules, submitted_at, sla_anchor_at, sla_anchor_rule, sla_length, ack_length,
         ack_due_at, original_due_at, current_due_at, linked_grievance_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'SUBMITTED',$10,$11,$12,$13,$13,'START',$14,$15,$16,$17,$18,$19) RETURNING *`,
      [number, actor.company_id, actor.id, input.packageId, input.category, input.subject, input.description, input.amount ?? null,
        input.reference ?? null, startLevel, mode, JSON.stringify(rules), now, slaLength, ackLength, ackDue, due.originalDue, due.currentDue,
        input.linkedGrievanceId ?? null],
    )
  ).rows[0];

  await snapshotRouting(c, g.id, input.packageId, input.category);
  const { actualId } = await assignLevel(c, g, startLevel, now, rules, 'CREATED');
  await c.query(`INSERT INTO messages(grievance_id, author_id, kind, body, created_at) VALUES ($1,$2,'SUBMISSION',$3,$4)`, [g.id, actor.id, input.description, now]);
  await recordChange(c, {
    actorId: actor.id, entity: 'grievance', entityId: g.id, action: 'CREATED', at: now,
    changes: [
      { field: 'status', old: null, new: 'SUBMITTED' },
      { field: 'current_level', old: null, new: startLevel },
      { field: 'current_due_at', old: null, new: due.currentDue },
    ],
    notify: {
      userIds: [actor.id, actualId], grievanceId: g.id,
      subject: `${number} received: ${CATEGORY_LABELS[input.category]}`,
      body: `Grievance "${input.subject}" was submitted${startLevel === 2 ? ' and routed directly to Level 2 (amount above threshold)' : ''}.`,
    },
  });
  return getGrievance(c, g.id);
}
