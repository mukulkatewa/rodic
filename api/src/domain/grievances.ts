/**
 * Grievance lifecycle. Every change of status goes through this file, inside a transaction,
 * and is written to the audit trail and the notification outbox.
 */
import { z } from 'zod';
import { DateTime } from 'luxon';
import { withTx, type Pool, type PoolClient, type Queryable } from '../db/pool.js';
import { clock } from '../sla/clock.js';
import { computeDue, loadHolidays, levelLength, pausedUnits, SLA, toUnits, windowEnd } from '../sla/deadlines.js';
import { ZONE } from '../sla/calendar.js';
import { getSettings } from './settings.js';
import { assignLevel, snapshotRouting } from './routing.js';
import { recordChange } from './events.js';
import type { Change } from './audit.js';
import {
  CATEGORIES, ForbiddenError, NotFoundError, ValidationError, InvalidTransitionError, CATEGORY_LABELS,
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

// ------------------------------------------------------------------ state machine

export const ACTIONS = [
  'ACKNOWLEDGE', 'START_REVIEW', 'REQUEST_INFO', 'CONTRACTOR_REPLY', 'WITHDRAW_REQUEST', 'RESOLVE', 'ACCEPT', 'DISPUTE',
] as const;
export type Action = (typeof ACTIONS)[number];

type Who = 'OFFICER' | 'CONTRACTOR';
interface Rule {
  from: GrievanceRow['status'][];
  to: GrievanceRow['status'];
  who: Who;
  messageKind?: string;
  messageRequired?: boolean;
  label: string;
}

/** The whole status flow on one screen. */
export const TRANSITIONS: Record<Action, Rule> = {
  ACKNOWLEDGE: { from: ['SUBMITTED'], to: 'ACKNOWLEDGED', who: 'OFFICER', messageKind: 'ACKNOWLEDGEMENT', label: 'Acknowledged' },
  START_REVIEW: { from: ['ACKNOWLEDGED', 'REOPENED'], to: 'UNDER_REVIEW', who: 'OFFICER', messageKind: 'UPDATE', label: 'Under review' },
  REQUEST_INFO: { from: ['ACKNOWLEDGED', 'UNDER_REVIEW', 'REOPENED'], to: 'AWAITING_CONTRACTOR', who: 'OFFICER', messageKind: 'INFO_REQUEST', messageRequired: true, label: 'Information requested' },
  CONTRACTOR_REPLY: { from: ['AWAITING_CONTRACTOR'], to: 'UNDER_REVIEW', who: 'CONTRACTOR', messageKind: 'CONTRACTOR_REPLY', messageRequired: true, label: 'Contractor replied' },
  WITHDRAW_REQUEST: { from: ['AWAITING_CONTRACTOR'], to: 'UNDER_REVIEW', who: 'OFFICER', messageKind: 'UPDATE', label: 'Information request withdrawn' },
  RESOLVE: { from: ['ACKNOWLEDGED', 'UNDER_REVIEW', 'REOPENED'], to: 'RESOLVED', who: 'OFFICER', messageKind: 'RESOLUTION', messageRequired: true, label: 'Resolved' },
  ACCEPT: { from: ['RESOLVED'], to: 'CLOSED', who: 'CONTRACTOR', messageKind: 'ACCEPTANCE', label: 'Closed (accepted)' },
  DISPUTE: { from: ['RESOLVED'], to: 'REOPENED', who: 'CONTRACTOR', messageKind: 'DISPUTE', messageRequired: true, label: 'Reopened (disputed)' },
};

export const transitionPayloadSchema = z.object({
  message: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().max(5000).optional()),
  rating: z.preprocess((v) => (v === '' || v === undefined || v === null ? undefined : v), z.coerce.number().int().min(1).max(5).optional()),
  ratingComment: z.string().trim().max(1000).optional(),
});
export type TransitionPayload = z.input<typeof transitionPayloadSchema>;

/** Contractors may only touch their own company's grievances (404 otherwise: no existence leak). */
export function assertCanSee(g: GrievanceRow, actor: User): void {
  if (actor.role === 'CONTRACTOR' && g.company_id !== actor.company_id) throw new NotFoundError('Grievance not found');
}

function assertActor(g: GrievanceRow, actor: User, who: Who): void {
  assertCanSee(g, actor);
  if (who === 'CONTRACTOR') {
    if (actor.role !== 'CONTRACTOR') throw new ForbiddenError('Only the contractor can do this');
    return;
  }
  if (actor.role === 'ADMIN') return;
  if (actor.role !== 'OFFICER') throw new ForbiddenError('Only the assigned officer can do this');
  if (g.assigned_officer_id !== actor.id) throw new ForbiddenError('Only the officer currently holding this grievance can act on it');
}

export type OnTx = (c: PoolClient, g: GrievanceRow, messageId: number | null) => Promise<void>;

