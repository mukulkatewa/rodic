import type { Queryable } from '../db/pool.js';
import type { Rules } from './types.js';
import { writeAudit } from './audit.js';

export const DEFAULT_RULES: Rules = {
  variantA: true,
  variantAThreshold: 2500000,
  variantB: false,
  variantC: true,
  variantD: true,
};

const KEYS = Object.keys(DEFAULT_RULES) as (keyof Rules)[];

export async function getSettings(db: Queryable): Promise<Rules> {
  const r = await db.query(`SELECT key, value FROM settings WHERE key = ANY($1)`, [KEYS]);
  const out: Rules = { ...DEFAULT_RULES };
  for (const row of r.rows) (out as unknown as Record<string, unknown>)[row.key] = row.value;
  return out;
}

export async function updateSettings(db: Queryable, patch: Partial<Rules>, actorId: number | null, at: Date = new Date()): Promise<Rules> {
  const before = await getSettings(db);
  for (const k of KEYS) {
    if (patch[k] === undefined || patch[k] === before[k]) continue;
    await db.query(
      `INSERT INTO settings(key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k, JSON.stringify(patch[k])],
    );
    await writeAudit(db, { actorId, entity: 'settings', entityId: 0, action: 'SETTINGS_UPDATED', changes: [{ field: k, old: before[k], new: patch[k] }], at });
  }
  return getSettings(db);
}
