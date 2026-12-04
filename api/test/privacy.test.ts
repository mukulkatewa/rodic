import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { as } from './api-helpers.js';
import { buildApp } from '../src/http/app.js';

let db: TestDb; let w: World; let app: Express;
let gA: number; let internalAtt: number; let publicAtt: number;
const SECRET = 'Contractor is bluffing about the delay, hold the payment';

beforeAll(async () => { db = await makeTestDb(); app = buildApp(db.pool); });
beforeEach(async () => {
  await db.reset(); w = await makeWorld(db.pool);
  await at(db.pool, '2026-12-11T17:00:00');
  const r = await as(app, w.contractorA).post('/api/grievances')
    .field('packageId', String(w.pkgA)).field('category', 'PAYMENT_DELAY')
    .field('subject', 'RA bill 4 unpaid').field('description', 'Unpaid for 60 days')
    .attach('files', Buffer.from('%PDF-1.4 bill'), { filename: 'bill.pdf', contentType: 'application/pdf' });
  expect(r.status).toBe(201);
  gA = r.body.id;
  publicAtt = r.body.messages[0].attachments[0].id;
  const n = await as(app, w.pe1).post(`/api/grievances/${gA}/internal-notes`)
    .field('body', SECRET)
    .attach('files', Buffer.from('%PDF-1.4 secret'), { filename: 'internal-memo.pdf', contentType: 'application/pdf' });
  expect(n.status).toBe(201);
  internalAtt = n.body.attachments[0].id;
});
afterAll(async () => db.close());

describe('panel step 4: contractor cannot reach other companies or internal notes', () => {
  it("another company's grievance → 404 (no hint that it exists)", async () => {
    const r = await as(app, w.contractorB).get(`/api/grievances/${gA}`);
    expect(r.status).toBe(404);
    const missing = await as(app, w.contractorB).get(`/api/grievances/999999`);
    expect(r.body).toEqual(missing.body);
  });

  it("another company's internal notes → 403", async () => {
    expect((await as(app, w.contractorB).get(`/api/grievances/${gA}/internal-notes`)).status).toBe(403);
  });

  it('own internal notes → 403 as well', async () => {
    expect((await as(app, w.contractorA).get(`/api/grievances/${gA}/internal-notes`)).status).toBe(403);
    expect((await as(app, w.contractorA).post(`/api/grievances/${gA}/internal-notes`).send({ body: 'x' })).status).toBe(403);
  });

  it('own grievance detail never contains internal notes or internal attachments', async () => {
    const r = await as(app, w.contractorA).get(`/api/grievances/${gA}`);
    expect(r.status).toBe(200);
    const raw = JSON.stringify(r.body);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain('internal-memo.pdf');
    expect(r.body).not.toHaveProperty('internalNotes');
    expect(r.body).not.toHaveProperty('audit');
  });

  it('the list for company B does not include company A', async () => {
    const r = await as(app, w.contractorB).get('/api/grievances');
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([]);
  });

  it('internal attachment download → 404 for the contractor, 200 for the officer', async () => {
    expect((await as(app, w.contractorA).get(`/api/attachments/${internalAtt}`)).status).toBe(404);
    expect((await as(app, w.pe1).get(`/api/attachments/${internalAtt}`)).status).toBe(200);
  });

  it("another company's public attachment → 404; own → 200", async () => {
    expect((await as(app, w.contractorB).get(`/api/attachments/${publicAtt}`)).status).toBe(404);
    const ok = await as(app, w.contractorA).get(`/api/attachments/${publicAtt}`);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-disposition']).toContain('attachment');
  });

  it("acting on another company's grievance → 404", async () => {
    expect((await as(app, w.contractorB).post(`/api/grievances/${gA}/actions/reply`).send({ message: 'x' })).status).toBe(404);
  });

  it('officer sees internal notes (200) and the officer view', async () => {
    const r = await as(app, w.pe1).get(`/api/grievances/${gA}`);
    expect(r.body.internalNotes[0].body).toBe(SECRET);
    expect(r.body.internalNotes[0].attachments[0].filename).toBe('internal-memo.pdf');
    expect((await as(app, w.pe1).get(`/api/grievances/${gA}/internal-notes`)).status).toBe(200);
  });

  it('an officer with no link to the grievance cannot open it', async () => {
    expect((await as(app, w.pe2).get(`/api/grievances/${gA}`)).status).toBe(404);
  });
});

describe('authentication and validation', () => {
  it('no token → 401; bad token → 401', async () => {
    expect((await request(app).get('/api/grievances')).status).toBe(401);
    expect((await request(app).get('/api/grievances').set('Authorization', 'Bearer nope')).status).toBe(401);
  });

  it('contractor on admin routes → 403', async () => {
    expect((await as(app, w.contractorA).get('/api/admin/users')).status).toBe(403);
  });

  it('login works with the right password and fails with the wrong one', async () => {
    const bcrypt = (await import('bcryptjs')).default;
    await db.pool.query(`UPDATE users SET password_hash=$1 WHERE id=$2`, [await bcrypt.hash('Rodic@123', 4), w.contractorA.id]);
    const ok = await request(app).post('/api/auth/login').send({ email: 'a@sahyadri', password: 'Rodic@123' });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    expect(ok.body.user).not.toHaveProperty('password_hash');
    const bad = await request(app).post('/api/auth/login').send({ email: 'a@sahyadri', password: 'wrong' });
    expect(bad.status).toBe(401);
  });

  it('bad input → 400 with field errors and nothing written', async () => {
    const before = (await db.pool.query(`SELECT count(*)::int n FROM grievances`)).rows[0].n;
    const post = (fields: Record<string, string>) => {
      const r = as(app, w.contractorA).post('/api/grievances');
      for (const [k, v] of Object.entries({ packageId: String(w.pkgA), category: 'OTHER', subject: 'ok subject', description: 'd', ...fields })) r.field(k, v);
      return r;
    };
    const neg = await post({ amount: '-5' });
    expect(neg.status).toBe(400);
    expect(neg.body.error.fields).toHaveProperty('amount');
    expect((await post({ category: 'FOO' })).status).toBe(400);
    expect((await post({ subject: 'x'.repeat(201) })).status).toBe(400);
    expect((await post({ amount: 'abc' })).status).toBe(400);
    const exe = await post({}).attach('files', Buffer.from('MZ'), { filename: 'virus.exe', contentType: 'application/x-msdownload' });
    expect(exe.status).toBe(400);
    expect((await db.pool.query(`SELECT count(*)::int n FROM grievances`)).rows[0].n).toBe(before);
  });
});
