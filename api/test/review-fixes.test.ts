import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { as } from './api-helpers.js';
import { buildApp } from '../src/http/app.js';
import { withTx } from '../src/db/pool.js';
import { createGrievance, transition } from '../src/domain/grievances.js';
import { sweep } from '../src/domain/escalation.js';
import { ensureJwtSecret } from '../src/db/secret.js';

let db: TestDb; let w: World; let app: Express;
beforeAll(async () => { db = await makeTestDb(); app = buildApp(db.pool); });
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); await at(db.pool, '2026-12-11T17:00:00'); });
afterAll(async () => db.close());

const raise = () => withTx(db.pool, (c) => createGrievance(c, { packageId: w.pkgA, category: 'PAYMENT_DELAY', subject: 'RA bill 4 unpaid', description: 'd' }, w.contractorA));

describe('notifications show deadlines in IST, not UTC ISO strings', () => {
  it('escalation email body uses a readable IST date', async () => {
    const g = await raise();
    await at(db.pool, '2026-12-17T10:00:00'); // ack deadline (Wed 16) missed
    await sweep(db.pool);
    const r = await db.pool.query(`SELECT body FROM notifications WHERE grievance_id=$1 AND channel='EMAIL' AND subject LIKE '%Escalated%'`, [g.id]);
    expect(r.rows.length).toBeGreaterThan(0);
    for (const { body } of r.rows) {
      expect(body).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
      expect(body).toMatch(/23:59 IST/);
    }
  });
});

describe('malformed ids and bodies are client errors, never 500', () => {
  it('non-numeric ids', async () => {
    expect((await as(app, w.contractorA).post('/api/notifications/abc/read')).status).toBe(400);
    expect((await as(app, w.admin).patch('/api/admin/users/abc').send({ active: false })).status).toBe(400);
    expect((await as(app, w.admin).delete('/api/admin/leave/abc')).status).toBe(400);
  });
  it('references to records that do not exist', async () => {
    const r = await as(app, w.admin).put('/api/admin/routing').send({ packageId: 999999, category: 'PAYMENT_DELAY', level: 1, officerId: w.pe1.id });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION');
  });
  it('a body over the limit is 413', async () => {
    const r = await as(app, w.contractorA).post('/api/grievances').set('content-type', 'application/json').send(JSON.stringify({ subject: 'x'.repeat(1_200_000) }));
    expect(r.status).toBe(413);
  });
});

describe('variant C: a reopen returns to the officer who resolved it', () => {
  it('alternate who resolved during leave gets it back even after the routed officer returns', async () => {
    await db.pool.query(`INSERT INTO officer_leave(officer_id,from_date,to_date,alternate_officer_id) VALUES ($1,'2026-12-11','2026-12-15',$2)`, [w.pe1.id, w.peAlt.id]);
    const g = await raise();
    expect(g.assigned_officer_id).toBe(w.peAlt.id);
    await at(db.pool, '2026-12-15T10:00:00');
    await transition(db.pool, g.id, 'ACKNOWLEDGE', w.peAlt as never, {});
    await transition(db.pool, g.id, 'RESOLVE', w.peAlt as never, { message: 'Paid' });
    await at(db.pool, '2026-12-16T10:00:00'); // pe1 is back
    const r = await transition(db.pool, g.id, 'DISPUTE', w.contractorA as never, { message: 'Not paid' });
    expect(r.assigned_officer_id).toBe(w.peAlt.id);
  });
});

describe('JWT secret', () => {
  it('without a configured secret, one random secret is created once and shared by every server', async () => {
    const env = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;
    try {
      const a = await ensureJwtSecret(db.pool);
      delete process.env.JWT_SECRET;
      const b = await ensureJwtSecret(db.pool);
      expect(a).toBe(b);
      expect(a.length).toBeGreaterThanOrEqual(40);
      expect(process.env.JWT_SECRET).toBe(a);
    } finally { if (env === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = env; }
  });
  it('the old published demo secret is never used', async () => {
    const env = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'local-demo-secret-change-me';
    try {
      expect(await ensureJwtSecret(db.pool)).not.toBe('local-demo-secret-change-me');
    } finally { if (env === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = env; }
  });
});
