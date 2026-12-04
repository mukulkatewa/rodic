import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestDb, type TestDb } from './helpers.js';
import { migrate } from '../src/db/migrate.js';

let db: TestDb;
beforeAll(async () => {
  db = await makeTestDb();
  await db.reset();
});
afterAll(async () => db.close());

describe('schema', () => {
  it('creates the core tables', async () => {
    const { rows } = await db.pool.query(`SELECT tablename FROM pg_tables WHERE schemaname='public'`);
    const names = rows.map((r) => r.tablename);
    for (const t of ['grievances', 'escalations', 'internal_notes', 'notifications', 'audit_log', 'settings', 'grievance_routing', 'assignments', 'officer_leave', 'holidays']) {
      expect(names).toContain(t);
    }
  });

  it('refuses a second escalation for the same grievance, cycle and level', async () => {
    const c = (await db.pool.query(`INSERT INTO companies(name,type) VALUES ('C','CONTRACTOR') RETURNING id`)).rows[0].id;
    const u = (await db.pool.query(`INSERT INTO users(name,email,password_hash,role,company_id) VALUES ('U','u@x','h','CONTRACTOR',$1) RETURNING id`, [c])).rows[0].id;
    const p = (await db.pool.query(`INSERT INTO packages(code,name,contractor_company_id) VALUES ('P','P',$1) RETURNING id`, [c])).rows[0].id;
    const g = (await db.pool.query(
      `INSERT INTO grievances(number,company_id,raised_by,package_id,category,subject,description,status,current_level,sla_mode,rules,submitted_at,sla_anchor_at,sla_anchor_rule,sla_length)
       VALUES ('G1',$1,$2,$3,'OTHER','s','d','SUBMITTED',1,'DAYS','{}',now(),now(),'START',7) RETURNING id`, [c, u, p])).rows[0].id;
    const ins = `INSERT INTO escalations(grievance_id,cycle,from_level,to_level,due_at_missed,effective_at,processed_at) VALUES ($1,1,1,2,now(),now(),now())`;
    await db.pool.query(ins, [g]);
    await expect(db.pool.query(ins, [g])).rejects.toMatchObject({ code: '23505' });
  });

  it('is idempotent when migrated twice', async () => {
    await migrate(db.pool);
    await migrate(db.pool);
  });
});
