import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { withTx } from '../src/db/pool.js';
import { createGrievance, transition } from '../src/domain/grievances.js';
import { endOfDayIst } from '../src/sla/calendar.js';
import type { GrievanceRow } from '../src/domain/types.js';

let db: TestDb; let w: World; let g: GrievanceRow;
beforeAll(async () => { db = await makeTestDb(); });
beforeEach(async () => {
  await db.reset(); w = await makeWorld(db.pool);
  await at(db.pool, '2026-12-11T17:00:00');
  g = await withTx(db.pool, (c) => createGrievance(c, { packageId: w.pkgA, category: 'PAYMENT_DELAY', subject: 'RA bill 4 unpaid', description: 'd' }, w.contractorA));
});
afterAll(async () => db.close());

const t = (action: Parameters<typeof transition>[2], actor: () => World[keyof World], payload: Record<string, unknown> = {}) =>
  transition(db.pool, g.id, action, actor() as never, payload);

async function toReview() {
  await at(db.pool, '2026-12-15T10:00:00');
  await t('ACKNOWLEDGE', () => w.pe1);
  await t('START_REVIEW', () => w.pe1);
}

describe('clock pause (panel step 2)', () => {
  it('2 working days on Awaiting contractor move the deadline by exactly 2', async () => {
    await toReview();
    await at(db.pool, '2026-12-16T10:00:00');
    const p = await t('REQUEST_INFO', () => w.pe1, { message: 'Please share the measurement book' });
    expect(p.status).toBe('AWAITING_CONTRACTOR');
    expect(p.paused_at).not.toBeNull();
    await at(db.pool, '2026-12-18T11:00:00');
    const r = await t('CONTRACTOR_REPLY', () => w.contractorA, { message: 'Attached' });
    expect(r.status).toBe('UNDER_REVIEW');
    expect(r.paused_units).toBe(2);
    expect(r.original_due_at).toEqual(endOfDayIst('2026-12-22'));
    expect(r.current_due_at).toEqual(endOfDayIst('2026-12-24'));
    expect(r.paused_at).toBeNull();
    const a = await db.pool.query(`SELECT old_value,new_value FROM audit_log WHERE entity_id=$1 AND action='CONTRACTOR_REPLY' AND field='current_due_at'`, [g.id]);
    expect(a.rows[0]).toEqual({ old_value: endOfDayIst('2026-12-22').toISOString(), new_value: endOfDayIst('2026-12-24').toISOString() });
  });

  it('same-day reply does not move the deadline', async () => {
    await toReview();
    await t('REQUEST_INFO', () => w.pe1, { message: 'q' });
    await at(db.pool, '2026-12-15T16:00:00');
    const r = await t('CONTRACTOR_REPLY', () => w.contractorA, { message: 'a' });
    expect(r.current_due_at).toEqual(endOfDayIst('2026-12-22'));
  });

  it('officer can withdraw the request; same pause maths', async () => {
    await toReview();
    await t('REQUEST_INFO', () => w.pe1, { message: 'q' });
    await at(db.pool, '2026-12-16T10:00:00');
    const r = await t('WITHDRAW_REQUEST', () => w.pe1);
    expect(r.paused_units).toBe(1);
    expect(r.current_due_at).toEqual(endOfDayIst('2026-12-23'));
  });
});

