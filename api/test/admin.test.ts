import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import ExcelJS from 'exceljs';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, ist, type World } from './fixtures.js';
import { as } from './api-helpers.js';
import { buildApp } from '../src/http/app.js';
import { sweep } from '../src/domain/escalation.js';

let db: TestDb; let w: World; let app: Express; let sweeps = 0;
beforeAll(async () => {
  db = await makeTestDb();
  app = buildApp(db.pool, { afterClockChange: async () => { sweeps++; return sweep(db.pool); } });
});
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); await at(db.pool, '2026-12-11T17:00:00'); });
afterAll(async () => db.close());

const raise = () => as(app, w.contractorA).post('/api/grievances').send({ packageId: w.pkgA, category: 'PAYMENT_DELAY', subject: 'RA bill 4 unpaid', description: 'd' });

describe('test clock API', () => {
  it('admin sets the clock, everyone reads it, and a sweep runs immediately', async () => {
    const g = (await raise()).body;
    const before = sweeps;
    const r = await as(app, w.admin).post('/api/admin/clock').send({ set: '2026-12-17T09:00:00+05:30' });
    expect(r.status).toBe(200);
    expect(sweeps).toBe(before + 1);
    expect(r.body.sweep).toMatchObject({ escalated: 1 });
    const c = await as(app, w.contractorA).get('/api/clock');
    expect(Math.abs(new Date(c.body.appNow).getTime() - ist('2026-12-17T09:00:00').getTime())).toBeLessThan(5000);
    expect((await as(app, w.admin).get(`/api/grievances/${g.id}`)).body.currentLevel).toBe(2);
  });

  it('advance and reset', async () => {
    const r = await as(app, w.admin).post('/api/admin/clock').send({ advanceMs: 86400000 });
    expect(Math.abs(new Date(r.body.appNow).getTime() - ist('2026-12-12T17:00:00').getTime())).toBeLessThan(5000);
    const z = await as(app, w.admin).post('/api/admin/clock').send({ reset: true });
    expect(Math.abs(new Date(z.body.appNow).getTime() - Date.now())).toBeLessThan(5000);
  });

  it('is refused when DEV_CLOCK is off', async () => {
    process.env.DEV_CLOCK = 'false';
    try {
      const r = await as(app, w.admin).post('/api/admin/clock').send({ advanceMs: 1000 });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('CLOCK_DISABLED');
    } finally { process.env.DEV_CLOCK = 'true'; }
  });

  it('officers cannot move the clock', async () => {
    expect((await as(app, w.pe1).post('/api/admin/clock').send({ advanceMs: 1 })).status).toBe(403);
  });
});

