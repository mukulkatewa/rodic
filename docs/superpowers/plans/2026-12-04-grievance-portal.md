# Contractor Grievance Redressal Portal: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A web portal where contractors raise grievances, officers resolve them within working-day SLAs, and overdue grievances escalate automatically L1 → L2 → L3 → Breached, exactly once, surviving restarts and running on two servers.

**Architecture:** Two stateless Express (TypeScript) API containers share one PostgreSQL database. Each one runs an escalation worker that claims overdue rows with `FOR UPDATE SKIP LOCKED` and is guarded by a unique constraint. All deadline maths lives in one pure calendar module, and the "now" comes from a DB-stored test-clock offset. React + Vite + Tailwind SPA, served by nginx, which round-robins `/api` across both APIs.

**Tech Stack:** Node 22, TypeScript, Express 4, `pg`, Luxon, zod, jsonwebtoken, bcryptjs, multer, pdfkit, exceljs, Vitest + Supertest; React 18, Vite, Tailwind 3, TanStack Query, React Router 6, Recharts, lucide-react; PostgreSQL 16 + pg_trgm; Docker Compose.

**Spec:** `project.md` (repo root). Read it first; section numbers below (§) refer to it.

## Global Constraints

- One command: `docker compose up --build` starts `db`, `api1`, `api2`, `web` with migrations + seed applied; UI at `http://localhost:8080`.
- Time zone for every business rule: `Asia/Kolkata`. Never call `new Date()` / `Date.now()` in domain code — use `clock.now()`.
- Working day = not Sunday, not 2nd/4th Saturday, not in `holidays`. Cut-off 18:00 IST. Deadline = 23:59:59.999 IST of the N-th working day after day 0.
- SLA lengths (working days): L1 acknowledge 2, L1 resolve 7, L2 5, L3 5, variant-C second dispute at L3 3, auto-close 10, reopen window 10, duplicate window 30 (calendar days). Variant A threshold ₹25,00,000 (strictly greater). Variant B office hours 09:30–18:00, 1 day = 510 working minutes.
- Categories (enum, exact): `PAYMENT_DELAY`, `RFI_DELAY`, `DRAWING_APPROVAL_DELAY`, `LAND_HINDRANCE`, `UTILITY_SHIFTING`, `EXTENSION_OF_TIME`, `OTHER` — labels: Payment delay, RFI or inspection delay, Drawing approval delay, Land or site hindrance, Utility shifting, Extension of time, Other.
- Statuses: `SUBMITTED`, `ACKNOWLEDGED`, `UNDER_REVIEW`, `AWAITING_CONTRACTOR`, `RESOLVED`, `REOPENED`, `CLOSED`; plus boolean `breached`.
- Contractors see only rows where `grievances.company_id = user.company_id`, enforced in SQL. Other company → 404. Internal-notes routes → 403 for contractors.
- Every status/level/deadline change: same transaction writes `audit_log` + `notifications` (EMAIL and IN_APP).
- After each task, append any new decision to `project.md` §11 Decision log (one row, plain words).
- Commit after every task; message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Clock moved backward** (admin resets test clock after escalations) — expect no un-escalation, no crash, no new escalations until due again. Test in Task 6.
2. **Pause/reply across a holiday or weekend and same-day reply** — expect paused count = working dates in `[pauseDate, replyDate)`, 0 for same date. Test in Task 2.
3. **Holiday added/removed while grievances are open** — expect deadlines recomputed and audited; a holiday added for a date already escalated does not undo the escalation. Test in Task 7.
4. **Contractor guessing IDs / attachment IDs** — internal attachment download by contractor → 404; another company's public attachment → 404. Test in Task 8.
5. **Malformed input** (amount negative/non-numeric, subject > 200 chars, unknown category, file > 10 MB or disallowed MIME) — expect 400 with field errors, nothing written. Test in Task 8.

---

## File Structure

```
docker-compose.yml            db, api1, api2, web (+ profile "test": api-test)
.env.example
README.md
project.md
api/
  package.json, tsconfig.json, vitest.config.ts, Dockerfile, docker-entrypoint.sh
  src/
    config.ts                 env parsing (DATABASE_URL, JWT_SECRET, DEV_CLOCK, WORKER_INTERVAL_MS, UPLOAD_DIR, INSTANCE_ID)
    db/pool.ts                createPool(url), withTx(pool, fn)
    db/migrate.ts             runs db/migrations/*.sql in order, records in schema_migrations
    db/migrations/001_schema.sql
    db/seed.ts                idempotent demo data (Task 10)
    sla/calendar.ts           pure working-day / working-hour maths
    sla/clock.ts              DB-backed test clock
    sla/deadlines.ts          deadline inputs → due dates; holiday recompute
    domain/types.ts           enums, row types
    domain/settings.ts        variant switches
    domain/events.ts          recordChange(): audit + outbox in tx
    domain/routing.ts         snapshot routing, leave/alternate resolution
    domain/grievances.ts      createGrievance(), transition()
    domain/duplicates.ts
    domain/escalation.ts      sweep(), startWorker()
    domain/dashboard.ts
    http/app.ts               buildApp(pool) → express app (no listen)
    http/auth.ts              login, requireAuth, requireRole
    http/serializers.ts       toContractorView / toOfficerView
    http/routes/*.ts          grievances, notes, attachments, notifications, dashboard, admin, exports
    server.ts                 migrate → (seed if SEED=true) → listen → startWorker
  test/
    helpers.ts                makeTestDb(), fixtures
    calendar.test.ts, calendar-hours.test.ts, deadlines.test.ts, routing.test.ts,
    grievances.test.ts, escalation.test.ts, holidays.test.ts, privacy.test.ts,
    api.test.ts, panel-scenario.test.ts
web/
  package.json, vite.config.ts, tailwind.config.js, index.html, Dockerfile, nginx.conf
  src/
    main.tsx, App.tsx, api.ts (fetch wrapper + token), auth.tsx (context)
    components/ui/*           Button, Card, Badge, Input, Select, Textarea, Dialog, Table, Toast, EmptyState, Skeleton
    components/AppShell.tsx   sidebar by role + top bar with App-clock pill
    components/StatusBadge.tsx, DeadlineCard.tsx, Timeline.tsx, FileUpload.tsx
    pages/Login.tsx, GrievanceList.tsx, NewGrievance.tsx, GrievanceDetail.tsx,
          Dashboard.tsx, Notifications.tsx,
          admin/Routing.tsx, admin/Holidays.tsx, admin/Leave.tsx, admin/Users.tsx,
          admin/Packages.tsx, admin/Settings.tsx, admin/Clock.tsx, admin/Audit.tsx, admin/Outbox.tsx
docs/
  video-script.md, slides-outline.md, slides/ (pptx)
```

