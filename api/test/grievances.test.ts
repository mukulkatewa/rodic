import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, ist, makeWorld, type World } from './fixtures.js';
import { withTx } from '../src/db/pool.js';
import { createGrievance } from '../src/domain/grievances.js';
import { findDuplicates } from '../src/domain/duplicates.js';
import { endOfDayIst } from '../src/sla/calendar.js';

let db: TestDb; let w: World;
beforeAll(async () => { db = await makeTestDb(); });
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); await at(db.pool, '2026-12-11T17:00:00'); });
afterAll(async () => db.close());

const base = { category: 'PAYMENT_DELAY' as const, subject: 'Running bill 4 unpaid for 60 days', description: 'RA bill 4 submitted on 10 Oct' };
const create = (over: Record<string, unknown> = {}, actor = () => w.contractorA) =>
  withTx(db.pool, (c) => createGrievance(c, { packageId: w.pkgA, ...base, ...over } as never, actor()));

describe('createGrievance', () => {
  it('Fri 17:00 with Monday holiday: ack due Wed 16, resolve due Tue 22', async () => {
    const g = await create();
    expect(g.number).toBe('GRV-2026-0001');
    expect(g.status).toBe('SUBMITTED');
    expect(g.current_level).toBe(1);
    expect(g.ack_due_at).toEqual(endOfDayIst('2026-12-16'));
    expect(g.original_due_at).toEqual(endOfDayIst('2026-12-22'));
    expect(g.current_due_at).toEqual(endOfDayIst('2026-12-22'));
    const audit = await db.pool.query(`SELECT action FROM audit_log WHERE entity='grievance' AND entity_id=$1`, [g.id]);
    expect(audit.rows.map((r) => r.action)).toContain('CREATED');
    const n = await db.pool.query(`SELECT user_id, channel FROM notifications WHERE grievance_id=$1`, [g.id]);
    expect(n.rows).toHaveLength(4);
    const msg = await db.pool.query(`SELECT kind FROM messages WHERE grievance_id=$1`, [g.id]);
    expect(msg.rows.map((r) => r.kind)).toEqual(['SUBMISSION']);
  });

  it('after 18:00 counts from the next working day', async () => {
    await at(db.pool, '2026-12-11T18:30:00');
    const g = await create();
    expect(g.ack_due_at).toEqual(endOfDayIst('2026-12-17'));
  });

  it('variant A: over ₹25 lakh starts at Level 2 with 5 days and no ack step', async () => {
    const g = await create({ amount: 2600000 });
    expect(g.current_level).toBe(2);
    expect(g.assigned_officer_id).toBe(w.pd1.id);
    expect(g.ack_due_at).toBeNull();
    expect(g.current_due_at).toEqual(endOfDayIst('2026-12-19'));
  });

  it('variant A: exactly ₹25 lakh stays at Level 1', async () => {
    expect((await create({ amount: 2500000 })).current_level).toBe(1);
  });

  it('variant A off: big amount stays at Level 1', async () => {
    await db.pool.query(`INSERT INTO settings(key,value) VALUES ('variantA','false')`);
    expect((await create({ amount: 9000000 })).current_level).toBe(1);
  });

  it('variant B: snapshots HOURS mode and counts working minutes', async () => {
    await db.pool.query(`INSERT INTO settings(key,value) VALUES ('variantB','true')`);
    await at(db.pool, '2026-12-15T09:30:00');
    const g = await create();
    expect(g.sla_mode).toBe('HOURS');
    expect(g.ack_due_at).toEqual(ist('2026-12-16T18:00:00')); // 1020 min = 2 office days
  });

  it('refuses a package of another company', async () => {
    await expect(create({ packageId: w.pkgB })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('keeps the settings snapshot on the grievance', async () => {
    const g = await create();
    expect(g.rules).toMatchObject({ variantA: true, variantC: true, variantD: true, variantB: false });
  });
});

describe('findDuplicates', () => {
  const q = (over: Record<string, unknown> = {}) =>
    findDuplicates(db.pool, { companyId: w.companyA, packageId: w.pkgA, category: 'PAYMENT_DELAY', subject: 'RA bill 4 unpaid 60 days', ...over } as never);

  it('finds a similar subject raised 10 days ago', async () => {
    await at(db.pool, '2026-12-01T11:00:00');
    const g = await create();
    await at(db.pool, '2026-12-11T11:00:00');
    const d = await q();
    expect(d.map((x) => x.id)).toEqual([g.id]);
  });

  it('ignores ones older than 30 days, other categories, other companies', async () => {
    await at(db.pool, '2026-11-05T11:00:00');
    await create();
    await at(db.pool, '2026-12-11T11:00:00');
    await create({ category: 'RFI_DELAY' });
    await create({ packageId: w.pkgB }, () => w.contractorB);
    expect(await q()).toEqual([]);
  });
});
