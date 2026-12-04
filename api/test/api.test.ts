import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { as } from './api-helpers.js';
import { buildApp } from '../src/http/app.js';

let db: TestDb; let w: World; let app: Express;
beforeAll(async () => { db = await makeTestDb(); app = buildApp(db.pool); });
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); await at(db.pool, '2026-12-11T17:00:00'); });
afterAll(async () => db.close());

const raise = (subject = 'RA bill 4 unpaid for 60 days') =>
  as(app, w.contractorA).post('/api/grievances').send({ packageId: w.pkgA, category: 'PAYMENT_DELAY', subject, description: 'd' });

describe('grievance API', () => {
  it('raise → detail shows original and current deadline and a day-by-day breakdown', async () => {
    const r = await raise();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ number: 'GRV-2026-0001', status: 'SUBMITTED', currentLevel: 1 });
    expect(r.body.ackDueAt).toBe('2026-12-16T18:29:59.999Z');
    expect(r.body.originalDueAt).toBe('2026-12-22T18:29:59.999Z');
    expect(r.body.currentDueAt).toBe('2026-12-22T18:29:59.999Z');
    expect(r.body.deadline.dayZero).toBe('2026-12-11');
    expect(r.body.deadline.steps.slice(0, 3).map((s: { reason: string }) => s.reason)).toEqual(['SECOND_SATURDAY', 'SUNDAY', 'HOLIDAY']);
    expect(r.body.assignedOfficer).toMatchObject({ name: 'PE One', designation: 'Package Engineer' });
    expect(r.body.deadline.left).toEqual({ current: 7, ack: 2, unit: 'days' });
  });

  it('actions through the API: acknowledge, request info, reply', async () => {
    const id = (await raise()).body.id;
    await at(db.pool, '2026-12-15T10:00:00');
    expect((await as(app, w.pe1).post(`/api/grievances/${id}/actions/acknowledge`).send({})).status).toBe(200);
    await at(db.pool, '2026-12-16T10:00:00');
    expect((await as(app, w.pe1).post(`/api/grievances/${id}/actions/request-info`).send({ message: 'Send MB' })).status).toBe(200);
    await at(db.pool, '2026-12-18T11:00:00');
    const r = await as(app, w.contractorA).post(`/api/grievances/${id}/actions/reply`).field('message', 'Attached').attach('files', Buffer.from('x'), { filename: 'mb.pdf', contentType: 'application/pdf' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'UNDER_REVIEW', pausedUnits: 2, currentDueAt: '2026-12-24T18:29:59.999Z', originalDueAt: '2026-12-22T18:29:59.999Z' });
    expect(r.body.messages.at(-1).attachments[0].filename).toBe('mb.pdf');
  });

  it('wrong state → 409, unknown action → 400', async () => {
    const id = (await raise()).body.id;
    expect((await as(app, w.contractorA).post(`/api/grievances/${id}/actions/accept`).send({})).status).toBe(409);
    expect((await as(app, w.pe1).post(`/api/grievances/${id}/actions/teleport`).send({})).status).toBe(400);
  });

  it('duplicate check finds the earlier one; linking is stored', async () => {
    const first = (await raise()).body;
    const d = await as(app, w.contractorA).post('/api/grievances/duplicate-check').send({ packageId: w.pkgA, category: 'PAYMENT_DELAY', subject: 'RA bill 4 unpaid 60 days' });
    expect(d.status).toBe(200);
    expect(d.body.matches[0]).toMatchObject({ id: first.id, number: first.number });
    const linked = await as(app, w.contractorA).post('/api/grievances').send({ packageId: w.pkgA, category: 'PAYMENT_DELAY', subject: 'RA bill 4 still unpaid', description: 'd', linkedGrievanceId: first.id });
    expect(linked.body.linkedGrievance).toMatchObject({ id: first.id, number: first.number });
  });

  it('list filters by status and is scoped per role', async () => {
    await raise();
    expect((await as(app, w.contractorA).get('/api/grievances?status=SUBMITTED')).body.items).toHaveLength(1);
    expect((await as(app, w.contractorA).get('/api/grievances?status=CLOSED')).body.items).toHaveLength(0);
    expect((await as(app, w.pe1).get('/api/grievances')).body.items).toHaveLength(1);
    expect((await as(app, w.pe2).get('/api/grievances')).body.items).toHaveLength(0);
    expect((await as(app, w.admin).get('/api/grievances')).body.items).toHaveLength(1);
  });

  it('packages: contractor sees only their own', async () => {
    const r = await as(app, w.contractorA).get('/api/packages');
    expect(r.body.map((p: { code: string }) => p.code).sort()).toEqual(['PKG-01', 'PKG-02']);
  });
});