---

### Task 1: Scaffold, Docker Compose, schema and migrations

**Files:**
- Create: `docker-compose.yml`, `.env.example`, `.gitignore`, `api/package.json`, `api/tsconfig.json`, `api/vitest.config.ts`, `api/Dockerfile`, `api/docker-entrypoint.sh`, `api/src/config.ts`, `api/src/db/pool.ts`, `api/src/db/migrate.ts`, `api/src/db/migrations/001_schema.sql`, `api/test/helpers.ts`
- Test: `api/test/schema.test.ts`

**Interfaces:**
- Produces: `createPool(url: string): Pool`; `withTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T>`; `migrate(pool: Pool): Promise<void>`; test helper `makeTestDb(): Promise<{ pool: Pool; reset(): Promise<void>; close(): Promise<void> }>` — creates database `grievance_test_<worker>` from `TEST_DATABASE_URL` admin connection, migrates, `reset()` truncates all tables RESTART IDENTITY CASCADE.

Schema (001_schema.sql) — tables exactly as `project.md` §5 plus these columns that the deadline model needs on `grievances`:
`sla_mode text` (`DAYS`|`HOURS`), `rules jsonb` (settings snapshot), `sla_anchor_at timestamptz`, `sla_anchor_rule text` (`START` = apply 18:00/next-working-day rule; `EXACT` = the anchor instant is day 0 / start minute), `sla_length int` (days or minutes), `paused_units int default 0`, `ack_length int null`, `ack_due_at`, `original_due_at`, `current_due_at`, `paused_at`, `cycle int default 1`, `reopen_count int default 0`, `breached bool default false`, `version int default 1`, `rating smallint null`, `rating_comment text`.
Constraints: `escalations UNIQUE (grievance_id, cycle, from_level)`; `escalations.to_level int NULL` (NULL = BREACHED); `routing_rules UNIQUE (package_id, category, level)`; `holidays.date PRIMARY KEY`; check constraints on enums; `CREATE EXTENSION pg_trgm`; GIN trigram index on `grievances.subject`; index `grievances (status, current_due_at)`; sequence `grievance_number_seq`.

- [ ] **Step 1:** Write `schema.test.ts`: after `migrate`, assert tables `grievances, escalations, internal_notes, notifications, audit_log, settings` exist; assert inserting two `escalations` rows with same `(grievance_id, cycle, from_level)` throws error code `23505`; assert `migrate` run twice is a no-op.
- [ ] **Step 2:** `docker compose up -d db && cd api && npm test -- schema` → FAIL (no migrate).
- [ ] **Step 3:** Implement files above. `docker-compose.yml`: `db` (postgres:16, healthcheck `pg_isready`, volume), `api1`/`api2` (same image, `INSTANCE_ID=api1|api2`, `DEV_CLOCK=true`, `SEED=true` only on api1 — seed is idempotent and guarded by advisory lock `pg_advisory_lock(42)` anyway, `depends_on: db healthy`), `web` (port 8080), `api-test` under profile `test` running `npm test`. Entrypoint runs `node dist/server.js`.
- [ ] **Step 4:** `npm test -- schema` → PASS.
- [ ] **Step 5:** Commit `chore: scaffold api, compose and schema`.

### Task 2: Working-day calendar (pure)

**Files:**
- Create: `api/src/sla/calendar.ts`
- Test: `api/test/calendar.test.ts`, `api/test/calendar-hours.test.ts`

**Interfaces:**
- Produces (all pure; `Holidays = ReadonlySet<string>` of `yyyy-MM-dd`; days are ISO date strings in IST):
  - `istDate(t: Date): string`
  - `isWorkingDay(day: string, h: Holidays): boolean`
  - `nextWorkingDay(day: string, h: Holidays): string` (strictly after)
  - `slaDayZero(t: Date, rule: 'START'|'EXACT', h: Holidays): string` — START: if `istDate(t)` is working and IST time < 18:00 → that day, else next working day. EXACT: `istDate(t)`.
  - `addWorkingDays(day0: string, n: number, h: Holidays): string`
  - `endOfDayIst(day: string): Date` (23:59:59.999 IST)
  - `workingDaysInRange(fromInclusive: string, toExclusive: string, h: Holidays): number`
  - `workingDaysElapsed(from: Date, to: Date, h: Holidays): number` — `workingDaysInRange(slaDayZero(from,'START'), istDate(to))`; for ageing and resolution time.
  - `explainDue(day0: string, n: number, h: Holidays): { day: string; counted: boolean; reason?: 'SUNDAY'|'SECOND_SATURDAY'|'FOURTH_SATURDAY'|'HOLIDAY'; holidayName?: string }[]` — UI breakdown (accepts `Map<string,string>` for names via overload or optional param).
  - Hours mode: `OFFICE_START = '09:30'`, `OFFICE_END = '18:00'`, `MINUTES_PER_DAY = 510`; `addWorkingMinutes(start: Date, minutes: number, h: Holidays): Date` (start clamped forward into the next office window; result is an instant inside/at end of a window); `workingMinutesBetween(a: Date, b: Date, h: Holidays): number`.

