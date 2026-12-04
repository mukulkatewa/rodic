import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeTestDb, type TestDb } from './helpers.js';
import { at, makeWorld, type World } from './fixtures.js';
import { withTx } from '../src/db/pool.js';
import { createGrievance } from '../src/domain/grievances.js';

let db: TestDb; let w: World;
beforeAll(async () => { db = await makeTestDb(); });
beforeEach(async () => { await db.reset(); w = await makeWorld(db.pool); await at(db.pool, '2026-12-11T17:00:00'); });
afterAll(async () => db.close());

const input = (pkg: number) => ({ packageId: pkg, category: 'PAYMENT_DELAY' as const, subject: 'RA bill 4 unpaid', description: 'Unpaid for 60 days' });

describe('routing snapshot', () => {
  it('a routing change applies only to new grievances', async () => {
    const g1 = await withTx(db.pool, (c) => createGrievance(c, input(w.pkgA), w.contractorA));
    await db.pool.query(`UPDATE routing_rules SET officer_id=$1 WHERE package_id=$2 AND category='PAYMENT_DELAY' AND level=1`, [w.pe2.id, w.pkgA]);
    const g2 = await withTx(db.pool, (c) => createGrievance(c, input(w.pkgA), w.contractorA));
    const r = async (id: number) => (await db.pool.query(`SELECT officer_id FROM grievance_routing WHERE grievance_id=$1 AND level=1`, [id])).rows[0].officer_id;
    expect(await r(g1.id)).toBe(w.pe1.id);
    expect(g1.assigned_officer_id).toBe(w.pe1.id);
    expect(await r(g2.id)).toBe(w.pe2.id);
    expect(g2.assigned_officer_id).toBe(w.pe2.id);
  });

  it('fails clearly when the routing table has a gap', async () => {
    await db.pool.query(`DELETE FROM routing_rules WHERE package_id=$1 AND category='OTHER' AND level=2`, [w.pkgA]);
    await expect(withTx(db.pool, (c) => createGrievance(c, { ...input(w.pkgA), category: 'OTHER' }, w.contractorA)))
      .rejects.toMatchObject({ code: 'ROUTING_MISSING' });
  });
});

describe('variant D: officer on leave → alternate', () => {
  it('assigns the alternate and records both names', async () => {
    await db.pool.query(`INSERT INTO officer_leave(officer_id,from_date,to_date,alternate_officer_id) VALUES ($1,'2026-12-11','2026-12-12',$2)`, [w.pe1.id, w.peAlt.id]);
    const g = await withTx(db.pool, (c) => createGrievance(c, input(w.pkgA), w.contractorA));
    expect(g.assigned_officer_id).toBe(w.peAlt.id);
    const a = (await db.pool.query(`SELECT * FROM assignments WHERE grievance_id=$1`, [g.id])).rows[0];
    expect(a).toMatchObject({ intended_officer_id: w.pe1.id, actual_officer_id: w.peAlt.id, reason: 'CREATED', level: 1 });
  });

  it('keeps the intended officer when the alternate is also on leave', async () => {
    await db.pool.query(`INSERT INTO officer_leave(officer_id,from_date,to_date,alternate_officer_id) VALUES ($1,'2026-12-11','2026-12-12',$2),($2,'2026-12-01','2026-12-31',$1)`, [w.pe1.id, w.peAlt.id]);
    const g = await withTx(db.pool, (c) => createGrievance(c, input(w.pkgA), w.contractorA));
    expect(g.assigned_officer_id).toBe(w.pe1.id);
  });

  it('ignores leave when variant D is off', async () => {
    await db.pool.query(`INSERT INTO settings(key,value) VALUES ('variantD','false')`);
    await db.pool.query(`INSERT INTO officer_leave(officer_id,from_date,to_date,alternate_officer_id) VALUES ($1,'2026-12-11','2026-12-12',$2)`, [w.pe1.id, w.peAlt.id]);
    const g = await withTx(db.pool, (c) => createGrievance(c, input(w.pkgA), w.contractorA));
    expect(g.assigned_officer_id).toBe(w.pe1.id);
  });
});
