/**
 * Every important change goes through recordChange(): it writes the audit trail and the
 * notification outbox (EMAIL + IN_APP) inside the SAME transaction as the change itself.
 * Either everything is saved, or nothing is.
 */
import type { PoolClient } from '../db/pool.js';
import { writeAudit, type Change } from './audit.js';

export interface Notify {
  userIds: (number | null | undefined)[];
  grievanceId: number | null;
  subject: string;
  body: string;
}

export async function recordChange(
  c: PoolClient,
  e: { actorId: number | null; entity: string; entityId: number; action: string; changes?: Change[]; at: Date; notify?: Notify },
): Promise<void> {
  await writeAudit(c, e);
  if (e.notify) await notify(c, e.notify, e.at);
}

export async function notify(c: PoolClient, n: Notify, at: Date): Promise<void> {
  const ids = [...new Set(n.userIds.filter((x): x is number => typeof x === 'number'))];
  for (const uid of ids) {
    for (const channel of ['EMAIL', 'IN_APP']) {
      await c.query(
        `INSERT INTO notifications(user_id, channel, grievance_id, subject, body, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
        [uid, channel, n.grievanceId, n.subject, n.body, at],
      );
    }
  }
}