- [ ] **Step 1: Write failing tests** (`h = new Set(['2026-12-14','2026-12-25'])`):
  - `isWorkingDay`: `2026-12-12` (2nd Sat) false; `2026-12-19` (3rd Sat) true; `2026-12-26` (4th Sat) false; `2026-12-05` (1st Sat) true; `2027-01-30` (5th Sat) true; `2026-12-13` Sun false; `2026-12-14` holiday false; `2026-12-15` true.
  - `slaDayZero(new Date('2026-12-11T17:00:00+05:30'),'START',h)` → `'2026-12-11'`; at `T18:00:00+05:30` → `'2026-12-15'`; at `T17:59:59+05:30` → `'2026-12-11'`; Sunday `2026-12-13T10:00+05:30` → `'2026-12-15'`; IST-vs-UTC trap: `new Date('2026-12-11T13:00:00Z')` (18:30 IST) → `'2026-12-15'`.
  - Panel numbers: `addWorkingDays('2026-12-11',2,h)` → `'2026-12-16'`; `(…,7,h)` → `'2026-12-22'`; `addWorkingDays('2026-12-22',2,h)` → `'2026-12-24'`; `addWorkingDays('2026-12-24',5,h)` → `'2027-01-01'`; `addWorkingDays('2027-01-01',5,h)` → `'2027-01-07'`; `addWorkingDays(d,0,h)` → `d`.
  - `endOfDayIst('2026-12-16').toISOString()` → `'2026-12-16T18:29:59.999Z'`.
  - Pause counting (Review Focus 2): `workingDaysInRange('2026-12-16','2026-12-18',h)` → 2; `('2026-12-11','2026-12-13',h)` → 1; same day → 0; `('2026-12-11','2026-12-15',h)` → 1 (Sat/Sun/holiday skipped).
  - `explainDue('2026-12-11',2,h)` lists 12 (SECOND_SATURDAY), 13 (SUNDAY), 14 (HOLIDAY), 15 counted, 16 counted.
  - Hours: `addWorkingMinutes(Fri 2026-12-11 17:00 IST, 60, h)` → Tue 2026-12-15 10:00 IST (30 min Fri + 30 Tue); start 19:00 Fri, 510 → Tue 18:00 IST; `workingMinutesBetween(Fri 17:00, Tue 10:00)` → 60.
- [ ] **Step 2:** Run `npm test -- calendar` → FAIL.
- [ ] **Step 3:** Implement with Luxon (`DateTime.fromJSDate(t).setZone('Asia/Kolkata')`). Nth Saturday = `Math.ceil(day/7)`. Iteration loops are fine (n ≤ a few hundred). Guard: loops cap at 3660 iterations and throw.
- [ ] **Step 4:** `npm test -- calendar` → PASS.
- [ ] **Step 5:** Commit `feat(sla): working-day and working-hour calendar`.

### Task 3: Test clock, settings, deadlines

**Files:**
- Create: `api/src/sla/clock.ts`, `api/src/domain/settings.ts`, `api/src/sla/deadlines.ts`, `api/src/domain/types.ts`
- Test: `api/test/deadlines.test.ts`

**Interfaces:**
- Consumes: Task 2 calendar.
- Produces:
  - `clock.now(db: Queryable): Promise<Date>` = `Date.now() + settings.clock_offset_ms`; `clock.set(db, t: Date)`, `clock.advance(db, ms: number)`, `clock.reset(db)`; throws `ClockDisabledError` unless `config.DEV_CLOCK`. (`Queryable = Pool | PoolClient`.)
  - `getSettings(db): Promise<Rules>` with `Rules = { variantA: boolean; variantAThreshold: number; variantB: boolean; variantC: boolean; variantD: boolean }`; `updateSettings(db, patch: Partial<Rules>, actorId)` (audited). Defaults: A true, threshold 2500000, B false, C true, D true.
  - `loadHolidays(db): Promise<Holidays>`.
  - `computeDue(input: DeadlineInput, h: Holidays): { originalDue: Date; currentDue: Date }` where `DeadlineInput = { mode: 'DAYS'|'HOURS'; anchorAt: Date; anchorRule: 'START'|'EXACT'; length: number; paused: number }`. DAYS: `endOfDayIst(addWorkingDays(slaDayZero(anchorAt, rule), length (+paused for current)))`. HOURS: `addWorkingMinutes(anchorAt, length (+paused))`.
  - `pausedUnits(mode, pausedAt: Date, resumedAt: Date, h): number` — DAYS: `workingDaysInRange(istDate(pausedAt), istDate(resumedAt))`; HOURS: `workingMinutesBetween`.
  - `SLA = { ACK: 2, L1: 7, L2: 5, L3: 5, C_SECOND_DISPUTE: 3, AUTO_CLOSE: 10, REOPEN_WINDOW: 10 }` in days; `toUnits(days, mode)` multiplies by 510 for HOURS.

