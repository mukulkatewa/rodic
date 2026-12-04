import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { computeDue, pausedUnits, toUnits, SLA } from '../src/sla/deadlines.js';
import { endOfDayIst } from '../src/sla/calendar.js';
import { clock, ClockDisabledError } from '../src/sla/clock.js';
import { getSettings, updateSettings } from '../src/domain/settings.js';
import { makeTestDb, type TestDb } from './helpers.js';

const h = new Set(['2026-12-14', '2026-12-25']);
const ist = (s: string) => new Date(s + '+05:30');

describe('computeDue', () => {
  it('L1 resolve: 7 working days from Fri 11 Dec 17:00 → end of Tue 22 Dec', () => {
    const r = computeDue({ mode: 'DAYS', anchorAt: ist('2026-12-11T17:00:00'), anchorRule: 'START', length: 7, paused: 0 }, h);
    expect(r.originalDue).toEqual(endOfDayIst('2026-12-22'));
    expect(r.currentDue).toEqual(endOfDayIst('2026-12-22'));
  });
  it('2 paused days move only the current deadline', () => {
    const r = computeDue({ mode: 'DAYS', anchorAt: ist('2026-12-11T17:00:00'), anchorRule: 'START', length: 7, paused: 2 }, h);
    expect(r.originalDue).toEqual(endOfDayIst('2026-12-22'));
    expect(r.currentDue).toEqual(endOfDayIst('2026-12-24'));
  });
  it('EXACT anchor at a missed deadline: 5 days after 24 Dec → 1 Jan', () => {
    const r = computeDue({ mode: 'DAYS', anchorAt: endOfDayIst('2026-12-24'), anchorRule: 'EXACT', length: 5, paused: 0 }, h);
    expect(r.currentDue).toEqual(endOfDayIst('2027-01-01'));
  });
  it('HOURS mode adds working minutes', () => {
    const r = computeDue({ mode: 'HOURS', anchorAt: ist('2026-12-11T17:30:00'), anchorRule: 'START', length: 60, paused: 30 }, h);
    expect(r.originalDue).toEqual(ist('2026-12-15T10:00:00'));
    expect(r.currentDue).toEqual(ist('2026-12-15T10:30:00'));
  });
});

describe('pausedUnits', () => {
  it('pause Wed 10:00, reply Fri 11:00 → 2 working days', () => {
    expect(pausedUnits('DAYS', ist('2026-12-16T10:00:00'), ist('2026-12-18T11:00:00'), h)).toBe(2);
  });
  it('HOURS counts working minutes', () => {
    expect(pausedUnits('HOURS', ist('2026-12-15T10:00:00'), ist('2026-12-15T11:00:00'), h)).toBe(60);
  });
});

describe('SLA constants', () => {
  it('match the brief', () => {
    expect(SLA).toEqual({ ACK: 2, L1: 7, L2: 5, L3: 5, C_SECOND_DISPUTE: 3, AUTO_CLOSE: 10, REOPEN_WINDOW: 10 });
    expect(toUnits(2, 'DAYS')).toBe(2);
    expect(toUnits(2, 'HOURS')).toBe(1020);
  });
});

describe('clock and settings (DB)', () => {
  let db: TestDb;
  beforeAll(async () => { db = await makeTestDb(); });
  beforeEach(async () => { await db.reset(); });
  afterAll(async () => db.close());

  it('set / advance / reset', async () => {
    const t = ist('2026-12-11T17:00:00');
    await clock.set(db.pool, t);
    expect(Math.abs((await clock.now(db.pool)).getTime() - t.getTime())).toBeLessThan(2000);
    await clock.advance(db.pool, 7 * 86400000);
    expect(Math.abs((await clock.now(db.pool)).getTime() - t.getTime() - 7 * 86400000)).toBeLessThan(2000);
    await clock.reset(db.pool);
    expect(Math.abs((await clock.now(db.pool)).getTime() - Date.now())).toBeLessThan(2000);
  });

  it('refuses to move when DEV_CLOCK is off', async () => {
    process.env.DEV_CLOCK = 'false';
    try {
      await expect(clock.set(db.pool, new Date())).rejects.toBeInstanceOf(ClockDisabledError);
    } finally {
      process.env.DEV_CLOCK = 'true';
    }
  });

  it('settings have brief defaults and can be updated (audited)', async () => {
    expect(await getSettings(db.pool)).toEqual({ variantA: true, variantAThreshold: 2500000, variantB: false, variantC: true, variantD: true });
    await updateSettings(db.pool, { variantB: true }, null);
    expect((await getSettings(db.pool)).variantB).toBe(true);
    const a = await db.pool.query(`SELECT * FROM audit_log WHERE entity='settings'`);
    expect(a.rows[0]).toMatchObject({ field: 'variantB', old_value: 'false', new_value: 'true' });
  });
});
