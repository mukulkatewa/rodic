import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { makeTestDb, type TestDb } from './helpers.js';
import { seed, DEMO_PASSWORD } from '../src/db/seed.js';
import { sweep } from '../src/domain/escalation.js';
import { clock } from '../src/sla/clock.js';
import { CATEGORIES } from '../src/domain/types.js';

let db: TestDb;
beforeAll(async () => { db = await makeTestDb(); await db.reset(); await seed(db.pool); await sweep(db.pool); });
afterAll(async () => db.close());

const one = async (sql: string, p: unknown[] = []) => (await db.pool.query(sql, p)).rows[0];

describe('seed', () => {
  it('creates the demo logins with the demo password', async () => {
    for (const email of ['admin@demo.in', 'contractor@sahyadri.in', 'contractor@narmada.in', 'pe1@demo.in', 'pd1@demo.in', 'ce@demo.in']) {
      const u = await one(`SELECT password_hash FROM users WHERE email=$1`, [email]);
      expect(u, email).toBeTruthy();
      expect(await bcrypt.compare(DEMO_PASSWORD, u.password_hash)).toBe(true);
    }
  });

  it('fills the routing table for every package, category and level', async () => {
    const pk = (await one(`SELECT count(*)::int n FROM packages`)).n;
    expect((await one(`SELECT count(*)::int n FROM routing_rules`)).n).toBe(pk * CATEGORIES.length * 3);
  });

  it('has the demo holiday and real fixed-date holidays', async () => {
    expect((await one(`SELECT name FROM holidays WHERE date='2026-12-14'`)).name).toMatch(/demo/i);
    expect(await one(`SELECT 1 AS x FROM holidays WHERE date='2026-12-25'`)).toBeTruthy();
  });

  it('leaves the test clock at real time', async () => {
    expect(await clock.offsetMs(db.pool)).toBe(0);
  });

  it('has realistic history covering every interesting state', async () => {
    const s = (await db.pool.query(`SELECT status, count(*)::int n FROM grievances GROUP BY status`)).rows;
    const by = Object.fromEntries(s.map((r) => [r.status, r.n]));
    expect(by.CLOSED).toBeGreaterThanOrEqual(5);
    expect(by.AWAITING_CONTRACTOR).toBeGreaterThanOrEqual(1);
    expect(by.RESOLVED).toBeGreaterThanOrEqual(1);
    expect(by.SUBMITTED).toBeGreaterThanOrEqual(1);
    expect((await one(`SELECT count(*)::int n FROM grievances WHERE breached`)).n).toBeGreaterThanOrEqual(1);
    expect((await one(`SELECT count(*)::int n FROM internal_notes`)).n).toBeGreaterThanOrEqual(1);
    expect((await one(`SELECT count(*)::int n FROM grievances WHERE reopen_count >= 2`)).n).toBeGreaterThanOrEqual(1);
    expect((await one(`SELECT count(*)::int n FROM grievances WHERE amount > 2500000 AND rules->>'variantA' = 'true'`)).n).toBeGreaterThanOrEqual(1);
    expect((await one(`SELECT count(*)::int n FROM escalations`)).n).toBeGreaterThanOrEqual(3);
  });

  it('is safe to run twice', async () => {
    const before = (await one(`SELECT count(*)::int n FROM grievances`)).n;
    await seed(db.pool);
    expect((await one(`SELECT count(*)::int n FROM grievances`)).n).toBe(before);
  });
});
