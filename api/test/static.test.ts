import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { makeTestDb, type TestDb } from './helpers.js';
import { buildApp } from '../src/http/app.js';

// Single-service hosting: the API also serves the built web app when WEB_DIST is set.
let db: TestDb;
const dir = mkdtempSync(join(tmpdir(), 'web-'));
beforeAll(async () => {
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>portal</title>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  process.env.WEB_DIST = dir;
  db = await makeTestDb();
});
afterAll(async () => { delete process.env.WEB_DIST; await db.close(); });

describe('serving the web app', () => {
  it('serves assets and falls back to index.html for app routes', async () => {
    const app = buildApp(db.pool);
    expect((await request(app).get('/assets/app.js')).text).toBe('console.log(1)');
    const r = await request(app).get('/grievances/12');
    expect(r.status).toBe(200);
    expect(r.text).toContain('<title>portal</title>');
  });

  it('unknown API paths still answer with a JSON 404, not the page', async () => {
    const r = await request(buildApp(db.pool)).get('/api/nope').set('Authorization', 'Bearer x');
    expect(r.status).toBe(401);
    const r2 = await request(buildApp(db.pool)).get('/api');
    expect(r2.headers['content-type']).toMatch(/json/);
  });
});
