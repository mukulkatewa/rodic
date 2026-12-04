import type { Queryable } from '../db/pool.js';
import { clock } from '../sla/clock.js';
import type { Category } from './types.js';

export const DUPLICATE_SIMILARITY = 0.4;
export const DUPLICATE_WINDOW_DAYS = 30;

export interface DuplicateHit { id: number; number: string; subject: string; status: string; submittedAt: Date; similarity: number }

/** Same contractor company + package + category, similar subject, raised in the last 30 days. */
export async function findDuplicates(
  db: Queryable,
  q: { companyId: number; packageId: number; category: Category; subject: string; now?: Date },
): Promise<DuplicateHit[]> {
  const now = q.now ?? (await clock.now(db));
  const r = await db.query(
    `SELECT id, number, subject, status, submitted_at, similarity(subject, $4) AS sim
       FROM grievances
      WHERE company_id = $1 AND package_id = $2 AND category = $3
        AND submitted_at >= $5::timestamptz - make_interval(days => $6) AND submitted_at <= $5
        AND similarity(subject, $4) >= $7
      ORDER BY sim DESC, id DESC LIMIT 5`,
    [q.companyId, q.packageId, q.category, q.subject, now, DUPLICATE_WINDOW_DAYS, DUPLICATE_SIMILARITY],
  );
  return r.rows.map((x) => ({ id: x.id, number: x.number, subject: x.subject, status: x.status, submittedAt: x.submitted_at, similarity: Number(x.sim) }));
}
