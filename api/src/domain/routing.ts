import type { PoolClient, Queryable } from '../db/pool.js';
import { istDate } from '../sla/calendar.js';
import { DomainError, type Category, type Rules } from './types.js';

export class RoutingMissingError extends DomainError {
  constructor(level: number) {
    super(422, 'ROUTING_MISSING', `No officer is configured for level ${level} of this package and category. Ask the admin to complete the routing table.`);
  }
}

/** Copy the routing table into the grievance. Later admin edits never touch this copy. */
export async function snapshotRouting(c: PoolClient, grievanceId: number, packageId: number, category: Category): Promise<void> {
  const r = await c.query(`SELECT level, officer_id FROM routing_rules WHERE package_id=$1 AND category=$2`, [packageId, category]);
  for (const level of [1, 2, 3]) {
    const row = r.rows.find((x) => x.level === level);
    if (!row) throw new RoutingMissingError(level);
    await c.query(`INSERT INTO grievance_routing(grievance_id, level, officer_id) VALUES ($1,$2,$3)`, [grievanceId, level, row.officer_id]);
  }
}

async function onLeave(db: Queryable, officerId: number, day: string): Promise<{ alternate: number } | null> {
  const r = await db.query(
    `SELECT alternate_officer_id FROM officer_leave WHERE officer_id=$1 AND from_date <= $2 AND to_date >= $2 ORDER BY id LIMIT 1`,
    [officerId, day],
  );
  return r.rows[0] ? { alternate: r.rows[0].alternate_officer_id } : null;
}

/**
 * Who handles the grievance at this level. Variant D: if the routed officer is on leave on
 * that day, their named alternate takes it (one hop; if the alternate is also away we keep the
 * routed officer so the grievance is never orphaned). Both names are kept in `assignments`.
 */
export async function assignLevel(
  c: PoolClient,
  g: { id: number; cycle: number },
  level: 1 | 2 | 3,
  at: Date,
  rules: Rules,
  reason: 'CREATED' | 'ESCALATED' | 'REOPENED' | 'SECOND_DISPUTE',
  intendedOverride?: number,
): Promise<{ intendedId: number; actualId: number }> {
  let intendedId: number;
  if (intendedOverride) {
    intendedId = intendedOverride;
  } else {
    const r = await c.query(`SELECT officer_id FROM grievance_routing WHERE grievance_id=$1 AND level=$2`, [g.id, level]);
    if (!r.rows[0]) throw new RoutingMissingError(level);
    intendedId = r.rows[0].officer_id;
  }
  let actualId = intendedId;
  if (rules.variantD) {
    const day = istDate(at);
    const leave = await onLeave(c, intendedId, day);
    if (leave && !(await onLeave(c, leave.alternate, day))) actualId = leave.alternate;
  }
  await c.query(
    `INSERT INTO assignments(grievance_id, cycle, level, intended_officer_id, actual_officer_id, reason, at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [g.id, g.cycle, level, intendedId, actualId, reason, at],
  );
  await c.query(`UPDATE grievances SET assigned_officer_id=$2 WHERE id=$1`, [g.id, actualId]);
  return { intendedId, actualId };
}
