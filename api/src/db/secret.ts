import { randomBytes } from 'node:crypto';
import type { Pool } from './pool.js';

/** Secrets that were ever published in this repository: never accepted. */
const PUBLISHED = new Set(['local-demo-secret-change-me', 'dev-only-secret-change-me', 'change-me']);

/**
 * Makes sure process.env.JWT_SECRET holds a secret nobody can read from the repo.
 * If none is configured, one random secret is created in the database on first start,
 * so every API copy signs and verifies with the same one.
 */
export async function ensureJwtSecret(pool: Pool): Promise<string> {
  const configured = process.env.JWT_SECRET;
  if (configured && !PUBLISHED.has(configured)) return configured;
  await pool.query(`INSERT INTO settings(key, value) VALUES ('jwt_secret', to_jsonb($1::text)) ON CONFLICT (key) DO NOTHING`, [randomBytes(48).toString('base64url')]);
  const secret: string = (await pool.query(`SELECT value #>> '{}' AS s FROM settings WHERE key='jwt_secret'`)).rows[0].s;
  process.env.JWT_SECRET = secret;
  return secret;
}