- [ ] **Step 1:** Tests: `computeDue({mode:'DAYS', anchorAt: Fri 11 Dec 17:00 IST, anchorRule:'START', length:7, paused:0})` → both = `endOfDayIst('2026-12-22')`; with `paused:2` → original 22nd, current 24th; EXACT anchor at `endOfDayIst('2026-12-24')`, length 5 → `2027-01-01`; `pausedUnits('DAYS', Wed 16 10:00, Fri 18 11:00)` → 2; clock: set to `2026-12-11T17:00+05:30`, `now()` within 2 s of it; advance 7 days → +7d; reset → offset 0; with `DEV_CLOCK=false` `set` throws.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(sla): test clock, settings and deadline computation`.

### Task 4: Events (audit + outbox), routing snapshot, leave (variant D), creation (variant A), duplicates

**Files:**
- Create: `api/src/domain/events.ts`, `api/src/domain/routing.ts`, `api/src/domain/duplicates.ts`, `api/src/domain/grievances.ts` (create part)
- Test: `api/test/routing.test.ts`, `api/test/grievances.test.ts` (create part), `api/test/helpers.ts` (fixtures)

**Interfaces:**
- Produces:
  - `recordChange(c: PoolClient, e: { actorId: number|null; entity: string; entityId: number; action: string; changes: { field: string; old: unknown; new: unknown }[]; at: Date; notify?: { userIds: number[]; grievanceId: number; subject: string; body: string } }): Promise<void>` — one `audit_log` row per change (`at_clock = at`, `at_real = now()`), and for each user both an `EMAIL` and an `IN_APP` notification row.
  - `snapshotRouting(c, grievanceId, packageId, category): Promise<void>` — copies 3 levels from `routing_rules` into `grievance_routing`; throws `RoutingMissingError` (→ 422) if any level missing.
  - `assignLevel(c, g: {id; cycle}, level: 1|2|3, at: Date, rules: Rules, reason: 'CREATED'|'ESCALATED'|'REOPENED'|'SECOND_DISPUTE'): Promise<{ intendedId: number; actualId: number }>` — intended from `grievance_routing`; if `rules.variantD` and intended has `officer_leave` covering `istDate(at)` and an alternate not on leave → actual = alternate; inserts `assignments` row; sets `grievances.assigned_officer_id`.
  - `createGrievance(c, input: NewGrievanceInput, actor: User): Promise<Grievance>` — `NewGrievanceInput = { packageId; category; subject (3–200); description (≤5000); amount?: number ≥0; reference?: string ≤100; linkedGrievanceId?: number }`. Checks package belongs to actor's company. Snapshot rules (`getSettings`) into `rules`, `sla_mode = rules.variantB ? 'HOURS' : 'DAYS'`. If `rules.variantA && amount > threshold` → level 2, `sla_length = toUnits(5)`, no ack; else level 1, length `toUnits(7)`, `ack_length = toUnits(2)`. Anchor = `now`, rule START. Number `GRV-<yyyy>-<seq padded 4>`. Notifies assigned officer + raiser.
  - `findDuplicates(db, { companyId, packageId, category, subject, now }): Promise<{ id; number; subject; status; createdAt; similarity }[]>` — trigram `similarity(subject, $s) >= 0.4`, `submitted_at >= now - 30 days`, ordered by similarity desc, limit 5.

- [ ] **Step 1:** Tests:
  - routing snapshot: create G1, then admin changes routing for (pkg, cat, L1) to officer X; G1's `grievance_routing` L1 still original; new G2 gets X.
  - creation: on Fri 11 Dec 17:00 IST (holidays 14,25), `ack_due_at` = end of 16 Dec, `original_due_at = current_due_at` = end of 22 Dec, level 1, status SUBMITTED, audit row action `CREATED`, 4 notifications (2 users × 2 channels).
  - variant A: amount 2600000 → level 2, `ack_due_at` null, due = end of **19 Dec** (5 working days after Fri 11: 15, 16, 17, 18, Sat 19); amount exactly 2500000 → level 1; with variant A off → level 1.
  - variant D: L1 officer on leave 11–12 Dec with alternate Y → `assigned_officer_id = Y`, `assignments` row has intended=L1 officer, actual=Y. Alternate also on leave → stays intended (documented).
  - duplicates: subject "Running bill 4 unpaid for 60 days" exists 10 days ago → query "RA bill 4 unpaid 60 days" returns it; 31 days ago → not returned; other company → not returned; other category → not returned.
  - contractor creating on another company's package → throws `ForbiddenError`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(domain): routing snapshot, leave alternates, creation, duplicates`.

### Task 5: State machine (transitions, pause/resume, reopen, variant C)

**Files:**
- Modify: `api/src/domain/grievances.ts`
- Test: `api/test/grievances.test.ts`

**Interfaces:**
- Produces: `transition(pool, grievanceId: number, action: Action, actor: User, payload: { message?: string; attachments?: number[] }): Promise<Grievance>` — runs in a tx, `SELECT … FOR UPDATE`, validates, writes, `recordChange`, bumps `version`. Errors: `InvalidTransitionError` (→409), `ForbiddenError` (→403), `NotFoundError` (→404).
- `Action` and allowed (from → to, who):
  | action | from | to | who |
  |---|---|---|---|
  | `ACKNOWLEDGE` | SUBMITTED | ACKNOWLEDGED | assigned officer at the current level; sets `acknowledged_at` (`ack_due_at` kept for history) |
  | `START_REVIEW` | ACKNOWLEDGED, REOPENED | UNDER_REVIEW | assigned officer |
  | `REQUEST_INFO` | ACKNOWLEDGED, UNDER_REVIEW, REOPENED | AWAITING_CONTRACTOR | assigned officer; message required; sets `paused_at` |
  | `CONTRACTOR_REPLY` | AWAITING_CONTRACTOR | UNDER_REVIEW | contractor of same company; message required; `paused_units += pausedUnits(...)`, recompute `current_due_at`, clear `paused_at`; audit field `current_due_at` old/new |
  | `WITHDRAW_REQUEST` | AWAITING_CONTRACTOR | UNDER_REVIEW | assigned officer; same pause maths |
  | `RESOLVE` | ACKNOWLEDGED, UNDER_REVIEW, REOPENED | RESOLVED | assigned officer; resolution message required; `resolved_at`, `auto_close_at = endOfDayIst(addWorkingDays(istDate(now), 10))` (HOURS mode still uses days for this) |
  | `ACCEPT` | RESOLVED | CLOSED | contractor; optional `rating` 1–5 + comment |
  | `DISPUTE` | RESOLVED | REOPENED | contractor; reason required; only if `now <= auto_close_at` |
  | `ADMIN_*` | — | — | admin may perform any officer action |
  
  Officer actions on a grievance at L≥2 are performed by that level's assigned officer (L1 officer becomes read-only after escalation).
