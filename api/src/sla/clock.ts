/**
 * The app's clock. In dev mode an admin can move it, so the panel can "jump a week ahead".
 * The offset is stored in the database, so every server copy shares the same "now",
 * and it survives restarts. Domain code must call clock.now(), never new Date().
 */
import type { Queryable } from '../db/pool.js';
import { config } from '../config.js';
import { DomainError } from '../domain/types.js';

export class ClockDisabledError extends DomainError {
  constructor() { super(403, 'CLOCK_DISABLED', 'The test clock is only available in dev mode (DEV_CLOCK=true)'); }
}

async function offset(db: Queryable): Promise<number> {
  const r = await db.query(`SELECT value FROM settings WHERE key='clock_offset_ms'`);
  return r.rows[0] ? Number(r.rows[0].value) : 0;
}

async function setOffset(db: Queryable, ms: number): Promise<void> {
  if (!config.devClock) throw new ClockDisabledError();
  await db.query(
    `INSERT INTO settings(key, value) VALUES ('clock_offset_ms', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(Math.round(ms))],
  );
}

export const clock = {
  async now(db: Queryable): Promise<Date> {
    return new Date(Date.now() + (await offset(db)));
  },
  async offsetMs(db: Queryable): Promise<number> {
    return offset(db);
  },
  async set(db: Queryable, t: Date): Promise<void> {
    await setOffset(db, t.getTime() - Date.now());
  },
  async advance(db: Queryable, ms: number): Promise<void> {
    await setOffset(db, (await offset(db)) + ms);
  },
  async reset(db: Queryable): Promise<void> {
    await setOffset(db, 0);
  },
};
