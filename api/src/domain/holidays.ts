import { DateTime } from 'luxon';
import type { PoolClient } from '../db/pool.js';
import { clock } from '../sla/clock.js';
import { ZONE } from '../sla/calendar.js';
import { recomputeOpenDeadlines } from '../sla/deadlines.js';
import { writeAudit } from './audit.js';
import { ValidationError } from './types.js';

function checkDate(d: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !DateTime.fromISO(d, { zone: ZONE }).isValid) {
    throw new ValidationError('Invalid date', { date: 'Use YYYY-MM-DD' });
  }
}

/** Add (or rename) a holiday and recompute every open deadline. Returns how many grievances changed. */
export async function addHoliday(c: PoolClient, date: string, name: string, actorId: number): Promise<number> {
  checkDate(date);
  if (!name.trim()) throw new ValidationError('Name is required', { name: 'Required' });
  const now = await clock.now(c);
  await c.query(`INSERT INTO holidays(date, name) VALUES ($1,$2) ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name`, [date, name.trim()]);
  await writeAudit(c, { actorId, entity: 'holiday', entityId: 0, action: 'HOLIDAY_ADDED', changes: [{ field: date, old: null, new: name.trim() }], at: now });
  return recomputeOpenDeadlines(c, actorId, now);
}

export async function removeHoliday(c: PoolClient, date: string, actorId: number): Promise<number> {
  checkDate(date);
  const now = await clock.now(c);
  const r = await c.query(`DELETE FROM holidays WHERE date = $1 RETURNING name`, [date]);
  if (!r.rowCount) return 0;
  await writeAudit(c, { actorId, entity: 'holiday', entityId: 0, action: 'HOLIDAY_REMOVED', changes: [{ field: date, old: r.rows[0].name, new: null }], at: now });
  return recomputeOpenDeadlines(c, actorId, now);
}