describe('guards', () => {
  it('contractor cannot acknowledge', async () => {
    await expect(t('ACKNOWLEDGE', () => w.contractorA)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('other company contractor gets NOT_FOUND', async () => {
    await toReview();
    await t('REQUEST_INFO', () => w.pe1, { message: 'q' });
    await expect(t('CONTRACTOR_REPLY', () => w.contractorB, { message: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('an officer not assigned cannot act', async () => {
    await expect(t('ACKNOWLEDGE', () => w.pe2)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('accept is only possible after resolution', async () => {
    await toReview();
    await expect(t('ACCEPT', () => w.contractorA)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });
  it('request info needs a message', async () => {
    await toReview();
    await expect(t('REQUEST_INFO', () => w.pe1, {})).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('admin may act for an officer', async () => {
    expect((await t('ACKNOWLEDGE', () => w.admin)).status).toBe('ACKNOWLEDGED');
  });
});

describe('resolve, accept, dispute, auto-close window', () => {
  it('resolve sets an auto-close date 10 working days later; accept closes with a rating', async () => {
    await toReview();
    const r = await t('RESOLVE', () => w.pe1, { message: 'Bill released on 15 Dec' });
    expect(r.status).toBe('RESOLVED');
    expect(r.auto_close_at).toEqual(endOfDayIst('2026-12-29')); // 16,17,18,19(3rd Sat),21,22,23,24,[25 Xmas, 26 4th Sat],28,29
    const c = await t('ACCEPT', () => w.contractorA, { rating: 5, ratingComment: 'Quick' });
    expect(c.status).toBe('CLOSED');
    expect(c.rating).toBe(5);
  });

  it('dispute after the 10-day window is refused', async () => {
    await toReview();
    await t('RESOLVE', () => w.pe1, { message: 'done' });
    await at(db.pool, '2026-12-31T10:00:00');
    await expect(t('DISPUTE', () => w.contractorA, { message: 'no' })).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('variant C: first dispute returns to the resolving level, second goes to L3 with 3 days', async () => {
    await toReview();
    await t('RESOLVE', () => w.pe1, { message: 'done' });
    await at(db.pool, '2026-12-16T10:00:00');
    const r1 = await t('DISPUTE', () => w.contractorA, { message: 'Only half paid' });
    expect(r1).toMatchObject({ status: 'REOPENED', current_level: 1, cycle: 2, reopen_count: 1, assigned_officer_id: w.pe1.id });
    expect(r1.current_due_at).toEqual(endOfDayIst('2026-12-24')); // 7 days from Wed 16 (Sat 19 works)
    await t('START_REVIEW', () => w.pe1);
    await t('RESOLVE', () => w.pe1, { message: 'Paid rest' });
    await at(db.pool, '2026-12-17T10:00:00');
    const r2 = await t('DISPUTE', () => w.contractorA, { message: 'Still not' });
    expect(r2).toMatchObject({ status: 'REOPENED', current_level: 3, cycle: 3, reopen_count: 2, assigned_officer_id: w.ce.id });
    expect(r2.current_due_at).toEqual(endOfDayIst('2026-12-21')); // 18, 19, 21
    const a = await db.pool.query(`SELECT reason FROM assignments WHERE grievance_id=$1 ORDER BY id DESC LIMIT 1`, [g.id]);
    expect(a.rows[0].reason).toBe('SECOND_DISPUTE');
  });

  it('variant C off (snapshot): second dispute stays at the resolving level', async () => {
    await db.pool.query(`UPDATE grievances SET rules = rules || '{"variantC": false}' WHERE id=$1`, [g.id]);
    await toReview();
    await t('RESOLVE', () => w.pe1, { message: 'done' });
    await t('DISPUTE', () => w.contractorA, { message: 'x' });
    await t('START_REVIEW', () => w.pe1);
    await t('RESOLVE', () => w.pe1, { message: 'done' });
    const r2 = await t('DISPUTE', () => w.contractorA, { message: 'y' });
    expect(r2.current_level).toBe(1);
  });
});

describe('audit and outbox', () => {
  it('every transition writes audit rows and notifies contractor and officer', async () => {
    await at(db.pool, '2026-12-15T10:00:00');
    await t('ACKNOWLEDGE', () => w.pe1);
    const a = await db.pool.query(`SELECT * FROM audit_log WHERE entity_id=$1 AND action='ACKNOWLEDGE'`, [g.id]);
    expect(a.rows[0]).toMatchObject({ actor_id: w.pe1.id, field: 'status', old_value: 'SUBMITTED', new_value: 'ACKNOWLEDGED' });
    const n = await db.pool.query(`SELECT DISTINCT user_id FROM notifications WHERE grievance_id=$1 AND subject LIKE '%Acknowledged%'`, [g.id]);
    expect(n.rows.map((r) => r.user_id).sort()).toEqual([w.contractorA.id, w.pe1.id].sort());
  });
});