export async function transition(
  pool: Pool,
  id: number,
  action: Action,
  actor: User,
  rawPayload: TransitionPayload = {},
  onTx?: OnTx,
): Promise<GrievanceRow> {
  const rule = TRANSITIONS[action];
  if (!rule) throw new ValidationError(`Unknown action ${action}`);
  const payload = parseOrThrow(transitionPayloadSchema, rawPayload);

  return withTx(pool, async (c) => {
    const g = await getGrievance(c, id, true);
    assertActor(g, actor, rule.who);
    if (!rule.from.includes(g.status)) {
      throw new InvalidTransitionError(`Cannot do "${rule.label.toLowerCase()}" while the grievance is ${g.status.replaceAll('_', ' ').toLowerCase()}`);
    }
    if (rule.messageRequired && !payload.message) throw new ValidationError('A message is required', { message: 'Required' });

    const now = await clock.now(c);
    const h = await loadHolidays(c);
    const set: Record<string, unknown> = { status: rule.to };
    const changes: Change[] = [{ field: 'status', old: g.status, new: rule.to }];
    const track = (field: keyof GrievanceRow, value: unknown) => {
      set[field] = value;
      const old = g[field];
      const same = old instanceof Date && value instanceof Date ? old.getTime() === value.getTime() : old === value;
      if (!same) changes.push({ field, old, new: value });
    };
    let notifyIds: (number | null)[] = [g.raised_by, g.assigned_officer_id];

    switch (action) {
      case 'ACKNOWLEDGE':
        track('acknowledged_at', now);
        break;
      case 'REQUEST_INFO':
        track('paused_at', now);
        break;
      case 'CONTRACTOR_REPLY':
      case 'WITHDRAW_REQUEST': {
        // The clock was stopped while waiting: give back exactly the working time that passed.
        const units = pausedUnits(g.sla_mode, g.paused_at!, now, h);
        const paused = g.paused_units + units;
        const due = computeDue({ mode: g.sla_mode, anchorAt: g.sla_anchor_at, anchorRule: g.sla_anchor_rule, length: g.sla_length, paused }, h);
        track('paused_units', paused);
        track('current_due_at', due.currentDue);
        track('paused_at', null);
        break;
      }
      case 'RESOLVE':
        track('resolved_at', now);
        track('resolved_level', g.current_level);
        set.resolved_by = actor.role === 'OFFICER' ? actor.id : null;
        track('auto_close_at', windowEnd(now, SLA.AUTO_CLOSE, h));
        break;
      case 'ACCEPT':
        track('closed_at', now);
        if (payload.rating) track('rating', payload.rating);
        if (payload.ratingComment) track('rating_comment', payload.ratingComment);
        break;
      case 'DISPUTE': {
        if (!g.auto_close_at || now > g.auto_close_at) throw new InvalidTransitionError('The 10 working-day window to dispute this resolution has passed');
        const reopenCount = g.reopen_count + 1;
        const cycle = g.cycle + 1;
        // Variant C (from the grievance's own settings snapshot): the second dispute goes straight to L3 with 3 days.
        const secondDispute = g.rules.variantC && reopenCount >= 2;
        const level = (secondDispute ? 3 : (g.resolved_level ?? g.current_level)) as 1 | 2 | 3;
        const length = secondDispute ? toUnits(SLA.C_SECOND_DISPUTE, g.sla_mode) : levelLength(level, g.sla_mode);
        const due = computeDue({ mode: g.sla_mode, anchorAt: now, anchorRule: 'START', length, paused: 0 }, h);
        track('reopen_count', reopenCount);
        track('cycle', cycle);
        track('breached', false);
        track('current_level', level);
        track('sla_anchor_at', now);
        track('sla_anchor_rule', 'START');
        track('sla_length', length);
        track('paused_units', 0);
        track('ack_due_at', null);
        track('original_due_at', due.originalDue);
        track('current_due_at', due.currentDue);
        track('resolved_at', null);
        track('auto_close_at', null);
        // A first dispute goes back to the officer who resolved it (who may have been an alternate covering leave).
        const backTo = !secondDispute && g.resolved_by ? g.resolved_by : undefined;
        const { actualId } = await assignLevel(c, { id: g.id, cycle }, level, now, g.rules, secondDispute ? 'SECOND_DISPUTE' : 'REOPENED', backTo);
        set.assigned_officer_id = actualId;
        if (actualId !== g.assigned_officer_id) changes.push({ field: 'assigned_officer_id', old: g.assigned_officer_id, new: actualId });
        notifyIds = [g.raised_by, g.assigned_officer_id, actualId];
        break;
      }
    }

    const cols = Object.keys(set);
    const assignments = cols.map((k, i) => k + ' = $' + (i + 2)).join(', ');
    await c.query('UPDATE grievances SET ' + assignments + ', version = version + 1 WHERE id = $1', [g.id, ...cols.map((k) => set[k])]);

    let messageId: number | null = null;
    if (payload.message && rule.messageKind) {
      messageId = (await c.query(
        `INSERT INTO messages(grievance_id, author_id, kind, body, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [g.id, actor.id, rule.messageKind, payload.message, now],
      )).rows[0].id;
    }
    await recordChange(c, {
      actorId: actor.id, entity: 'grievance', entityId: g.id, action, at: now, changes,
      notify: {
        userIds: notifyIds, grievanceId: g.id,
        subject: `${g.number}: ${rule.label}`,
        body: payload.message ? payload.message.slice(0, 500) : `Status changed to ${rule.to.replaceAll('_', ' ').toLowerCase()}.`,
      },
    });
    const updated = await getGrievance(c, g.id);
    if (onTx) await onTx(c, updated, messageId);
    return updated;
  });
}
