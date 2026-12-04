/**
 * What each role is allowed to see. Contractor responses are built from an explicit whitelist:
 * internal notes, internal attachments and the full audit trail are only ever loaded for officers.
 */
import type { Queryable } from '../db/pool.js';
import { explainDue, slaDayZero, workingDaysUntil, workingMinutesBetween } from '../sla/calendar.js';
import { loadHolidayNames } from '../sla/deadlines.js';
import { assertCanSee, TRANSITIONS, type Action } from '../domain/grievances.js';
import { CATEGORY_LABELS, NotFoundError, type GrievanceRow, type User } from '../domain/types.js';
import { clock } from '../sla/clock.js';

export const ACTION_SLUGS: Record<string, Action> = {
  acknowledge: 'ACKNOWLEDGE',
  'start-review': 'START_REVIEW',
  'request-info': 'REQUEST_INFO',
  reply: 'CONTRACTOR_REPLY',
  'withdraw-request': 'WITHDRAW_REQUEST',
  resolve: 'RESOLVE',
  accept: 'ACCEPT',
  dispute: 'DISPUTE',
};
const SLUG_OF = Object.fromEntries(Object.entries(ACTION_SLUGS).map(([k, v]) => [v, k]));

/** SQL condition: grievances an officer may open (routed to them at any level, or handled by them). */
export const OFFICER_SCOPE = `(EXISTS (SELECT 1 FROM grievance_routing gr WHERE gr.grievance_id = g.id AND gr.officer_id = $OFFICER)
  OR EXISTS (SELECT 1 FROM assignments a WHERE a.grievance_id = g.id AND a.actual_officer_id = $OFFICER))`;

/** Loads a grievance the user may see, or throws 404 (same answer whether it exists or not). */
export async function loadVisible(db: Queryable, id: number, user: User): Promise<GrievanceRow> {
  if (!Number.isInteger(id) || id <= 0) throw new NotFoundError('Grievance not found');
  let sql = `SELECT g.* FROM grievances g WHERE g.id = $1`;
  const params: unknown[] = [id];
  if (user.role === 'CONTRACTOR') {
    sql += ` AND g.company_id = $2`;
    params.push(user.company_id);
  } else if (user.role === 'OFFICER') {
    sql += ' AND ' + OFFICER_SCOPE.replaceAll('$OFFICER', '$2');
    params.push(user.id);
  }
  const r = await db.query(sql, params);
  if (!r.rows[0]) throw new NotFoundError('Grievance not found');
  assertCanSee(r.rows[0], user);
  return r.rows[0];
}

function allowedActions(g: GrievanceRow, user: User, now: Date): string[] {
  const out: string[] = [];
  for (const [action, rule] of Object.entries(TRANSITIONS) as [Action, (typeof TRANSITIONS)[Action]][]) {
    if (!rule.from.includes(g.status)) continue;
    if (rule.who === 'CONTRACTOR' && user.role !== 'CONTRACTOR') continue;
    if (rule.who === 'OFFICER' && !(user.role === 'ADMIN' || (user.role === 'OFFICER' && g.assigned_officer_id === user.id))) continue;
    if (action === 'DISPUTE' && (!g.auto_close_at || now > g.auto_close_at)) continue;
    out.push(SLUG_OF[action]);
  }
  return out;
}

const PUBLIC_HISTORY_FIELDS = ['status', 'current_level', 'current_due_at', 'assigned_officer_id', 'breached'];

