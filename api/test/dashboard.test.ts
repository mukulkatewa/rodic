import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { withTx } from '../src/db/pool.js';
import { createGrievance, transition } from '../src/domain/grievances.js';
import { sweep } from '../src/domain/escalation.js';
import { getDashboard } from '../src/domain/dashboard.js';

let db: TestDb; let w: World;
beforeAll(async () => { db = await makeTestDb(); });
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); });
afterAll(async () => db.close());

const raiseAt = async (when: string, category = 'PAYMENT_DELAY') => {
  await at(db.pool, when);
  return withTx(db.pool, (c) => createGrievance(c, { packageId: w.pkgA, category: category as never, subject: 'S ' + when, description: 'd' }, w.contractorA));
};

describe('dashboard', () => {
  it('ageing buckets count working days since submission', async () => {
    // Working days elapsed by Wed 16 Dec: 2, 9, 19 and 32.
    for (const d of ['2026-12-11', '2026-12-03', '2026-11-20', '2026-11-04']) {
      const g = await raiseAt(d + 'T10:00:00');
      // Park them so the worker does not escalate them while we measure ageing.
      await transition(db.pool, g.id, 'ACKNOWLEDGE', w.pe1);
      await transition(db.pool, g.id, 'REQUEST_INFO', w.pe1, { message: 'q' });
    }
    await at(db.pool, '2026-12-16T10:00:00');
    const d = await getDashboard(db.pool);
    expect(d.ageing).toEqual({ '0-7': 1, '8-15': 1, '16-30': 1, '30+': 1 });
    expect(d.totals.open).toBe(4);
  });

  it('open by level and category', async () => {
    await raiseAt('2026-12-11T10:00:00', 'PAYMENT_DELAY');
    await raiseAt('2026-12-11T10:00:00', 'RFI_DELAY');
    await raiseAt('2026-12-11T10:00:00', 'RFI_DELAY');
    const d = await getDashboard(db.pool);
    expect(d.openByLevelCategory).toEqual(expect.arrayContaining([
      { level: 1, category: 'PAYMENT_DELAY', count: 1 },
      { level: 1, category: 'RFI_DELAY', count: 2 },
    ]));
  });

  it('breach rate per officer = grievances escalated away from them ÷ grievances they held', async () => {
    const g1 = await raiseAt('2026-12-11T10:00:00');
    await raiseAt('2026-12-11T10:00:00');
    await transition(db.pool, g1.id, 'ACKNOWLEDGE', w.pe1);
    await at(db.pool, '2026-12-17T09:00:00'); // g2's acknowledgement is overdue → escalates from pe1
    await sweep(db.pool);
    const d = await getDashboard(db.pool);
    const pe1 = d.breachByOfficer.find((o) => o.officerId === w.pe1.id)!;
    expect(pe1).toMatchObject({ handled: 2, breached: 1, rate: 0.5 });
  });

  it('average resolution time in working days', async () => {
    const g = await raiseAt('2026-12-11T10:00:00');
    await at(db.pool, '2026-12-16T10:00:00');
    await transition(db.pool, g.id, 'ACKNOWLEDGE', w.pe1);
    await transition(db.pool, g.id, 'RESOLVE', w.pe1, { message: 'ok' });
    const g2 = await raiseAt('2026-12-15T10:00:00');
    await at(db.pool, '2026-12-19T10:00:00');
    await transition(db.pool, g2.id, 'ACKNOWLEDGE', w.pe1);
    await transition(db.pool, g2.id, 'RESOLVE', w.pe1, { message: 'ok' });
    const d = await getDashboard(db.pool);
    expect(d.avgResolutionDays).toBe(3); // (2 + 4) / 2
  });
});
