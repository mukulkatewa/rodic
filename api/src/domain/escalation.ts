import { formatIst } from '../sla/calendar.js';
/**
 * The escalation worker.
 *
 * Every API process runs this loop. It never keeps anything in memory: the work list is simply
 * "rows in the database whose deadline has passed", so a restart loses nothing.
 *
 * Exactly-once, even with several servers, is guaranteed twice over:
 *  1. Rows are claimed with SELECT … FOR UPDATE SKIP LOCKED: two servers never work on the same
 *     grievance at the same time; the second one simply skips it.
 *  2. escalations has UNIQUE (grievance_id, cycle, from_level): even buggy code cannot write a
 *     second escalation for the same level; INSERT … ON CONFLICT DO NOTHING tells us it was done.
 *
 * The next level's deadline counts from the moment the old one EXPIRED (not from when the worker
 * noticed), so the outcome is the same whether the server was up, down or restarted.
 */
import { withTx, type Pool } from '../db/pool.js';
import { clock } from '../sla/clock.js';
import { computeDue, levelLength, loadHolidays } from '../sla/deadlines.js';
import { config } from '../config.js';
import { assignLevel } from './routing.js';
import { recordChange } from './events.js';
import type { GrievanceRow } from './types.js';

export interface SweepResult { escalated: number; breached: number; closed: number }

const BATCH = 50;
const MAX_ROUNDS = 20;

function missedDeadline(g: GrievanceRow, now: Date): Date | null {
  const candidates: Date[] = [];
  if (g.status === 'SUBMITTED' && g.ack_due_at && g.ack_due_at < now) candidates.push(g.ack_due_at);
  if (g.current_due_at && g.current_due_at < now) candidates.push(g.current_due_at);
  if (!candidates.length) return null;
  return new Date(Math.min(...candidates.map((d) => d.getTime())));
}

async function escalateBatch(pool: Pool, instanceId: string): Promise<{ escalated: number; breached: number; claimed: number }> {
  return withTx(pool, async (c) => {
    const now = await clock.now(c);
    const { rows } = await c.query<GrievanceRow>(
      `SELECT * FROM grievances
        WHERE status NOT IN ('RESOLVED', 'CLOSED', 'AWAITING_CONTRACTOR') AND NOT breached
          AND (current_due_at < $1 OR (status = 'SUBMITTED' AND ack_due_at < $1))
        ORDER BY id
        FOR UPDATE SKIP LOCKED
        LIMIT ${BATCH}`,
      [now],
    );
    if (!rows.length) return { escalated: 0, breached: 0, claimed: 0 };
    const h = await loadHolidays(c);
    let escalated = 0;
    let breached = 0;

    for (const g of rows) {
      const missed = missedDeadline(g, now);
      if (!missed) continue;
      const toLevel = g.current_level < 3 ? ((g.current_level + 1) as 2 | 3) : null;
      const ins = await c.query(
        `INSERT INTO escalations(grievance_id, cycle, from_level, to_level, officer_id, due_at_missed, effective_at, processed_at, instance_id)
         VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8)
         ON CONFLICT (grievance_id, cycle, from_level) DO NOTHING RETURNING id`,
        [g.id, g.cycle, g.current_level, toLevel, g.assigned_officer_id, missed, now, instanceId],
      );
      if (!ins.rowCount) continue; // already escalated for this level: never twice

      if (toLevel === null) {
        await c.query(`UPDATE grievances SET breached = true, version = version + 1 WHERE id = $1`, [g.id]);
        await recordChange(c, {
          actorId: null, entity: 'grievance', entityId: g.id, action: 'BREACHED', at: now,
          changes: [{ field: 'breached', old: false, new: true }],
          notify: {
            userIds: [g.raised_by, g.assigned_officer_id], grievanceId: g.id,
            subject: `${g.number}: SLA breached at Level 3`,
            body: `The Level 3 deadline (${formatIst(missed)}) was missed. The grievance is marked Breached and stays with the Chief Engineer.`,
          },
        });
        breached++;
        continue;
      }

      const length = levelLength(toLevel, g.sla_mode);
      const due = computeDue({ mode: g.sla_mode, anchorAt: missed, anchorRule: 'EXACT', length, paused: 0 }, h);
      const { actualId } = await assignLevel(c, g, toLevel, missed, g.rules, 'ESCALATED');
      await c.query(
        `UPDATE grievances SET current_level = $2, sla_anchor_at = $3, sla_anchor_rule = 'EXACT', sla_length = $4, paused_units = 0,
                ack_due_at = NULL, original_due_at = $5, current_due_at = $6, version = version + 1
          WHERE id = $1`,
        [g.id, toLevel, missed, length, due.originalDue, due.currentDue],
      );
      await recordChange(c, {
        actorId: null, entity: 'grievance', entityId: g.id, action: 'ESCALATED', at: now,
        changes: [
          { field: 'current_level', old: g.current_level, new: toLevel },
          { field: 'assigned_officer_id', old: g.assigned_officer_id, new: actualId },
          { field: 'current_due_at', old: g.current_due_at, new: due.currentDue },
        ],
        notify: {
          userIds: [g.raised_by, g.assigned_officer_id, actualId], grievanceId: g.id,
          subject: `${g.number}: Escalated to Level ${toLevel}`,
          body: `The Level ${g.current_level} deadline was missed, so the grievance moved to Level ${toLevel}. New deadline: ${formatIst(due.currentDue)}.`,
        },
      });
      escalated++;
    }
    return { escalated, breached, claimed: rows.length };
  });
}