export async function grievanceView(db: Queryable, g: GrievanceRow, viewer: User) {
  const isStaff = viewer.role !== 'CONTRACTOR';
  const now = await clock.now(db);
  const names = await loadHolidayNames(db);
  const h = new Set(names.keys());

  const [pkg, company, raisedBy, officer, routing, messages, attachments, linked] = await Promise.all([
    db.query(`SELECT id, code, name, chainage_from, chainage_to FROM packages WHERE id=$1`, [g.package_id]),
    db.query(`SELECT name FROM companies WHERE id=$1`, [g.company_id]),
    db.query(`SELECT name, email FROM users WHERE id=$1`, [g.raised_by]),
    db.query(`SELECT id, name, designation FROM users WHERE id=$1`, [g.assigned_officer_id]),
    db.query(`SELECT gr.level, u.name, u.designation FROM grievance_routing gr JOIN users u ON u.id = gr.officer_id WHERE gr.grievance_id=$1 ORDER BY gr.level`, [g.id]),
    db.query(`SELECT m.id, m.kind, m.body, m.created_at, u.name AS author, u.role AS author_role
                FROM messages m JOIN users u ON u.id = m.author_id WHERE m.grievance_id=$1 ORDER BY m.created_at, m.id`, [g.id]),
    // Contractors: PUBLIC only. This filter is the privacy line for files.
    db.query(`SELECT id, message_id, internal_note_id, visibility, filename, mime, size, created_at FROM attachments
               WHERE grievance_id=$1 ${isStaff ? '' : `AND visibility = 'PUBLIC'`} ORDER BY id`, [g.id]),
    g.linked_grievance_id ? db.query(`SELECT id, number, subject, status FROM grievances WHERE id=$1 AND company_id=$2`, [g.linked_grievance_id, g.company_id]) : null,
  ]);

  const att = (a: Record<string, unknown>) => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, visibility: a.visibility, createdAt: a.created_at });
  const publicAtts = attachments.rows.filter((a) => a.visibility === 'PUBLIC');

  const historyRows = await db.query(
    `SELECT a.at_clock, a.action, a.field, a.old_value, a.new_value, u.name AS actor
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.entity = 'grievance' AND a.entity_id = $1 ${isStaff ? '' : 'AND a.field = ANY($2)'}
      ORDER BY a.id`,
    isStaff ? [g.id] : [g.id, PUBLIC_HISTORY_FIELDS],
  );
  const officerIds = new Set<number>();
  for (const r of historyRows.rows) {
    if (r.field === 'assigned_officer_id') for (const v of [r.old_value, r.new_value]) if (v) officerIds.add(Number(v));
  }
  const officerNames = officerIds.size
    ? new Map((await db.query(`SELECT id, name FROM users WHERE id = ANY($1)`, [[...officerIds]])).rows.map((r) => [String(r.id), r.name]))
    : new Map<string, string>();
  const show = (field: string, v: string | null) => (field === 'assigned_officer_id' && v ? officerNames.get(v) ?? v : v);

  // Days (or working minutes) left, measured at the paused moment while the clock is stopped.
  const ref = g.paused_at ?? now;
  const leftUntil = (due: Date | null) => {
    if (!due) return null;
    if (g.sla_mode === 'DAYS') return workingDaysUntil(ref, due, h);
    return due >= ref ? workingMinutesBetween(ref, due, h) : -workingMinutesBetween(due, ref, h);
  };
  const dayZero = g.sla_mode === 'DAYS' ? slaDayZero(g.sla_anchor_at, g.sla_anchor_rule, h) : null;

  const view = {
    id: g.id,
    number: g.number,
    package: pkg.rows[0] && { id: pkg.rows[0].id, code: pkg.rows[0].code, name: pkg.rows[0].name, chainageFrom: pkg.rows[0].chainage_from, chainageTo: pkg.rows[0].chainage_to },
    company: { id: g.company_id, name: company.rows[0]?.name },
    raisedBy: { name: raisedBy.rows[0]?.name },
    category: g.category,
    categoryLabel: CATEGORY_LABELS[g.category],
    subject: g.subject,
    description: g.description,
    amount: g.amount,
    reference: g.reference,
    status: g.status,
    currentLevel: g.current_level,
    breached: g.breached,
    slaMode: g.sla_mode,
    rules: g.rules,
    assignedOfficer: officer.rows[0] ? { id: officer.rows[0].id, name: officer.rows[0].name, designation: officer.rows[0].designation } : null,
    levels: routing.rows.map((r) => ({ level: r.level, name: r.name, designation: r.designation })),
    submittedAt: g.submitted_at,
    acknowledgedAt: g.acknowledged_at,
    ackDueAt: g.ack_due_at,
    originalDueAt: g.original_due_at,
    currentDueAt: g.current_due_at,
    pausedAt: g.paused_at,
    pausedUnits: g.paused_units,
    resolvedAt: g.resolved_at,
    autoCloseAt: g.auto_close_at,
    closedAt: g.closed_at,
    cycle: g.cycle,
    reopenCount: g.reopen_count,
    rating: g.rating,
    ratingComment: g.rating_comment,
    linkedGrievance: linked?.rows[0] ?? null,
    deadline: {
      mode: g.sla_mode,
      dayZero,
      length: g.sla_length,
      paused: g.paused_units,
      anchorRule: g.sla_anchor_rule,
      steps: dayZero ? explainDue(dayZero, g.sla_length + g.paused_units, h, names) : [],
      left: {
        current: leftUntil(g.current_due_at),
        ack: g.status === 'SUBMITTED' ? leftUntil(g.ack_due_at) : null,
        unit: g.sla_mode === 'DAYS' ? 'days' : 'minutes',
      },
    },
    messages: messages.rows.map((m) => ({
      id: m.id, kind: m.kind, body: m.body, createdAt: m.created_at, author: { name: m.author, role: m.author_role },
      attachments: publicAtts.filter((a) => a.message_id === m.id).map(att),
    })),
    attachments: publicAtts.filter((a) => !a.message_id).map(att),
    history: historyRows.rows.map((r) => ({
      at: r.at_clock, action: r.action, field: r.field, old: show(r.field, r.old_value), new: show(r.field, r.new_value), actor: r.actor ?? 'System',
    })),
    allowedActions: allowedActions(g, viewer, now),
  };
  if (!isStaff) return view;

  // ---------------- officer / admin only ----------------
  const [notes, escalations, assignments] = await Promise.all([
    db.query(`SELECT n.id, n.body, n.created_at, u.name AS author FROM internal_notes n JOIN users u ON u.id = n.author_id WHERE n.grievance_id=$1 ORDER BY n.id`, [g.id]),
    db.query(`SELECT e.*, u.name AS officer FROM escalations e LEFT JOIN users u ON u.id = e.officer_id WHERE e.grievance_id=$1 ORDER BY e.id`, [g.id]),
    db.query(`SELECT a.*, i.name AS intended, x.name AS actual FROM assignments a JOIN users i ON i.id = a.intended_officer_id JOIN users x ON x.id = a.actual_officer_id WHERE a.grievance_id=$1 ORDER BY a.id`, [g.id]),
  ]);
  return {
    ...view,
    raisedBy: { name: raisedBy.rows[0]?.name, email: raisedBy.rows[0]?.email },
    messages: messages.rows.map((m) => ({
      id: m.id, kind: m.kind, body: m.body, createdAt: m.created_at, author: { name: m.author, role: m.author_role },
      attachments: attachments.rows.filter((a) => a.message_id === m.id).map(att),
    })),
    internalNotes: notes.rows.map((n) => ({
      id: n.id, body: n.body, createdAt: n.created_at, author: n.author,
      attachments: attachments.rows.filter((a) => a.internal_note_id === n.id).map(att),
    })),
    escalations: escalations.rows.map((e) => ({
      cycle: e.cycle, fromLevel: e.from_level, toLevel: e.to_level, officer: e.officer, dueAtMissed: e.due_at_missed,
      effectiveAt: e.effective_at, processedAt: e.processed_at, instanceId: e.instance_id,
    })),
    assignments: assignments.rows.map((a) => ({
      cycle: a.cycle, level: a.level, intended: a.intended, actual: a.actual, onLeaveHandover: a.intended_officer_id !== a.actual_officer_id, reason: a.reason, at: a.at,
    })),
  };
}

/** Compact row for lists. Same fields for every role (none of them are internal). */
export function listItem(r: Record<string, unknown>) {
  return {
    id: r.id, number: r.number, subject: r.subject, category: r.category, categoryLabel: CATEGORY_LABELS[r.category as keyof typeof CATEGORY_LABELS],
    status: r.status, currentLevel: r.current_level, breached: r.breached, amount: r.amount,
    package: { code: r.package_code, name: r.package_name }, company: { name: r.company_name },
    assignedOfficer: r.officer_name ? { name: r.officer_name } : null,
    submittedAt: r.submitted_at, currentDueAt: r.current_due_at, ackDueAt: r.ack_due_at, pausedAt: r.paused_at, slaMode: r.sla_mode,
  };
}