- DISPUTE logic: `reopen_count += 1`, `cycle += 1`, `breached = false`. If `rules.variantC && reopen_count >= 2` → level 3, `assignLevel(...,'SECOND_DISPUTE')`, length `toUnits(3)`; else stay at level that resolved, length = that level's resolve SLA. Anchor = now, rule START, `paused_units = 0`, recompute original and current due.

- [ ] **Step 1:** Tests (clock set via helper):
  - Pause (panel step 2): create Fri 11 Dec 17:00; ACK Tue 15; START_REVIEW; REQUEST_INFO Wed 16 10:00; clock → Fri 18 11:00; CONTRACTOR_REPLY → `original_due_at` end of 22 Dec, `current_due_at` end of **24 Dec**, `paused_units = 2`; audit has field `current_due_at` with both values.
  - Same-day reply → due unchanged.
  - Invalid: contractor ACKNOWLEDGE → ForbiddenError; ACCEPT from UNDER_REVIEW → InvalidTransitionError; officer of other package → ForbiddenError.
  - DISPUTE after `auto_close_at` → InvalidTransitionError.
  - Variant C: resolve → dispute (level stays 1, cycle 2) → resolve → dispute → level 3, `current_due_at` = 3 working days from day zero of now, `assignments.reason = 'SECOND_DISPUTE'`. With C off, second dispute stays at resolving level.
  - Every transition writes ≥1 audit row and notifications for contractor raiser + assigned officer.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(domain): grievance state machine with clock pause and reopen rules`.

### Task 6: Escalation worker (exactly once, restart-safe, auto-close)

**Files:**
- Create: `api/src/domain/escalation.ts`
- Test: `api/test/escalation.test.ts`

**Interfaces:**
- Consumes: Tasks 3–5.
- Produces: `sweep(pool: Pool, opts?: { instanceId?: string }): Promise<{ escalated: number; breached: number; closed: number }>`; `startWorker(pool, intervalMs = 5000): { stop(): void }` (calls `sweep` immediately, then on interval; errors logged, never crash the process).
- Algorithm (per batch, loop until a batch returns 0 rows, max 20 loops):
  ```
  tx: now = clock.now(); rows = SELECT * FROM grievances
     WHERE status NOT IN ('RESOLVED','CLOSED','AWAITING_CONTRACTOR') AND NOT breached
       AND ( current_due_at < now OR (status='SUBMITTED' AND ack_due_at < now) )
     ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 50
  for g: missed = min(ack_due_at if SUBMITTED and < now, current_due_at if < now)
     INSERT INTO escalations (grievance_id,cycle,from_level,to_level,due_at_missed,effective_at=missed,processed_at=now,instance_id)
        ON CONFLICT DO NOTHING RETURNING id  -- if no row: skip (already done)
     if level < 3: level+1; assignLevel(level, at=missed,'ESCALATED'); anchor=missed, rule EXACT,
                   length=toUnits(5), paused=0, ack_due_at=null; recompute dues
     else: breached = true (to_level NULL)
     recordChange(... actorId null, action 'ESCALATED'|'BREACHED', notify contractor + new & previous officer)
  second tx: auto-close: status='RESOLVED' AND auto_close_at < now FOR UPDATE SKIP LOCKED → CLOSED, action 'AUTO_CLOSED'
  ```
- Admin clock routes (Task 9) call `sweep` right after changing the clock; `server.ts` calls `startWorker` on boot.

- [ ] **Step 1:** Tests (holidays 14, 25 Dec; grievance created Fri 11 Dec 17:00, acknowledged, paused/replied as in Task 5 so L1 due = end 24 Dec):
  - Jump to Sat 26 Dec 10:00, `sweep` → level 2, due end of **1 Jan 2027**, one escalation row `from_level=1`, `effective_at` = end 24 Dec.
  - "Restart": close pool, open a **new pool**, `sweep` again at same time → still 1 row.
  - Jump to Sat 2 Jan 10:00, sweep → level 3, due end of **7 Jan 2027**.
  - Jump to Fri 8 Jan → breached, row `from_level=3,to_level=NULL`; further sweeps change nothing. Final: exactly 3 escalation rows, levels 1,2,3.
  - Cascade: fresh grievance, jump straight to 2027-01-15, single `sweep` call → 3 rows, breached; deadlines chained from missed times (not from now).
  - **Concurrency:** 20 overdue grievances, run `Promise.all([sweep(poolA), sweep(poolB), sweep(poolA2)])` with three separate pools → exactly 20 rows with from_level=1 (and no unique-violation error thrown).
  - Missed acknowledgement: never acknowledged, jump to Thu 17 Dec → escalated from L1 with `due_at_missed` = end 16 Dec.
  - Paused grievance past due → not escalated.
  - Clock moved backward (Review Focus 1): after L2 escalation, `clock.reset` to real now (Dec 2026 earlier date) and sweep → nothing changes, no error.
  - Auto-close: RESOLVED with `auto_close_at` passed → CLOSED, audit actor null.
  - Variant D on escalation: L2 officer on leave on missed date → alternate assigned; assignments row shows both.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(worker): exactly-once escalation, breach and auto-close`.

