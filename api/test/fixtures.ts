import type { Pool } from '../src/db/pool.js';
import { CATEGORIES, type User } from '../src/domain/types.js';
import { clock } from '../src/sla/clock.js';

export const ist = (s: string) => new Date(s + '+05:30');

export interface World {
  companyA: number; companyB: number; client: number;
  pkgA: number; pkgA2: number; pkgB: number;
  contractorA: User; contractorB: User;
  pe1: User; pe2: User; peAlt: User; pd1: User; pdAlt: User; ce: User; admin: User;
}

async function user(pool: Pool, name: string, email: string, role: string, companyId: number | null, level: number | null = null): Promise<User> {
  const r = await pool.query(
    `INSERT INTO users(name,email,password_hash,role,company_id,designation,officer_level)
     VALUES ($1,$2,'$2a$10$abcdefghijklmnopqrstuuJ7dV6CFIr2aj6mW2YxS4Sg6M0z8gH3i',$3,$4,$5,$6) RETURNING *`,
    [name, email, role, companyId, level ? ['Package Engineer', 'Project Director', 'Chief Engineer'][level - 1] : null, level],
  );
  return r.rows[0];
}

/** Two contractor companies, packages, a full routing table, holidays 14 Dec and 25 Dec 2026. */
export async function makeWorld(pool: Pool): Promise<World> {
  const co = async (n: string, t: string) => (await pool.query(`INSERT INTO companies(name,type) VALUES ($1,$2) RETURNING id`, [n, t])).rows[0].id;
  const companyA = await co('Sahyadri Roadways', 'CONTRACTOR');
  const companyB = await co('Narmada Infra', 'CONTRACTOR');
  const client = await co('Client', 'CLIENT');
  const pkg = async (code: string, c: number) => (await pool.query(`INSERT INTO packages(code,name,contractor_company_id) VALUES ($1,$1,$2) RETURNING id`, [code, c])).rows[0].id;
  const pkgA = await pkg('PKG-01', companyA);
  const pkgA2 = await pkg('PKG-02', companyA);
  const pkgB = await pkg('PKG-03', companyB);
  const w: World = {
    companyA, companyB, client, pkgA, pkgA2, pkgB,
    contractorA: await user(pool, 'Asha Contractor', 'a@sahyadri', 'CONTRACTOR', companyA),
    contractorB: await user(pool, 'Bala Contractor', 'b@narmada', 'CONTRACTOR', companyB),
    pe1: await user(pool, 'PE One', 'pe1@x', 'OFFICER', client, 1),
    pe2: await user(pool, 'PE Two', 'pe2@x', 'OFFICER', client, 1),
    peAlt: await user(pool, 'PE Alternate', 'pealt@x', 'OFFICER', client, 1),
    pd1: await user(pool, 'PD One', 'pd1@x', 'OFFICER', client, 2),
    pdAlt: await user(pool, 'PD Alternate', 'pdalt@x', 'OFFICER', client, 2),
    ce: await user(pool, 'CE', 'ce@x', 'OFFICER', client, 3),
    admin: await user(pool, 'Admin', 'admin@x', 'ADMIN', client),
  };
  for (const [p, l1] of [[pkgA, w.pe1], [pkgA2, w.pe2], [pkgB, w.pe2]] as const) {
    for (const cat of CATEGORIES) {
      await pool.query(`INSERT INTO routing_rules(package_id,category,level,officer_id) VALUES ($1,$2,1,$3),($1,$2,2,$4),($1,$2,3,$5)`, [p, cat, l1.id, w.pd1.id, w.ce.id]);
    }
  }
  await pool.query(`INSERT INTO holidays(date,name) VALUES ('2026-12-14','Demo holiday'),('2026-12-25','Christmas')`);
  return w;
}

export async function at(pool: Pool, s: string): Promise<void> {
  await clock.set(pool, ist(s));
}