async function autoCloseBatch(pool: Pool): Promise<number> {
  return withTx(pool, async (c) => {
    const now = await clock.now(c);
    const { rows } = await c.query<GrievanceRow>(
      `SELECT * FROM grievances WHERE status = 'RESOLVED' AND auto_close_at < $1 ORDER BY id FOR UPDATE SKIP LOCKED LIMIT ${BATCH}`,
      [now],
    );
    for (const g of rows) {
      await c.query(`UPDATE grievances SET status = 'CLOSED', closed_at = $2, version = version + 1 WHERE id = $1`, [g.id, now]);
      await recordChange(c, {
        actorId: null, entity: 'grievance', entityId: g.id, action: 'AUTO_CLOSED', at: now,
        changes: [{ field: 'status', old: 'RESOLVED', new: 'CLOSED' }],
        notify: {
          userIds: [g.raised_by, g.assigned_officer_id], grievanceId: g.id,
          subject: `${g.number}: Closed automatically`,
          body: 'No response was received within 10 working days of the resolution, so the grievance was closed.',
        },
      });
    }
    return rows.length;
  });
}

/** One pass: escalate everything overdue (repeating so a long outage catches up), then auto-close. */
export async function sweep(pool: Pool, opts: { instanceId?: string } = {}): Promise<SweepResult> {
  const instanceId = opts.instanceId ?? config.instanceId;
  const total: SweepResult = { escalated: 0, breached: 0, closed: 0 };
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const r = await escalateBatch(pool, instanceId);
    total.escalated += r.escalated;
    total.breached += r.breached;
    if (r.claimed === 0) break;
  }
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const n = await autoCloseBatch(pool);
    total.closed += n;
    if (n < BATCH) break;
  }
  return total;
}

/** Runs a sweep now, then every intervalMs. Errors are logged, never crash the process. */
export function startWorker(pool: Pool, intervalMs = config.workerIntervalMs): { stop(): void; runNow(): Promise<void> } {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await sweep(pool);
      if (r.escalated || r.breached || r.closed) console.log(`[worker ${config.instanceId}]`, JSON.stringify(r));
    } catch (e) {
      console.error(`[worker ${config.instanceId}] sweep failed`, e);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, intervalMs);
  return { stop: () => clearInterval(timer), runNow: tick };
}
