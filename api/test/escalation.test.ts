import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestDb, TEST_DB_URL, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { createPool, withTx } from '../src/db/pool.js';
import { createGrievance, transition } from '../src/domain/grievances.js';
import { sweep } from '../src/domain/escalation.js';
import { clock } from '../src/sla/clock.js';
import { endOfDayIst } from '../src/sla/calendar.js';
import type { GrievanceRow } from '../src/domain/types.js';

let db: TestDb; let w: World;
beforeAll(async () => { db = await makeTestDb(); });
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); await at(db.pool, '2026-12-11T17:00:00'); });
afterAll(async () => db.close());

const newG = (pkg = () => w.pkgA) =>
  withTx(db.pool, (c) => createGrievance(c, { packageId: pkg(), category: 'PAYMENT_DELAY', subject: 'RA bill unpaid', description: 'd' }, w.contractorA));
const get = async (id: number): Promise<GrievanceRow> => (await db.pool.query(`SELECT * FROM grievances WHERE id=$1`, [id])).rows[0];
const escalations = async (id: number) =>
  (await db.pool.query(`SELECT from_level, to_level, due_at_missed, effective_at FROM escalations WHERE grievance_id=$1 ORDER BY from_level`, [id])).rows;

/** Panel scenario up to the reply: L1 deadline ends up at end of Thu 24 Dec. */
async function panelGrievance(): Promise<GrievanceRow> {
  const g = await newG();
  await at(db.pool, '2026-12-15T10:00:00');
  await transition(db.pool, g.id, 'ACKNOWLEDGE', w.pe1);
  await transition(db.pool, g.id, 'START_REVIEW', w.pe1);
  await at(db.pool, '2026-12-16T10:00:00');
  await transition(db.pool, g.id, 'REQUEST_INFO', w.pe1, { message: 'q' });
  await at(db.pool, '2026-12-18T11:00:00');
  return transition(db.pool, g.id, 'CONTRACTOR_REPLY', w.contractorA, { message: 'a' });
}

describe('escalation: the panel scenario (step 3)', () => {
  it('jump, restart, jump: exactly one escalation per level, then Breached', async () => {
    const g = await panelGrievance();
    expect(g.current_due_at).toEqual(endOfDayIst('2026-12-24'));

    await at(db.pool, '2026-12-26T10:00:00');
    await sweep(db.pool);
    let x = await get(g.id);
    expect(x.current_level).toBe(2);
    expect(x.assigned_officer_id).toBe(w.pd1.id);
    expect(x.current_due_at).toEqual(endOfDayIst('2027-01-01'));
    expect(await escalations(g.id)).toEqual([
      { from_level: 1, to_level: 2, due_at_missed: endOfDayIst('2026-12-24'), effective_at: endOfDayIst('2026-12-24') },
    ]);

    // "Restart the server": brand new pool, run the worker again at the same time.
    const restarted = createPool(TEST_DB_URL);
    try {
      await sweep(restarted);
      expect(await escalations(g.id)).toHaveLength(1);

      await clock.set(restarted, new Date('2027-01-02T10:00:00+05:30'));
      await sweep(restarted);
      x = await get(g.id);
      expect(x.current_level).toBe(3);
      expect(x.assigned_officer_id).toBe(w.ce.id);
      expect(x.current_due_at).toEqual(endOfDayIst('2027-01-07'));

      await clock.set(restarted, new Date('2027-01-08T10:00:00+05:30'));
      await sweep(restarted);
      await sweep(restarted);
    } finally {
      await restarted.end();
    }
    x = await get(g.id);
    expect(x.breached).toBe(true);
    expect(x.current_level).toBe(3);
    const e = await escalations(g.id);
    expect(e.map((r) => [r.from_level, r.to_level])).toEqual([[1, 2], [2, 3], [3, null]]);
  });
});

