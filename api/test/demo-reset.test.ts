import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { makeTestDb, type TestDb } from './helpers.js';
import { buildApp } from '../src/http/app.js';
import { seed, DEMO_PASSWORD } from '../src/db/seed.js';
import { sweep } from '../src/domain/escalation.js';

let db: TestDb; let app: Express;
const one = async (sql: string) => (await db.pool.query(sql)).rows[0];
const login = async (email: string) => (await request(app).post('/api/auth/login').send({ email, password: DEMO_PASSWORD })).body.token as string;

beforeAll(async () => {
  db = await makeTestDb();
  await db.reset();
  await db.pool.query(`INSERT INTO settings(key, value) VALUES ('jwt_secret', to_jsonb('keep-me'::text))`);
  await seed(db.pool);
  app = buildApp(db.pool);
}, 120_000);
afterAll(async () => db.close());

describe('admin: reset demo data', () => {
  it('puts back the fresh sample data after the clock was moved and data was added', async () => {
    const before = {
      grievances: (await one(`SELECT count(*)::int n FROM grievances`)).n,
      escalations: (await one(`SELECT count(*)::int n FROM escalations`)).n,
    };
    const admin = await login('admin@demo.in');

    // Make a mess: a new account, and the test clock a month ahead (which escalates open grievances).
    await request(app).post('/api/auth/register').send({ name: 'Temp User', email: 'temp@x.in', password: 'Welcome@123', companyName: 'Temp Co' });
    expect((await request(app).post('/api/admin/clock').set('Authorization', `Bearer ${admin}`).send({ advanceMs: 30 * 86_400_000 })).status).toBe(200);
    await sweep(db.pool);
    expect((await one(`SELECT count(*)::int n FROM escalations`)).n).toBeGreaterThan(before.escalations);

    const r = await request(app).post('/api/admin/demo/reset').set('Authorization', `Bearer ${admin}`).send({});
    expect(r.status).toBe(200);

    expect((await one(`SELECT count(*)::int n FROM grievances`)).n).toBe(before.grievances);
    expect((await one(`SELECT count(*)::int n FROM escalations`)).n).toBe(before.escalations);
    expect((await one(`SELECT count(*)::int n FROM users WHERE email='temp@x.in'`)).n).toBe(0);
    expect(Number((await one(`SELECT value #>> '{}' v FROM settings WHERE key='clock_offset_ms'`)).v)).toBe(0);
    // The signing secret survives, so the admin who pressed the button stays signed in.
    expect((await one(`SELECT value #>> '{}' s FROM settings WHERE key='jwt_secret'`)).s).toBe('keep-me');
    expect((await request(app).get('/api/me').set('Authorization', `Bearer ${admin}`)).status).toBe(200);
    // And the reset itself is recorded.
    expect((await one(`SELECT count(*)::int n FROM audit_log WHERE action='DEMO_RESET'`)).n).toBe(1);
  }, 120_000);

  it('is for admins only', async () => {
    const t = await login('pe1@demo.in');
    expect((await request(app).post('/api/admin/demo/reset').set('Authorization', `Bearer ${t}`).send({})).status).toBe(403);
  });

  it('is refused when the test clock (dev mode) is off', async () => {
    const admin = await login('admin@demo.in');
    process.env.DEV_CLOCK = 'false';
    try {
      expect((await request(app).post('/api/admin/demo/reset').set('Authorization', `Bearer ${admin}`).send({})).status).toBe(403);
    } finally { process.env.DEV_CLOCK = 'true'; }
  });
});