### Task 7: Holiday changes recompute open deadlines

**Files:**
- Modify: `api/src/sla/deadlines.ts` (add `recomputeOpenDeadlines`)
- Test: `api/test/holidays.test.ts`

**Interfaces:**
- Produces: `recomputeOpenDeadlines(c: PoolClient, actorId: number): Promise<number>` — for every grievance with status not CLOSED and not breached, recompute `ack_due_at` (if SUBMITTED, from L1 anchor), `original_due_at`, `current_due_at` from stored inputs; if paused, current due uses stored `paused_units` only; write audit rows only for values that changed (action `HOLIDAYS_CHANGED`). Returns count changed. Called by holiday add/delete in same tx.
- Note: escalations already written are never undone (anchor of the new level is the stored missed time).

- [ ] **Step 1:** Tests: create Fri 11 Dec 17:00 with **no** holidays → ack due 15 Dec; add holiday 14 Dec → ack due 16 Dec, audit row changed; delete it → back to 15 Dec; escalated grievance (L2) unaffected in level when a past holiday is added.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(sla): recompute deadlines when holidays change`.

### Task 8: HTTP API, auth, serializers, privacy

**Files:**
- Create: `api/src/http/app.ts`, `api/src/http/auth.ts`, `api/src/http/serializers.ts`, `api/src/http/errors.ts`, `api/src/http/routes/grievances.ts`, `api/src/http/routes/notes.ts`, `api/src/http/routes/attachments.ts`, `api/src/server.ts`
- Test: `api/test/privacy.test.ts`, `api/test/api.test.ts`

**Interfaces:**
- Produces: `buildApp(pool: Pool): express.Express`. All under `/api`. JSON errors `{ error: { code, message, fields? } }`. zod validation on every body. `helmet`, JSON limit 1 MB, login rate limit (10/min/IP, in-memory is fine).
- Endpoints:
  - `POST /auth/login {email,password}` → `{ token, user }` (JWT 8 h, `{sub, role, companyId}`); `GET /me`.
  - `GET /packages` (contractor: own company's).
  - `GET /grievances?status&level&category&q&page` — contractor: `company_id = $me` in SQL; officer: grievances where they are in `grievance_routing` or `assignments`; admin: all.
  - `POST /grievances/duplicate-check {packageId,category,subject}` → list.
  - `POST /grievances` (multipart: fields + `files[]`, ≤5 files, ≤10 MB, MIME in pdf/png/jpeg/docx/xlsx) → 201.
  - `GET /grievances/:id` → contractor gets `toContractorView` (whitelist: id, number, package, category, subject, description, amount, reference, status, currentLevel, assigned officer name+designation, ackDueAt, originalDueAt, currentDueAt, pausedUnits, slaMode, breached, linked, messages, PUBLIC attachments, public history = audit rows with field in `status,current_level,current_due_at,assigned_officer_id`, `deadlineBreakdown`); officer/admin get `toOfficerView` = contractor view + internalNotes + INTERNAL attachments + full audit + escalations + assignments.
  - `POST /grievances/:id/actions/:action` (`acknowledge|start-review|request-info|reply|withdraw-request|resolve|accept|dispute`) multipart message + files.
  - `GET|POST /grievances/:id/internal-notes` — `requireRole('OFFICER','ADMIN')` **before** loading anything → contractors 403.
  - `GET /attachments/:id` — loads attachment + grievance with role scope; contractor + INTERNAL → 404; other company → 404.
  - Unknown grievance or other company → 404 `NOT_FOUND` (same body for both).
- `server.ts`: `migrate` → `SEED=true` ? `seed` under advisory lock → `listen(3000)` → `startWorker`; SIGTERM: stop worker, close server, end pool.

- [ ] **Step 1:** Tests via Supertest with seeded fixtures (two contractor companies A and B, officers):
  - **Privacy (panel step 4):** contractor B `GET /api/grievances/<A's id>` → 404; `GET /api/grievances/<A's id>/internal-notes` → 403; contractor A `GET /api/grievances/<own id>/internal-notes` → 403; contractor A `GET /api/grievances/<own id>` body serialized as string does **not** contain the internal note text nor the key `internalNotes`; list endpoint for B does not include A's grievance; `GET /attachments/<internal att id>` as contractor A → 404; `POST /grievances/<A id>/actions/reply` as B → 404.
  - Officer can read internal notes (200) and add one (201).
  - Validation (Review Focus 5): amount `-5` → 400 `fields.amount`; category `FOO` → 400; subject 201 chars → 400; `.exe` upload → 400; nothing inserted (count unchanged).
  - No token → 401; contractor calling `/api/admin/...` → 403.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(api): auth, grievance routes, role-scoped serializers`.

### Task 9: Admin, notifications, dashboard, exports API

**Files:**
- Create: `api/src/http/routes/admin.ts`, `api/src/http/routes/notifications.ts`, `api/src/http/routes/dashboard.ts`, `api/src/http/routes/exports.ts`, `api/src/domain/dashboard.ts`
- Test: `api/test/api.test.ts` (extend), `api/test/dashboard.test.ts`