describe('escalation rules', () => {
  it('a long outage catches up level by level in one sweep, with deadlines chained from the missed ones', async () => {
    const g = await newG();
    await at(db.pool, '2027-01-20T10:00:00');
    const r = await sweep(db.pool);
    expect(r).toMatchObject({ escalated: 2, breached: 1 });
    const e = await escalations(g.id);
    // L1 ack missed end 16 Dec → L2 due 5 days later (17,18,19,21,22) → missed → L3 due (23,24,28,29,30) → breached.
    expect(e.map((x) => x.due_at_missed)).toEqual([endOfDayIst('2026-12-16'), endOfDayIst('2026-12-22'), endOfDayIst('2026-12-30')]);
  });

  it('a missed acknowledgement escalates (before the resolve deadline)', async () => {
    const g = await newG();
    await at(db.pool, '2026-12-17T09:00:00');
    await sweep(db.pool);
    const x = await get(g.id);
    expect(x.current_level).toBe(2);
    expect((await escalations(g.id))[0].due_at_missed).toEqual(endOfDayIst('2026-12-16'));
  });

  it('does nothing before the deadline', async () => {
    const g = await newG();
    await at(db.pool, '2026-12-16T23:00:00');
    expect(await sweep(db.pool)).toMatchObject({ escalated: 0 });
    expect((await get(g.id)).current_level).toBe(1);
  });

  it('a paused grievance never escalates', async () => {
    const g = await newG();
    await at(db.pool, '2026-12-15T10:00:00');
    await transition(db.pool, g.id, 'ACKNOWLEDGE', w.pe1);
    await transition(db.pool, g.id, 'REQUEST_INFO', w.pe1, { message: 'q' });
    await at(db.pool, '2027-02-01T10:00:00');
    await sweep(db.pool);
    expect((await get(g.id)).current_level).toBe(1);
  });

  it('two or three servers sweeping at the same moment escalate each grievance exactly once', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 20; i++) ids.push((await newG()).id);
    await at(db.pool, '2026-12-17T09:00:00');
    const pools = [createPool(TEST_DB_URL), createPool(TEST_DB_URL), createPool(TEST_DB_URL)];
    try {
      const results = await Promise.all(pools.map((p, i) => sweep(p, { instanceId: 'api' + i })));
      expect(results.reduce((s, r) => s + r.escalated, 0)).toBe(20);
    } finally {
      await Promise.all(pools.map((p) => p.end()));
    }
    const rows = (await db.pool.query(`SELECT grievance_id, count(*)::int AS n FROM escalations GROUP BY grievance_id`)).rows;
    expect(rows).toHaveLength(20);
    expect(rows.every((r) => r.n === 1)).toBe(true);
  });

  it('moving the clock backwards never undoes anything and does not crash', async () => {
    const g = await newG();
    await at(db.pool, '2026-12-17T09:00:00');
    await sweep(db.pool);
    await at(db.pool, '2026-12-11T12:00:00');
    expect(await sweep(db.pool)).toMatchObject({ escalated: 0, breached: 0 });
    expect((await get(g.id)).current_level).toBe(2);
    expect(await escalations(g.id)).toHaveLength(1);
  });

  it('variant D: the next level officer on leave hands over to the alternate, history shows both', async () => {
    await db.pool.query(`INSERT INTO officer_leave(officer_id,from_date,to_date,alternate_officer_id) VALUES ($1,'2026-12-16','2026-12-18',$2)`, [w.pd1.id, w.pdAlt.id]);
    const g = await newG();
    await at(db.pool, '2026-12-17T09:00:00');
    await sweep(db.pool);
    expect((await get(g.id)).assigned_officer_id).toBe(w.pdAlt.id);
    const a = (await db.pool.query(`SELECT * FROM assignments WHERE grievance_id=$1 AND level=2`, [g.id])).rows[0];
    expect(a).toMatchObject({ intended_officer_id: w.pd1.id, actual_officer_id: w.pdAlt.id, reason: 'ESCALATED' });
  });

  it('writes audit (system actor) and notifies contractor, previous and new officer', async () => {
    const g = await newG();
    await at(db.pool, '2026-12-17T09:00:00');
    await sweep(db.pool);
    const a = (await db.pool.query(`SELECT * FROM audit_log WHERE entity_id=$1 AND action='ESCALATED' AND field='current_level'`, [g.id])).rows[0];
    expect(a).toMatchObject({ actor_id: null, old_value: '1', new_value: '2' });
    const n = (await db.pool.query(`SELECT DISTINCT user_id FROM notifications WHERE grievance_id=$1 AND subject LIKE '%scalated%'`, [g.id])).rows.map((r) => r.user_id).sort();
    expect(n).toEqual([w.contractorA.id, w.pe1.id, w.pd1.id].sort());
  });
});

describe('auto-close', () => {
  it('a resolved grievance with no reply for 10 working days closes by itself', async () => {
    const g = await newG();
    await at(db.pool, '2026-12-15T10:00:00');
    await transition(db.pool, g.id, 'ACKNOWLEDGE', w.pe1);
    await transition(db.pool, g.id, 'RESOLVE', w.pe1, { message: 'paid' });
    await at(db.pool, '2026-12-29T20:00:00');
    expect(await sweep(db.pool)).toMatchObject({ closed: 0 });
    await at(db.pool, '2026-12-30T00:30:00');
    expect(await sweep(db.pool)).toMatchObject({ closed: 1 });
    const x = await get(g.id);
    expect(x.status).toBe('CLOSED');
    const a = (await db.pool.query(`SELECT actor_id FROM audit_log WHERE entity_id=$1 AND action='AUTO_CLOSED'`, [g.id])).rows[0];
    expect(a.actor_id).toBeNull();
  });
});
