import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { withTx } from '../src/db/pool.js';
import { createGrievance } from '../src/domain/grievances.js';
import { addHoliday, removeHoliday } from '../src/domain/holidays.js';
import { sweep } from '../src/domain/escalation.js';
import { endOfDayIst } from '../src/sla/calendar.js';

let db: TestDb; let w: World;
beforeAll(async () => { db = await makeTestDb(); });
beforeEach(async () => {
  await db.reset(); w = await makeWorld(db.pool);
  await db.pool.query(`DELETE FROM holidays`);
  await at(db.pool, '2026-12-11T17:00:00');
});
afterAll(async () => db.close());

const newG = () => withTx(db.pool, (c) => createGrievance(c, { packageId: w.pkgA, category: 'OTHER', subject: 'Site not handed over', description: 'd' }, w.contractorA));
const get = async (id: number) => (await db.pool.query(`SELECT * FROM grievances WHERE id=$1`, [id])).rows[0];

describe('holiday changes recompute open deadlines', () => {
  it('adding the Monday holiday after raising moves the deadlines; removing it moves them back', async () => {
    const g = await newG();
    expect(g.ack_due_at).toEqual(endOfDayIst('2026-12-15'));
    expect(g.current_due_at).toEqual(endOfDayIst('2026-12-21'));

    const n = await withTx(db.pool, (c) => addHoliday(c, '2026-12-14', 'Demo holiday', w.admin.id));
    expect(n).toBe(1);
    let x = await get(g.id);
    expect(x.ack_due_at).toEqual(endOfDayIst('2026-12-16'));
    expect(x.current_due_at).toEqual(endOfDayIst('2026-12-22'));
    const a = await db.pool.query(`SELECT field FROM audit_log WHERE entity_id=$1 AND action='HOLIDAYS_CHANGED'`, [g.id]);
    expect(a.rows.map((r) => r.field).sort()).toEqual(['ack_due_at', 'current_due_at', 'original_due_at']);

    await withTx(db.pool, (c) => removeHoliday(c, '2026-12-14', w.admin.id));
    x = await get(g.id);
    expect(x.ack_due_at).toEqual(endOfDayIst('2026-12-15'));
  });

  it('never undoes an escalation that already happened', async () => {
    const g = await newG();
    await at(db.pool, '2026-12-16T09:00:00');
    await sweep(db.pool);
    expect((await get(g.id)).current_level).toBe(2);
    await withTx(db.pool, (c) => addHoliday(c, '2026-12-14', 'Late holiday', w.admin.id));
    expect((await get(g.id)).current_level).toBe(2);
    expect((await db.pool.query(`SELECT count(*)::int AS n FROM escalations`)).rows[0].n).toBe(1);
  });

  it('rejects a bad date', async () => {
    await expect(withTx(db.pool, (c) => addHoliday(c, '2026-13-45', 'x', w.admin.id))).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
