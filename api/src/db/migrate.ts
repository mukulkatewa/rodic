import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from './pool.js';

const here = dirname(fileURLToPath(import.meta.url));

function migrationsDir(): string {
  // Works from src (tsx/vitest) and from dist (compiled; SQL copied next to it).
  return join(here, 'migrations');
}

export async function migrate(pool: Pool): Promise<void> {
  const c = await pool.connect();
  try {
    // One migrator at a time across all server copies.
    await c.query('SELECT pg_advisory_lock(4201)');
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = readdirSync(migrationsDir()).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = readFileSync(join(migrationsDir(), f), 'utf8');
      await c.query('BEGIN');
      try {
        await c.query(sql);
        await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
        await c.query('COMMIT');
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      }
    }
  } finally {
    await c.query('SELECT pg_advisory_unlock(4201)').catch(() => undefined);
    c.release();
  }
}
