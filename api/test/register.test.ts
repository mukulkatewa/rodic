import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { buildApp } from '../src/http/app.js';

let db: TestDb; let w: World; let app: Express;
beforeAll(async () => { db = await makeTestDb(); app = buildApp(db.pool); });
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); await at(db.pool, '2026-12-11T10:00:00'); });
afterAll(async () => db.close());

const body = { name: 'Kiran Rao', email: 'Kiran@Deccan.in', password: 'Welcome@123', companyName: 'Deccan Highways Pvt Ltd' };
const register = (b: object = body) => request(app).post('/api/auth/register').send(b);

describe('contractor self-registration', () => {
  it('creates a new contractor company and user, signs them in, and they can sign in again later', async () => {
    const r = await register();
    expect(r.status).toBe(201);
    expect(r.body.token).toBeTruthy();
    expect(r.body.user).toMatchObject({ name: 'Kiran Rao', email: 'kiran@deccan.in', role: 'CONTRACTOR', company: { name: 'Deccan Highways Pvt Ltd', type: 'CONTRACTOR' } });

    const me = await request(app).get('/api/me').set('Authorization', `Bearer ${r.body.token}`);
    expect(me.status).toBe(200);
    const again = await request(app).post('/api/auth/login').send({ email: 'kiran@deccan.in', password: 'Welcome@123' });
    expect(again.status).toBe(200);
  });

  it('a new company sees no packages and no other company’s grievances', async () => {
    const t = (await register()).body.token;
    expect((await request(app).get('/api/packages').set('Authorization', `Bearer ${t}`)).body).toEqual([]);
    expect((await request(app).get('/api/grievances').set('Authorization', `Bearer ${t}`)).body.items ?? []).toEqual([]);
  });

  it('refuses to join an existing company by name, so nobody can read another contractor’s grievances', async () => {
    const existing = (await db.pool.query(`SELECT name FROM companies WHERE id=$1`, [w.contractorA.company_id])).rows[0].name;
    const r = await register({ ...body, companyName: ` ${existing.toUpperCase()} ` });
    expect(r.status).toBe(409);
    expect(r.body.error.fields.companyName).toMatch(/already/);
  });

  it('refuses an email already in use, in any letter case', async () => {
    await register();
    const r = await register({ ...body, email: 'KIRAN@deccan.in', companyName: 'Other Co' });
    expect(r.status).toBe(409);
    expect(r.body.error.fields.email).toMatch(/already/);
  });

  it('validates the fields', async () => {
    const r = await register({ name: '', email: 'not-an-email', password: 'short', companyName: '' });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.error.fields).sort()).toEqual(['companyName', 'email', 'name', 'password']);
  });

  it('is audited and tells the admins, who must link a package', async () => {
    const r = await register();
    const audit = await db.pool.query(`SELECT action FROM audit_log WHERE entity='user' AND entity_id=$1`, [r.body.user.id]);
    expect(audit.rows.map((x) => x.action)).toContain('REGISTERED');
    const n = await db.pool.query(`SELECT channel, subject FROM notifications WHERE user_id=$1`, [w.admin.id]);
    expect(n.rows.length).toBe(2);
    expect(n.rows[0].subject).toMatch(/Deccan Highways/);
  });
});
