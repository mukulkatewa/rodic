/**
 * Deadlines are DERIVED from stored inputs (anchor + rule + length + paused units),
 * never edited by hand. That is what lets us recompute everything when a holiday changes.
 */
import type { PoolClient, Queryable } from '../db/pool.js';
import { writeAudit, type Change } from '../domain/audit.js';
import type { GrievanceRow } from '../domain/types.js';
import type { SlaMode } from '../domain/types.js';
import {
  addWorkingDays, addWorkingMinutes, endOfDayIst, istDate, slaDayZero, workingDaysInRange, workingMinutesBetween,
  MINUTES_PER_DAY, type AnchorRule, type Holidays,
} from './calendar.js';

/** SLA lengths from the brief, in working days. */
export const SLA = { ACK: 2, L1: 7, L2: 5, L3: 5, C_SECOND_DISPUTE: 3, AUTO_CLOSE: 10, REOPEN_WINDOW: 10 } as const;

export function toUnits(days: number, mode: SlaMode): number {
  return mode === 'HOURS' ? days * MINUTES_PER_DAY : days;
}

export function levelLength(level: number, mode: SlaMode): number {
  return toUnits(level === 1 ? SLA.L1 : level === 2 ? SLA.L2 : SLA.L3, mode);
}

export interface DeadlineInput {
  mode: SlaMode;
  anchorAt: Date;
  anchorRule: AnchorRule;
  length: number;
  paused: number;
}

function dueAfter(mode: SlaMode, anchorAt: Date, rule: AnchorRule, units: number, h: Holidays): Date {
  if (mode === 'DAYS') return endOfDayIst(addWorkingDays(slaDayZero(anchorAt, rule, h), units, h));
  // HOURS: the anchor is clamped into office hours by addWorkingMinutes itself.
  return addWorkingMinutes(anchorAt, units, h);
}

export function computeDue(i: DeadlineInput, h: Holidays): { originalDue: Date; currentDue: Date } {
  return {
    originalDue: dueAfter(i.mode, i.anchorAt, i.anchorRule, i.length, h),
    currentDue: dueAfter(i.mode, i.anchorAt, i.anchorRule, i.length + i.paused, h),
  };
}

/** How much the clock was paused: working days by IST date [pause, resume), or working minutes. */
export function pausedUnits(mode: SlaMode, pausedAt: Date, resumedAt: Date, h: Holidays): number {
  if (mode === 'DAYS') return workingDaysInRange(istDate(pausedAt), istDate(resumedAt), h);
  return workingMinutesBetween(pausedAt, resumedAt, h);
}

/** Auto-close / reopen window: always counted in working days. */
export function windowEnd(from: Date, days: number, h: Holidays): Date {
  return endOfDayIst(addWorkingDays(slaDayZero(from, 'START', h), days, h));
}

export async function loadHolidays(db: Queryable): Promise<Set<string>> {
  const r = await db.query(`SELECT date FROM holidays`);
  return new Set(r.rows.map((x) => x.date as string));
}

export async function loadHolidayNames(db: Queryable): Promise<Map<string, string>> {
  const r = await db.query(`SELECT date, name FROM holidays`);
  return new Map(r.rows.map((x) => [x.date as string, x.name as string]));
}

/**
 * Holidays changed: rebuild every open grievance's deadlines from its stored inputs.
 * Escalations that already happened are history and are never undone.
 */
export async function recomputeOpenDeadlines(c: PoolClient, actorId: number | null, at: Date): Promise<number> {
  const h = await loadHolidays(c);
  const { rows } = await c.query<GrievanceRow>(
    `SELECT * FROM grievances WHERE status <> 'CLOSED' AND NOT breached ORDER BY id FOR UPDATE`,
  );
  let changed = 0;
  for (const g of rows) {
    const due = computeDue({ mode: g.sla_mode, anchorAt: g.sla_anchor_at, anchorRule: g.sla_anchor_rule, length: g.sla_length, paused: g.paused_units }, h);
    const next: Partial<Record<keyof GrievanceRow, Date | null>> = {
      original_due_at: due.originalDue,
      current_due_at: due.currentDue,
    };
    if (g.status === 'SUBMITTED' && g.ack_length && g.ack_due_at) {
      next.ack_due_at = computeDue({ mode: g.sla_mode, anchorAt: g.submitted_at, anchorRule: 'START', length: g.ack_length, paused: 0 }, h).originalDue;
    }
    if (g.status === 'RESOLVED' && g.resolved_at) next.auto_close_at = windowEnd(g.resolved_at, SLA.AUTO_CLOSE, h);

    const changes: Change[] = [];
    for (const [k, v] of Object.entries(next)) {
      const old = g[k as keyof GrievanceRow] as Date | null;
      if ((old?.getTime() ?? null) !== (v?.getTime() ?? null)) changes.push({ field: k, old, new: v });
    }
    if (!changes.length) continue;
    const cols = changes.map((ch) => ch.field);
    await c.query(
      'UPDATE grievances SET ' + cols.map((k, i) => k + ' = $' + (i + 2)).join(', ') + ' WHERE id = $1',
      [g.id, ...changes.map((ch) => ch.new)],
    );
    await writeAudit(c, { actorId, entity: 'grievance', entityId: g.id, action: 'HOLIDAYS_CHANGED', changes, at });
    changed++;
  }
  return changed;
}