**Interfaces:**
- Admin (all `requireRole('ADMIN')`, all audited): `GET/POST/PATCH /admin/users` (password reset), `GET/POST/PATCH /admin/packages`, `GET/POST /admin/companies`, `GET /admin/routing` + `PUT /admin/routing {packageId,category,level,officerId}`, `GET/POST/DELETE /admin/holidays` (calls `recomputeOpenDeadlines` in same tx), `GET/POST/DELETE /admin/leave`, `GET/PUT /admin/settings`, `GET /admin/clock` → `{ realNow, appNow, offsetMs, enabled }`, `POST /admin/clock {set?: ISO, advanceMs?: number, reset?: true}` → then `sweep(pool)` → returns `{ appNow, sweep }`, `GET /admin/audit?entity&entityId`, `GET /admin/outbox`.
- `GET /clock` (any authenticated user) → `{ appNow, devClock }` for the top-bar pill.
- Notifications: `GET /notifications` (own IN_APP, newest first, `unread` count), `POST /notifications/:id/read`, `POST /notifications/read-all`.
- Dashboard `GET /dashboard` (officer/admin) → `getDashboard(db, now): { openByLevelCategory: {level, category, count}[]; ageing: { '0-7': n, '8-15': n, '16-30': n, '30+': n }; breachByOfficer: { officerId, name, handled, breached, rate }[]; avgResolutionDays: number|null; totals: { open, breached, resolvedThisMonth, dueToday } }`. Ageing uses `workingDaysElapsed(submitted_at, now)` for open grievances (computed in TS with holidays loaded once). Breach rate: `handled` = distinct grievances the officer was `actual_officer` for in `assignments`; `breached` = escalations whose `due_at_missed` was while they were assigned (join escalation's from_level to that cycle's assignment). Avg resolution = mean `workingDaysElapsed(submitted_at, resolved_at)` over grievances resolved at least once.
- Exports (stretch, role-scoped, same serializers): `GET /exports/grievances.xlsx` (exceljs; contractor gets only own company and only contractor-view columns), `GET /grievances/:id/acknowledgement.pdf` (pdfkit; grievance number, dates, deadlines; only after ACKNOWLEDGED).

