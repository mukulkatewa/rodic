/**
 * Demo data. Runs once on an empty database (safe to call from both API copies).
 *
 * Instead of inserting finished rows, it REPLAYS a timeline of events (raise, acknowledge,
 * reply, resolve, …) in date order, running the escalation worker between them. So every
 * deadline, escalation, audit row and notification in the demo was produced by the real code.
 */
import bcrypt from 'bcryptjs';
import { withTx, type Pool } from './pool.js';
import { createGrievance, transition, type Action } from '../domain/grievances.js';
import { sweep } from '../domain/escalation.js';
import { CATEGORIES, type Category, type User } from '../domain/types.js';

export const DEMO_PASSWORD = 'Rodic@123';

const ist = (s: string) => new Date(s + '+05:30');

async function setClockRaw(pool: Pool, t: Date | null): Promise<void> {
  const ms = t ? t.getTime() - Date.now() : 0;
  await pool.query(
    `INSERT INTO settings(key, value) VALUES ('clock_offset_ms', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(Math.round(ms))],
  );
}

/**
 * Wipes every table and replays the sample timeline again, for a hosted demo that the panel has
 * already pushed into January. Keeps only the token-signing secret, so whoever pressed the button
 * stays signed in. Runs under the same advisory lock as the first-start seed, so two server copies
 * can never seed at the same time. Settings (variant switches, test clock) go back to defaults.
 */
export async function resetDemo(pool: Pool): Promise<void> {
  const lock = await pool.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(42)');
    const secret = (await lock.query(`SELECT value FROM settings WHERE key='jwt_secret'`)).rows[0]?.value;
    const tables = (await lock.query(
      `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'schema_migrations'`,
    )).rows.map((r) => `"${r.tablename}"`);
    await lock.query(`TRUNCATE ${tables.join(',')} RESTART IDENTITY CASCADE`);
    await lock.query(`ALTER SEQUENCE grievance_number_seq RESTART WITH 1`);
    if (secret !== undefined) await lock.query(`INSERT INTO settings(key, value) VALUES ('jwt_secret', $1::jsonb)`, [JSON.stringify(secret)]);
    await seedData(pool);
    await pool.query(
      `INSERT INTO audit_log(actor_id, entity, entity_id, action, at_clock) VALUES (NULL, 'settings', 0, 'DEMO_RESET', now())`,
    );
  } finally {
    await lock.query('SELECT pg_advisory_unlock(42)').catch(() => undefined);
    lock.release();
  }
}

type Step = { at: string; run: () => Promise<void> };

export async function seed(pool: Pool): Promise<void> {
  const lock = await pool.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(42)');
    const has = (await lock.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n;
    if (has > 0) return;
    await seedData(pool);
  } finally {
    await lock.query('SELECT pg_advisory_unlock(42)').catch(() => undefined);
    lock.release();
  }
}

async function seedData(pool: Pool): Promise<void> {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const company = async (name: string, type: string): Promise<number> =>
    (await pool.query(`INSERT INTO companies(name, type) VALUES ($1,$2) RETURNING id`, [name, type])).rows[0].id;
  const user = async (name: string, email: string, role: string, companyId: number, designation: string | null = null, level: number | null = null): Promise<User> =>
    (await pool.query(
      `INSERT INTO users(name, email, password_hash, role, company_id, designation, officer_level) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [name, email, hash, role, companyId, designation, level],
    )).rows[0];

  const client = await company('State Highways Authority (Demo Client)', 'CLIENT');
  const sahyadri = await company('Sahyadri Roadways Pvt Ltd', 'CONTRACTOR');
  const narmada = await company('Narmada Infra Projects Ltd', 'CONTRACTOR');

  const u = {
    admin: await user('Grievance Cell Admin', 'admin@demo.in', 'ADMIN', client, 'System Administrator'),
    sahyadri: await user('Rohan Deshmukh', 'contractor@sahyadri.in', 'CONTRACTOR', sahyadri, 'Project Manager'),
    narmada: await user('Priya Patel', 'contractor@narmada.in', 'CONTRACTOR', narmada, 'Contracts Manager'),
    pe1: await user('Amit Kulkarni', 'pe1@demo.in', 'OFFICER', client, 'Package Engineer, PKG-01', 1),
    pe2: await user('Sneha Joshi', 'pe2@demo.in', 'OFFICER', client, 'Package Engineer, PKG-02', 1),
    pe3: await user('Vikram Rao', 'pe3@demo.in', 'OFFICER', client, 'Package Engineer, PKG-03', 1),
    peAlt: await user('Neha Sharma', 'pe-alt@demo.in', 'OFFICER', client, 'Package Engineer (Reserve)', 1),
    pd1: await user('Rajesh Iyer', 'pd1@demo.in', 'OFFICER', client, 'Project Director, Pune Region', 2),
    pd2: await user('Meera Nair', 'pd2@demo.in', 'OFFICER', client, 'Project Director, Nashik Region', 2),
    pdAlt: await user('Suresh Menon', 'pd-alt@demo.in', 'OFFICER', client, 'Project Director (Reserve)', 2),
    ce: await user('S. K. Bhatia', 'ce@demo.in', 'OFFICER', client, 'Chief Engineer, Head Office', 3),
  };

  const pkg = async (code: string, name: string, c: number, from: string, to: string): Promise<number> =>
    (await pool.query(
      `INSERT INTO packages(code, name, contractor_company_id, chainage_from, chainage_to) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [code, name, c, from, to],
    )).rows[0].id;
  const p1 = await pkg('PKG-01', 'Pune–Satara four-laning, Section I', sahyadri, '0+000', '24+500');
  const p2 = await pkg('PKG-02', 'Pune–Satara four-laning, Section II', sahyadri, '24+500', '51+200');
  const p3 = await pkg('PKG-03', 'Nashik western bypass', narmada, '0+000', '18+750');

  for (const [p, l1, l2] of [[p1, u.pe1, u.pd1], [p2, u.pe2, u.pd1], [p3, u.pe3, u.pd2]] as const) {
    for (const cat of CATEGORIES) {
      await pool.query(
        `INSERT INTO routing_rules(package_id, category, level, officer_id) VALUES ($1,$2,1,$3),($1,$2,2,$4),($1,$2,3,$5)`,
        [p, cat, l1.id, l2.id, u.ce.id],
      );
    }
  }

  await pool.query(
    `INSERT INTO holidays(date, name) VALUES
      ('2026-01-26','Republic Day'), ('2026-08-15','Independence Day'), ('2026-10-02','Gandhi Jayanti'),
      ('2026-12-14','Demo holiday (panel scenario)'), ('2026-12-25','Christmas'),
      ('2027-01-26','Republic Day'), ('2027-08-15','Independence Day'), ('2027-10-02','Gandhi Jayanti'), ('2027-12-25','Christmas')`,
  );

  // Variant D demo: Sneha (PKG-02) is on leave for the rest of December; Neha covers.
  await pool.query(
    `INSERT INTO officer_leave(officer_id, from_date, to_date, alternate_officer_id, reason) VALUES ($1,'2026-12-07','2026-12-31',$2,'Annual leave')`,
    [u.pe2.id, u.peAlt.id],
  );

  // ------------------------------------------------------------------ timeline
  const steps: Step[] = [];
  const ids: Record<string, number> = {};
  const raise = (key: string, at: string, who: User, packageId: number, category: Category, subject: string, description: string, extra: { amount?: number; reference?: string } = {}) =>
    steps.push({ at, run: async () => { ids[key] = (await withTx(pool, (c) => createGrievance(c, { packageId, category, subject, description, ...extra }, who))).id; } });
  const act = (key: string, at: string, who: User, action: Action, message?: string, extra: Record<string, unknown> = {}) =>
    steps.push({
      at,
      run: async () => {
        try {
          await transition(pool, ids[key], action, who, { message, ...extra });
        } catch (e) {
          throw new Error(`Seed step ${key} ${action} at ${at} failed: ${(e as Error).message}`);
        }
      },
    });
  const note = (key: string, at: string, who: User, body: string, file?: { name: string; text: string }) =>
    steps.push({
      at,
      run: async () => {
        await withTx(pool, async (c) => {
          const n = (await c.query(`INSERT INTO internal_notes(grievance_id, author_id, body, created_at) VALUES ($1,$2,$3,$4) RETURNING id`, [ids[key], who.id, body, ist(at)])).rows[0];
          if (file) {
            await c.query(
              `INSERT INTO attachments(grievance_id, internal_note_id, visibility, filename, mime, size, content, uploaded_by, created_at) VALUES ($1,$2,'INTERNAL',$3,'application/pdf',$4,$5,$6,$7)`,
              [ids[key], n.id, file.name, Buffer.byteLength(file.text), Buffer.from(file.text), who.id, ist(at)],
            );
          }
        });
      },
    });

  // 1. Payment delay → resolved quickly → accepted with a rating.
  raise('g1', '2026-09-08T10:30:00', u.sahyadri, p1, 'PAYMENT_DELAY', 'RA Bill No. 7 unpaid for 64 days', 'RA Bill No. 7 for ₹18.5 lakh was certified by the Authority Engineer on 5 July but has not been paid.', { amount: 1850000, reference: 'RA-07' });
  act('g1', '2026-09-09T11:00:00', u.pe1, 'ACKNOWLEDGE', 'Received. Checking with the accounts wing.');
  act('g1', '2026-09-09T11:05:00', u.pe1, 'START_REVIEW');
  act('g1', '2026-09-15T16:00:00', u.pe1, 'RESOLVE', 'Payment of ₹18.5 lakh released by RTGS on 15 Sep (UTR SBIN0920915).');
  act('g1', '2026-09-16T10:00:00', u.sahyadri, 'ACCEPT', 'Received, thank you.', { rating: 4, ratingComment: 'Resolved within a week.' });

  // 2. RFI delay with a request for information, then resolved; contractor never replies → auto-closes.
  raise('g2', '2026-10-05T11:00:00', u.sahyadri, p1, 'RFI_DELAY', 'RFI-1123 (GSB, Ch 12+300 to 12+800) not inspected for 9 days', 'The GSB layer is ready since 26 Sep. WMM cannot start until the RFI is inspected.', { reference: 'RFI-1123' });
  act('g2', '2026-10-06T10:00:00', u.pe1, 'ACKNOWLEDGE');
  act('g2', '2026-10-07T12:00:00', u.pe1, 'REQUEST_INFO', 'Please upload the level sheets and the field density test results.');
  act('g2', '2026-10-09T15:00:00', u.sahyadri, 'CONTRACTOR_REPLY', 'Level sheets and FDD results uploaded to the RFI portal.');
  act('g2', '2026-10-12T17:00:00', u.pe1, 'RESOLVE', 'Inspection done on 12 Oct; GSB approved. You may start WMM.');

  // 3. Land not handed over, nobody acts → escalates L1 → L2 → L3 → Breached.
  raise('g3', '2026-10-20T12:00:00', u.sahyadri, p1, 'LAND_HINDRANCE', 'Land at Ch 18+200 to 18+650 not handed over', 'About 450 m of right-of-way is still occupied. Work front is idle and machinery is standing.', { reference: 'LA/PKG01/14' });

  // 4. Extension of time: disputed twice → second dispute goes straight to the Chief Engineer (variant C).
  raise('g4', '2026-11-02T10:00:00', u.sahyadri, p1, 'EXTENSION_OF_TIME', 'EOT-2 for monsoon hindrance (42 days)', 'Extension of 42 days requested for continuous rainfall between June and August as per the IMD record.', { reference: 'EOT-02' });
  act('g4', '2026-11-03T10:00:00', u.pe1, 'ACKNOWLEDGE');
  act('g4', '2026-11-03T10:05:00', u.pe1, 'START_REVIEW');
  act('g4', '2026-11-10T16:00:00', u.pe1, 'RESOLVE', 'EOT of 30 days is recommended based on the rainfall data.');
  act('g4', '2026-11-12T11:00:00', u.sahyadri, 'DISPUTE', 'We asked for 42 days; the IMD record supports 42 rainy days.');
  act('g4', '2026-11-13T10:00:00', u.pe1, 'START_REVIEW');
  act('g4', '2026-11-18T16:00:00', u.pe1, 'RESOLVE', 'Reviewed again; 30 days stands.');
  act('g4', '2026-11-19T10:00:00', u.sahyadri, 'DISPUTE', 'Disputing again. Please escalate.');
  act('g4', '2026-11-20T15:00:00', u.ce, 'START_REVIEW');
  act('g4', '2026-11-23T12:00:00', u.ce, 'RESOLVE', 'After hearing both sides, EOT of 42 days is granted.');
  act('g4', '2026-11-24T10:00:00', u.sahyadri, 'ACCEPT', 'Accepted.', { rating: 5, ratingComment: 'Fair hearing by the CE.' });

  // 5. Narmada: mobilisation advance, resolved, waiting for the contractor to accept or dispute.
  raise('g5', '2026-11-24T14:00:00', u.narmada, p3, 'PAYMENT_DELAY', 'Mobilisation advance 2nd instalment not released', 'Bank guarantee for the 2nd instalment was submitted on 2 Nov.', { amount: 1500000, reference: 'MA-2' });
  act('g5', '2026-11-25T10:00:00', u.pe3, 'ACKNOWLEDGE');
  act('g5', '2026-11-25T10:05:00', u.pe3, 'START_REVIEW');
  note('g5', '2026-11-26T15:00:00', u.pe3, 'Bank guarantee verification from the issuing bank is still pending. Release only after confirmation.');
  act('g5', '2026-11-30T16:00:00', u.pe3, 'RESOLVE', 'BG verified; the 2nd instalment of ₹15 lakh is released.');

  // 6. Big claim (variant A): starts directly with the Project Director.
  raise('g6', '2026-12-01T11:00:00', u.sahyadri, p1, 'PAYMENT_DELAY', 'Price variation bill PV-03 withheld', 'PV-03 for ₹42.5 lakh is withheld without any written reason.', { amount: 4250000, reference: 'PV-03' });
  act('g6', '2026-12-02T10:00:00', u.pd1, 'ACKNOWLEDGE', 'Received. Asked the finance team for the reason.');

  // 7. Drawing approval: under review with an internal note and an internal attachment.
  raise('g7', '2026-11-30T12:00:00', u.sahyadri, p2, 'DRAWING_APPROVAL_DELAY', 'GAD of minor bridge MNB-3 pending since August', 'The general arrangement drawing for MNB-3 at Ch 33+120 was submitted on 18 Aug; no comments yet.', { reference: 'DWG/MNB-3/GAD/R2' });
  act('g7', '2026-12-01T10:00:00', u.pe2, 'ACKNOWLEDGE');
  act('g7', '2026-12-01T10:05:00', u.pe2, 'START_REVIEW');
  note('g7', '2026-12-02T16:30:00', u.pe2, 'The design consultant has not returned comments. Chase the DC before replying; do not commit a date to the contractor.', { name: 'DC-reminder-memo.pdf', text: '%PDF-1.4\n% internal memo to design consultant\n' });

  // 8. Utility shifting: waiting for the contractor (clock paused).
  raise('g8', '2026-12-02T10:00:00', u.sahyadri, p2, 'UTILITY_SHIFTING', 'HT line shifting at Ch 31+400 pending with MSEDCL', 'The 33 kV line crossing at Ch 31+400 blocks the embankment work.');
  act('g8', '2026-12-03T10:00:00', u.pe2, 'ACKNOWLEDGE');
  act('g8', '2026-12-03T10:30:00', u.pe2, 'REQUEST_INFO', 'Please upload the joint inspection report signed with MSEDCL.');

  // 9. Narmada fresh RFI grievance (just submitted).
  raise('g9', '2026-12-03T15:00:00', u.narmada, p3, 'RFI_DELAY', 'RFI-2207 WMM layer Ch 4+100 to 4+600 not inspected', 'RFI raised on 27 Nov. DBM plant is idle.', { reference: 'RFI-2207' });

  // 10–14: closed history for the dashboard (resolution times, ratings).
  raise('g10', '2026-10-01T10:00:00', u.narmada, p3, 'OTHER', 'Quarry permission letter from the Authority', 'Need the Authority’s forwarding letter for the quarry lease renewal.');
  act('g10', '2026-10-01T15:00:00', u.pe3, 'ACKNOWLEDGE');
  act('g10', '2026-10-08T12:00:00', u.pe3, 'RESOLVE', 'Forwarding letter issued on 8 Oct.');
  act('g10', '2026-10-09T10:00:00', u.narmada, 'ACCEPT', undefined, { rating: 3 });

  raise('g11', '2026-09-21T11:00:00', u.sahyadri, p2, 'RFI_DELAY', 'RFI-0981 embankment Ch 27+000 to 27+500', 'Embankment top layer ready since 15 Sep.', { reference: 'RFI-0981' });
  act('g11', '2026-09-22T10:00:00', u.pe2, 'ACKNOWLEDGE');
  act('g11', '2026-09-24T17:00:00', u.pe2, 'RESOLVE', 'Inspected and approved on 24 Sep.');
  act('g11', '2026-09-25T09:30:00', u.sahyadri, 'ACCEPT', undefined, { rating: 5 });

  raise('g12', '2026-10-13T10:00:00', u.sahyadri, p2, 'PAYMENT_DELAY', 'Escalation bill for bitumen not paid', 'Bitumen price escalation for Q2 not paid.', { amount: 640000 });
  // Not acknowledged in time → escalates to the Project Director, who resolves it.
  act('g12', '2026-10-19T11:00:00', u.pd1, 'ACKNOWLEDGE', 'Taking this up at Project Director level.');
  act('g12', '2026-10-20T16:00:00', u.pd1, 'RESOLVE', 'Bitumen escalation of ₹6.4 lakh approved and released.');
  act('g12', '2026-10-21T10:00:00', u.sahyadri, 'ACCEPT', undefined, { rating: 3, ratingComment: 'Needed escalation.' });

  raise('g13', '2026-11-09T12:00:00', u.narmada, p3, 'LAND_HINDRANCE', 'Encroachment at Ch 7+300 (temple compound wall)', 'A compound wall falls within the RoW; needs a decision from the district administration.');
  act('g13', '2026-11-10T10:00:00', u.pe3, 'ACKNOWLEDGE');
  act('g13', '2026-11-10T10:10:00', u.pe3, 'START_REVIEW');
  act('g13', '2026-11-17T16:00:00', u.pe3, 'RESOLVE', 'Collector has agreed to relocate the wall; the work front will be available from 1 Dec.');
  act('g13', '2026-11-18T11:00:00', u.narmada, 'ACCEPT', undefined, { rating: 4 });

  raise('g14', '2026-09-28T16:00:00', u.sahyadri, p1, 'DRAWING_APPROVAL_DELAY', 'Cross-drainage culvert drawings at Ch 6+450', 'Box culvert drawings pending for 5 weeks.');
  act('g14', '2026-09-29T10:00:00', u.pe1, 'ACKNOWLEDGE');
  act('g14', '2026-10-06T15:00:00', u.pe1, 'RESOLVE', 'Drawings approved with minor comments.');
  act('g14', '2026-10-07T12:00:00', u.sahyadri, 'ACCEPT', undefined, { rating: 4 });

  // Replay in time order; let the worker catch up before each event, exactly as in production.
  steps.sort((a, b) => ist(a.at).getTime() - ist(b.at).getTime());
  try {
    for (const s of steps) {
      await setClockRaw(pool, ist(s.at));
      await sweep(pool, { instanceId: 'seed' });
      await s.run();
    }
  } finally {
    await setClockRaw(pool, null); // back to real time
  }
}
