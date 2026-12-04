import type { Queryable } from '../db/pool.js';
import { clock } from '../sla/clock.js';
import { istDate, workingDaysElapsed } from '../sla/calendar.js';
import { loadHolidays } from '../sla/deadlines.js';

export type AgeBucket = '0-7' | '8-15' | '16-30' | '30+';

export function bucketOf(days: number): AgeBucket {
  if (days <= 7) return '0-7';
  if (days <= 15) return '8-15';
  if (days <= 30) return '16-30';
  return '30+';
}

export interface Dashboard {
  now: Date;
  totals: { open: number; breached: number; dueToday: number; awaitingContractor: number; resolvedThisMonth: number; closed: number };
  openByLevelCategory: { level: number; category: string; count: number }[];
  ageing: Record<AgeBucket, number>;
  breachByOfficer: { officerId: number; name: string; designation: string | null; handled: number; breached: number; rate: number }[];
  avgResolutionDays: number | null;
}

export async function getDashboard(db: Queryable, opts: { officerId?: number } = {}): Promise<Dashboard> {
  const now = await clock.now(db);
  const h = await loadHolidays(db);
  const today = istDate(now);

  const open = (await db.query(
    `SELECT id, current_level, category, submitted_at, current_due_at, status, breached, paused_at FROM grievances WHERE status <> 'CLOSED'`,
  )).rows;

  const ageing: Record<AgeBucket, number> = { '0-7': 0, '8-15': 0, '16-30': 0, '30+': 0 };
  const byLc = new Map<string, { level: number; category: string; count: number }>();
  let dueToday = 0;
  for (const g of open) {
    if (g.status !== 'RESOLVED') {
      ageing[bucketOf(workingDaysElapsed(g.submitted_at, now, h))]++;
      const k = `${g.current_level}|${g.category}`;
      const e = byLc.get(k) ?? { level: g.current_level, category: g.category, count: 0 };
      e.count++;
      byLc.set(k, e);
      if (!g.paused_at && !g.breached && g.current_due_at && istDate(g.current_due_at) === today) dueToday++;
    }
  }

  const officers = (await db.query(
    `SELECT u.id, u.name, u.designation,
            (SELECT count(DISTINCT a.grievance_id) FROM assignments a WHERE a.actual_officer_id = u.id)::int AS handled,
            (SELECT count(DISTINCT e.grievance_id) FROM escalations e WHERE e.officer_id = u.id)::int AS breached
       FROM users u WHERE u.role = 'OFFICER' ${opts.officerId ? 'AND u.id = $1' : ''}
      ORDER BY u.officer_level NULLS LAST, u.name`,
    opts.officerId ? [opts.officerId] : [],
  )).rows;

  const resolved = (await db.query(`SELECT submitted_at, resolved_at FROM grievances WHERE resolved_at IS NOT NULL`)).rows;
  const avg = resolved.length
    ? resolved.reduce((s, r) => s + workingDaysElapsed(r.submitted_at, r.resolved_at, h), 0) / resolved.length
    : null;

  const monthStart = today.slice(0, 7) + '-01';
  const counts = (await db.query(
    `SELECT
       count(*) FILTER (WHERE status = 'CLOSED')::int AS closed,
       count(*) FILTER (WHERE status = 'AWAITING_CONTRACTOR')::int AS awaiting,
       count(*) FILTER (WHERE breached AND status <> 'CLOSED')::int AS breached,
       count(*) FILTER (WHERE resolved_at IS NOT NULL AND (resolved_at AT TIME ZONE 'Asia/Kolkata')::date >= $1::date)::int AS resolved_month
     FROM grievances`,
    [monthStart],
  )).rows[0];

  return {
    now,
    totals: {
      open: open.filter((g) => g.status !== 'RESOLVED').length,
      breached: counts.breached,
      dueToday,
      awaitingContractor: counts.awaiting,
      resolvedThisMonth: counts.resolved_month,
      closed: counts.closed,
    },
    openByLevelCategory: [...byLc.values()].sort((a, b) => a.level - b.level || a.category.localeCompare(b.category)),
    ageing,
    breachByOfficer: officers
      .filter((o) => o.handled > 0)
      .map((o) => ({ officerId: o.id, name: o.name, designation: o.designation, handled: o.handled, breached: o.breached, rate: o.handled ? Math.round((o.breached / o.handled) * 1000) / 1000 : 0 })),
    avgResolutionDays: avg === null ? null : Math.round(avg * 10) / 10,
  };
}
