import type { Queryable } from '../db/pool.js';

export interface Change { field: string; old: unknown; new: unknown }

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** One audit row per changed field (or one row with no field for plain actions). */
export async function writeAudit(
  db: Queryable,
  e: { actorId: number | null; entity: string; entityId: number; action: string; changes?: Change[]; at: Date },
): Promise<void> {
  const changes = e.changes?.length ? e.changes : [{ field: null, old: null, new: null }];
  for (const ch of changes) {
    await db.query(
      `INSERT INTO audit_log(actor_id, entity, entity_id, action, field, old_value, new_value, at_clock)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [e.actorId, e.entity, e.entityId, e.action, ch.field, str(ch.old), str(ch.new), e.at],
    );
  }
}
