import pg from 'pg';
import { createPool, type Pool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5544/postgres';

function urlFor(db: string): string {
  const u = new URL(ADMIN_URL);
  u.pathname = '/' + db;
  return u.toString();
}

export const TEST_DB_URL = urlFor('grievance_test');

let prepared = false;

export interface TestDb {
  pool: Pool;
  url: string;
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Creates (once per run) a fresh migrated test database, returns a pool on it. */
export async function makeTestDb(): Promise<TestDb> {
  if (!prepared) {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS grievance_test WITH (FORCE)`);
    await admin.query(`CREATE DATABASE grievance_test`);
    await admin.end();
    const p = createPool(TEST_DB_URL);
    await migrate(p);
    await p.end();
    prepared = true;
  }
  const pool = createPool(TEST_DB_URL);
  return {
    pool,
    url: TEST_DB_URL,
    async reset() {
      const { rows } = await pool.query(
        `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'schema_migrations'`,
      );
      if (rows.length) {
        await pool.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(',')} RESTART IDENTITY CASCADE`);
      }
      await pool.query(`ALTER SEQUENCE grievance_number_seq RESTART WITH 1`);
    },
    async close() {
      await pool.end();
    },
  };
}