describe('admin management', () => {
  it('routing edit applies only to new grievances', async () => {
    const g1 = (await raise()).body;
    const put = await as(app, w.admin).put('/api/admin/routing').send({ packageId: w.pkgA, category: 'PAYMENT_DELAY', level: 1, officerId: w.pe2.id });
    expect(put.status).toBe(200);
    const g2 = (await raise()).body;
    expect((await as(app, w.admin).get(`/api/grievances/${g1.id}`)).body.assignedOfficer.name).toBe('PE One');
    expect(g2.assignedOfficer.name).toBe('PE Two');
  });

  it('routing rejects a non-officer', async () => {
    const r = await as(app, w.admin).put('/api/admin/routing').send({ packageId: w.pkgA, category: 'PAYMENT_DELAY', level: 1, officerId: w.contractorA.id });
    expect(r.status).toBe(400);
  });

  it('adding a holiday recomputes open deadlines and says how many', async () => {
    await db.pool.query(`DELETE FROM holidays`);
    await raise();
    const r = await as(app, w.admin).post('/api/admin/holidays').send({ date: '2026-12-15', name: 'Extra' });
    expect(r.status).toBe(201);
    expect(r.body.recomputed).toBe(1);
    expect((await as(app, w.admin).delete('/api/admin/holidays/2026-12-15')).body.recomputed).toBe(1);
  });

  it('leave: create, list, delete; alternate must differ', async () => {
    const r = await as(app, w.admin).post('/api/admin/leave').send({ officerId: w.pe1.id, fromDate: '2026-12-20', toDate: '2026-12-24', alternateOfficerId: w.peAlt.id });
    expect(r.status).toBe(201);
    expect((await as(app, w.admin).get('/api/admin/leave')).body[0]).toMatchObject({ officer: 'PE One', alternate: 'PE Alternate' });
    expect((await as(app, w.admin).post('/api/admin/leave').send({ officerId: w.pe1.id, fromDate: '2026-12-20', toDate: '2026-12-24', alternateOfficerId: w.pe1.id })).status).toBe(400);
    expect((await as(app, w.admin).delete(`/api/admin/leave/${r.body.id}`)).status).toBe(204);
  });

  it('users: create a contractor user who can sign in; email must be unique', async () => {
    const r = await as(app, w.admin).post('/api/admin/users').send({ name: 'New', email: 'new@sahyadri', password: 'Strong@123', role: 'CONTRACTOR', companyId: w.companyA });
    expect(r.status).toBe(201);
    expect(r.body).not.toHaveProperty('password_hash');
    expect((await as(app, w.admin).post('/api/admin/users').send({ name: 'Dup', email: 'new@sahyadri', password: 'Strong@123', role: 'CONTRACTOR', companyId: w.companyA })).status).toBe(409);
  });

  it('settings: update a variant switch', async () => {
    const r = await as(app, w.admin).put('/api/admin/settings').send({ variantB: true, variantAThreshold: 3000000 });
    expect(r.body).toMatchObject({ variantB: true, variantAThreshold: 3000000 });
  });

  it('audit and outbox are readable by admin', async () => {
    await raise();
    expect((await as(app, w.admin).get('/api/admin/audit')).body.items.length).toBeGreaterThan(0);
    expect((await as(app, w.admin).get('/api/admin/outbox')).body.items.some((n: { channel: string }) => n.channel === 'EMAIL')).toBe(true);
  });
});

describe('notifications', () => {
  it('each user sees only their own in-app messages and can mark them read', async () => {
    await raise();
    const a = await as(app, w.contractorA).get('/api/notifications');
    expect(a.body.items).toHaveLength(1);
    expect(a.body.unread).toBe(1);
    expect((await as(app, w.contractorB).get('/api/notifications')).body.items).toHaveLength(0);
    await as(app, w.contractorA).post(`/api/notifications/${a.body.items[0].id}/read`);
    expect((await as(app, w.contractorA).get('/api/notifications')).body.unread).toBe(0);
    // Cannot mark someone else's
    expect((await as(app, w.contractorB).post(`/api/notifications/${a.body.items[0].id}/read`)).status).toBe(404);
  });
});

describe('exports', () => {
  it('contractor Excel export: own company only, never internal notes', async () => {
    const g = (await raise()).body;
    await as(app, w.pe1).post(`/api/grievances/${g.id}/internal-notes`).send({ body: 'TOP SECRET NOTE' });
    await as(app, w.contractorB).post('/api/grievances').send({ packageId: w.pkgB, category: 'OTHER', subject: 'Narmada issue', description: 'd' });
    const r = await as(app, w.contractorA).get('/api/exports/grievances.xlsx').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    const cells: string[] = [];
    wb.eachSheet((s) => s.eachRow((row) => row.eachCell((c) => cells.push(String(c.value)))));
    expect(cells.join('|')).toContain('RA bill 4 unpaid');
    expect(cells.join('|')).not.toContain('TOP SECRET NOTE');
    expect(cells.join('|')).not.toContain('Narmada issue');
  });

  it('acknowledgement letter PDF only after acknowledgement; contractor of another company → 404', async () => {
    const g = (await raise()).body;
    expect((await as(app, w.contractorA).get(`/api/grievances/${g.id}/acknowledgement.pdf`)).status).toBe(409);
    await as(app, w.pe1).post(`/api/grievances/${g.id}/actions/acknowledge`).send({});
    const r = await as(app, w.contractorA).get(`/api/grievances/${g.id}/acknowledgement.pdf`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect((await as(app, w.contractorB).get(`/api/grievances/${g.id}/acknowledgement.pdf`)).status).toBe(404);
  });

  it('dashboard is staff-only', async () => {
    expect((await as(app, w.contractorA).get('/api/dashboard')).status).toBe(403);
    expect((await as(app, w.pe1).get('/api/dashboard')).status).toBe(200);
  });
});