- [ ] **Step 1:** Tests: `POST /admin/clock {set:'2026-12-11T17:00:00+05:30'}` then `GET /clock` ≈ that; with `DEV_CLOCK=false` → 403 `CLOCK_DISABLED`; `PUT /admin/routing` then new grievance uses new officer, old unchanged; dashboard ageing buckets with fixtures aged 3, 10, 20, 40 working days → each bucket 1; breach rate officer with 1 of 2 breached → 0.5; contractor export xlsx contains no internal note text (parse with exceljs, search all cells); contractor `GET /notifications` only own.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(api): admin, clock, notifications, dashboard, exports`.

### Task 10: Seed data + panel-scenario end-to-end test

**Files:**
- Create: `api/src/db/seed.ts`, `api/test/panel-scenario.test.ts`

**Interfaces:**
- `seed(pool): Promise<void>` — idempotent (skips if `users` not empty), runs under `pg_advisory_lock(42)`. Password for all: `Rodic@123`.
  - Client company "State Highways Authority (Demo)"; contractors "Sahyadri Roadways Pvt Ltd", "Narmada Infra Projects Ltd".
  - Packages: `PKG-01` Pune–Satara 0+000–24+500 (Sahyadri), `PKG-02` 24+500–51+200 (Sahyadri), `PKG-03` Nashik bypass 0+000–18+750 (Narmada).
  - Users: `admin@demo.in`; contractors `contractor@sahyadri.in`, `contractor@narmada.in`; L1 `pe1@demo.in` (PKG-01), `pe2@demo.in` (PKG-02), `pe3@demo.in` (PKG-03); L2 `pd1@demo.in`, `pd2@demo.in`; L3 `ce@demo.in`; alternates `pe1alt@demo.in` (alternate of pe2), `pd-alt@demo.in`.
  - Routing: every package × category × level filled (L1 by package, L2 pd1 for PKG-01/02 and pd2 for PKG-03, L3 ce).
  - Holidays: Demo holiday 2026-12-14; fixed-date national holidays 2026-01-26, 2026-08-15, 2026-10-02, 2026-12-25, 2027-01-26, 2027-08-15, 2027-10-02, 2027-12-25.
  - Leave: `pe2` on leave 2026-12-01 → 2026-12-31 with alternate `pe1alt` (variant D demo on PKG-02). pe1 never on leave.
  - ~25 historical grievances created by calling `createGrievance`/`transition`/`sweep` with the clock set to past dates (Sep–Nov 2026) so dashboard, ageing, breach rate and audit are realistic; then clock offset reset to 0. Include: one escalated to L3 and breached, one with internal notes + internal attachment, one awaiting contractor, one resolved awaiting acceptance, one closed with rating, one over ₹25 lakh (variant A), one reopened twice (variant C).
- Panel scenario test (HTTP only, through `buildApp`, mirroring `project.md` §1): set clock Fri 11 Dec 17:00 → contractor creates on PKG-01 → assert `ackDueAt` = `2026-12-16T18:29:59.999Z`, `currentDueAt` = `2026-12-22T18:29:59.999Z`; pe1 acknowledges, starts review, requests info at Wed 16 10:00; clock Fri 18 11:00; contractor replies → `originalDueAt` 22 Dec, `currentDueAt` 24 Dec; clock → 26 Dec; **new `buildApp` on a new pool** (restart); clock → 2 Jan 2027; clock → 8 Jan 2027; `GET` as admin → escalations `[1,2,3]` each once, `breached: true`; contractor Narmada → 404 on it, 403 on its internal notes.

- [ ] **Step 1:** Write `panel-scenario.test.ts`. **Step 2:** FAIL. **Step 3:** Implement `seed.ts`. **Step 4:** PASS, and `docker compose up --build` then `curl localhost:8080/api/health` → `{ok:true}` from both instances (`instance` field alternates).
- [ ] **Step 5:** Commit `feat: seed data and panel scenario e2e test`.

### Task 11: Web foundation (design system, auth, shell, clock pill)

**Files:**
- Create: `web/*` config, `web/src/main.tsx`, `App.tsx`, `api.ts`, `auth.tsx`, `components/ui/*`, `components/AppShell.tsx`, `web/Dockerfile`, `web/nginx.conf`
- Test: `npm run build` (tsc + vite) passes; manual check in browser.

**Interfaces:**
- `api<T>(path: string, init?: RequestInit & { json?: unknown; form?: FormData }): Promise<T>` throws `ApiError {status, code, message, fields}`; token in `localStorage`; 401 → logout.
- `useAuth(): { user; login(email, pw); logout() }`.
- Look: neutral slate background, white cards, one accent (indigo-600), Inter font, 14 px base, generous spacing, 8 px radius; status colours: Submitted slate, Acknowledged sky, Under review indigo, Awaiting contractor amber ("clock paused" icon), Resolved emerald, Reopened orange, Closed gray, Breached red badge. Sidebar items by role. Top bar: user, role, unread bell count, **App clock pill** (amber "TEST CLOCK · Fri 11 Dec 2026 17:00 IST" when offset ≠ 0; links to /admin/clock for admin). Login page lists demo accounts as one-click buttons (dev only).
- nginx: serve SPA, `location /api { proxy_pass http://api_upstream; }` with `upstream api_upstream { server api1:3000; server api2:3000; }`.

- [ ] Steps: build shell → `npm run build` passes → commit `feat(web): design system, auth and app shell`.

### Task 12: Web contractor flow

**Files:** `pages/GrievanceList.tsx`, `pages/NewGrievance.tsx`, `pages/GrievanceDetail.tsx` (contractor parts), `components/StatusBadge.tsx`, `DeadlineCard.tsx`, `Timeline.tsx`, `FileUpload.tsx`

- List: table with number, subject, package, category, status, level, current deadline (red if < 1 working day / overdue), filters, search, empty state.
- New: form (package select of own packages, category, subject, description, amount ₹ with Indian formatting preview "₹ 26,00,000 — will start at Level 2 (Project Director)" when variant A applies, reference, files). On subject blur / submit → duplicate-check; if matches, dialog "You raised a similar grievance on 2 Dec — GRV-2026-0012 (Under review)" with **Link to this one** (sets `linkedGrievanceId`) / **Submit as new**.
- Detail: header (number, status badge, level stepper L1 → L2 → L3 with officer names), **DeadlineCard** showing Original deadline, Current deadline, "Clock paused" state with paused-since, "+2 working days paused" chip, and an expandable breakdown (from `deadlineBreakdown`); conversation thread (messages + public attachments); actions: Reply (when awaiting), Accept + rating stars / Dispute with reason (when resolved, shows "auto-closes on …"); public history timeline.
- [ ] Steps: implement → `npm run build` → manual run-through as `contractor@sahyadri.in` → commit `feat(web): contractor screens`.

### Task 13: Web officer flow

**Files:** `pages/GrievanceDetail.tsx` (officer parts), `pages/GrievanceList.tsx` (officer filters: "My queue", "Due in 2 days", "Breached")

- Action bar shows only valid actions for current status (Acknowledge, Start review, Request info, Withdraw request, Resolve) with modal for message + files.
- **Internal notes panel**: visually distinct (amber background, lock icon, "Visible to officers only"), note + internal attachments.
- Full history: audit rows (who, field, old → new, when), escalations with "missed deadline X", assignments "Intended: pe2 (on leave) → Assigned: pe1alt".
- [ ] Steps: implement → build → manual run-through as `pe1@demo.in` → commit `feat(web): officer screens with internal notes`.

### Task 14: Web admin, dashboard, notifications

**Files:** `pages/Dashboard.tsx`, `pages/Notifications.tsx`, `pages/admin/*`

- Dashboard: KPI tiles (open, breached, due today, avg resolution days), stacked bar open by level × category, ageing bar (4 buckets), table breach rate per officer with bar, link-through to filtered list.
- Notifications: in-app list with unread state, mark all read; admin Outbox tab shows EMAIL rows (to, subject, created).
- Admin: Routing grid (package × category rows, L1/L2/L3 officer selects, note "Changes apply to new grievances only"); Holidays (list, add date+name, delete; toast "Recomputed N open deadlines"); Leave (officer, from, to, alternate); Users; Packages; **Settings** (4 variant switches with one-line explanation each + threshold input; note "Applies to new grievances"); **Test clock** (real vs app time, presets +1 h, +1 day, +1 week, datetime-local "Set to", Reset, last sweep result "Escalated 2, breached 0, closed 1"); Audit log viewer with filters.
- [ ] Steps: implement → build → manual run-through as admin → commit `feat(web): dashboard, notifications and admin screens`.

### Task 15: Docs, README, verification, deliverables

**Files:** `README.md`, `project.md` (§10 logins, §11 log, §12), `docs/video-script.md`, `docs/slides-outline.md`, `docs/slides/rodic-grievance.pptx`

- README: one-command run, demo logins, architecture diagram, data model table, how each hard rule works (short), assumptions (link to project.md §8), how to run tests (`docker compose --profile test run --rm api-test`), panel walkthrough script step-by-step with expected dates.
- Video script (3–5 min, plain friendly language): problem → demo of panel scenario → how exactly-once works (two servers) → privacy → variants → tests.
- Slides (11): Title; Problem; Users & flow; Architecture; Data model; Working-day calculator; Pause & escalation exactly-once; Privacy; Variants A–D; Tests & quality; Demo & next steps.
- [ ] **Step 1:** `docker compose down -v && docker compose up --build` from clean → app loads, seed visible.
- [ ] **Step 2:** `docker compose --profile test run --rm api-test` → all tests pass; paste summary into README.
- [ ] **Step 3:** Walk the panel scenario manually in the UI following README; fix anything off.
- [ ] **Step 4:** Commit `docs: readme, video script, slides`; push to `origin main` (https://github.com/mukulkatewa/rodic.git).
