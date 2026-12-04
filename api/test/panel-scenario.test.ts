/**
 * The exact scenario the Rodic panel will run, end to end through the HTTP API:
 *  1. Friday 17:00, Monday is a holiday → check the deadline.
 *  2. Awaiting contractor for 2 working days, then reply → deadline moves by exactly 2.
 *  3. Jump past the deadline, restart the server, jump again → exactly one escalation per level.
 *  4. As a contractor, request another company's grievance and an internal note → refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { makeTestDb, TEST_DB_URL, type TestDb } from './helpers.js';
import { makeWorld, type World } from './fixtures.js';
import { as } from './api-helpers.js';
import { buildApp } from '../src/http/app.js';
import { createPool, type Pool } from '../src/db/pool.js';
import { sweep } from '../src/domain/escalation.js';

let db: TestDb; let w: World;
let pool: Pool; let app: Express;

function boot(p: Pool): Express {
  // Same wiring as server.ts: a clock change triggers an immediate sweep.
  return buildApp(p, { afterClockChange: () => sweep(p) });
}

beforeAll(async () => {
  db = await makeTestDb();
  await db.reset();
  w = await makeWorld(db.pool); // holidays: Mon 14 Dec 2026 (demo), Fri 25 Dec 2026 (Christmas)
  pool = createPool(TEST_DB_URL);
  app = boot(pool);
});
afterAll(async () => { await pool.end(); await db.close(); });

const setClock = (iso: string) => as(app, w.admin).post('/api/admin/clock').send({ set: iso });

describe('Panel scenario', () => {
  let id: number;

  it('1. Friday 17:00 with Monday holiday: acknowledge by Wed 16, resolve by Tue 22', async () => {
    expect((await setClock('2026-12-11T17:00:00+05:30')).status).toBe(200);
    const r = await as(app, w.contractorA).post('/api/grievances').send({
      packageId: w.pkgA, category: 'PAYMENT_DELAY', subject: 'RA bill 9 unpaid for 60 days', description: 'Submitted on 10 Oct', amount: 1200000, reference: 'RA-09',
    });
    expect(r.status).toBe(201);
    id = r.body.id;
    expect(r.body.ackDueAt).toBe('2026-12-16T18:29:59.999Z'); // Wed 16 Dec 23:59:59 IST
    expect(r.body.currentDueAt).toBe('2026-12-22T18:29:59.999Z'); // Tue 22 Dec 23:59:59 IST
    expect(r.body.deadline.dayZero).toBe('2026-12-11');
  });

  it('2. Awaiting contractor for 2 working days moves the deadline by exactly 2', async () => {
    await setClock('2026-12-15T10:00:00+05:30');
    expect((await as(app, w.pe1).post(`/api/grievances/${id}/actions/acknowledge`).send({ message: 'Received, checking with accounts' })).status).toBe(200);
    expect((await as(app, w.pe1).post(`/api/grievances/${id}/actions/start-review`).send({})).status).toBe(200);
    await setClock('2026-12-16T10:00:00+05:30');
    const p = await as(app, w.pe1).post(`/api/grievances/${id}/actions/request-info`).send({ message: 'Please upload the measurement book pages' });
    expect(p.body.status).toBe('AWAITING_CONTRACTOR');
    await as(app, w.pe1).post(`/api/grievances/${id}/internal-notes`).send({ body: 'Accounts says the bill is on hold for audit; do not tell the contractor yet.' });

    await setClock('2026-12-18T11:00:00+05:30');
    const r = await as(app, w.contractorA).post(`/api/grievances/${id}/actions/reply`).send({ message: 'Uploaded MB pages 41-47' });
    expect(r.status).toBe(200);
    expect(r.body.pausedUnits).toBe(2);
    expect(r.body.originalDueAt).toBe('2026-12-22T18:29:59.999Z');
    expect(r.body.currentDueAt).toBe('2026-12-24T18:29:59.999Z'); // moved by exactly 2 working days
  });

  it('3. jump past the deadline, restart, jump again: exactly one escalation per level', async () => {
    let r = await setClock('2026-12-26T10:00:00+05:30');
    expect(r.body.sweep).toMatchObject({ escalated: 1 });
    let g = (await as(app, w.admin).get(`/api/grievances/${id}`)).body;
    expect(g.currentLevel).toBe(2);
    expect(g.currentDueAt).toBe('2027-01-01T18:29:59.999Z');

    // ---- restart: throw away the app and its pool, start a fresh one on the same database ----
    await pool.end();
    pool = createPool(TEST_DB_URL);
    app = boot(pool);
    await sweep(pool); // what server.ts does on boot
    g = (await as(app, w.admin).get(`/api/grievances/${id}`)).body;
    expect(g.escalations).toHaveLength(1);

    r = await setClock('2027-01-02T10:00:00+05:30');
    g = (await as(app, w.admin).get(`/api/grievances/${id}`)).body;
    expect(g.currentLevel).toBe(3);
    expect(g.currentDueAt).toBe('2027-01-07T18:29:59.999Z');

    await setClock('2027-01-08T10:00:00+05:30');
    await setClock('2027-01-20T10:00:00+05:30'); // extra jumps change nothing more
    g = (await as(app, w.admin).get(`/api/grievances/${id}`)).body;
    expect(g.breached).toBe(true);
    expect(g.escalations.map((e: { fromLevel: number; toLevel: number | null }) => [e.fromLevel, e.toLevel])).toEqual([[1, 2], [2, 3], [3, null]]);
    const rows = (await db.pool.query(`SELECT from_level, count(*)::int AS n FROM escalations WHERE grievance_id=$1 GROUP BY from_level ORDER BY from_level`, [id])).rows;
    expect(rows).toEqual([{ from_level: 1, n: 1 }, { from_level: 2, n: 1 }, { from_level: 3, n: 1 }]);
  });

  it('4. another company cannot read it (404) and nobody outside the officers reads internal notes (403)', async () => {
    expect((await as(app, w.contractorB).get(`/api/grievances/${id}`)).status).toBe(404);
    expect((await as(app, w.contractorB).get(`/api/grievances/${id}/internal-notes`)).status).toBe(403);
    expect((await as(app, w.contractorA).get(`/api/grievances/${id}/internal-notes`)).status).toBe(403);
    const own = await as(app, w.contractorA).get(`/api/grievances/${id}`);
    expect(JSON.stringify(own.body)).not.toContain('do not tell the contractor');
  });
});
