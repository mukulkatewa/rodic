# Rodic Case Study: Contractor Grievance Redressal Portal

> **Status:** design approved (after an independent reviewer pass). This file is the plan and the decision log.
> It is updated as we build, so every section can be read aloud in the video.

---

## 1. What we are building (in plain words)

On a road project, contractors often have complaints: a bill unpaid for 60 days, an inspection nobody came for, land not handed over. Today these arrive as letters and emails, they get lost, and they end up in court.

We are building a **web portal** where:

- a **contractor** raises a complaint (a "grievance"),
- an **officer** must act on it within a fixed number of **working days**,
- if the officer misses the deadline, the system **automatically moves it to a more senior officer**, without anyone pressing a button.

Everything is tracked: who did what and when, who was notified, and how long each officer took.

**Success** means the panel's live scenario passes cleanly:

1. Using the test clock, raise a grievance on **Friday 17:00** when **Monday is a holiday**, then check its deadline.
2. Put it on *Awaiting contractor* for **2 working days**, then reply. The deadline must move by **exactly 2**.
3. Jump past the deadline, **restart the server**, and jump again. There must be **exactly one escalation per level**.
4. Logged in as a contractor, request **another company's grievance** and an **internal note** directly through the API. Both must be refused.

## 2. Goals, non-goals, anti-goals

**Goals**
- All 10 core requirements, all **4 variants (A, B, C, D)** as switchable settings, and a polished UI.
- One-command start: `docker compose up`, with sample data loaded.
- Automated tests for the tricky rules: the working-day calculator, the pause, escalation (including concurrency), and privacy.

**Non-goals** (given the 4-hour budget)
- Real email sending (the outbox table is enough, as the brief says).
- Mobile app, SSO, file virus scanning.
- Stretch items (PDF letter, Excel export, rating) **only if time allows**.

**Anti-goals** (failure even if the rest "works")
- An escalation happening twice, or getting lost after a restart.
- A contractor seeing anything internal, through any route.
- Deadline maths spread across the codebase. There must be **one** calculator that everything uses.

## 3. Tech stack and why

| Layer | Choice | Why |
|---|---|---|
| Backend | **Node.js + TypeScript + Express** | Required to be Node. TypeScript catches date and status mistakes at compile time. Express is boring and well known. |
| Database | **PostgreSQL 16** | `SELECT … FOR UPDATE SKIP LOCKED`, unique constraints and transactions make "never escalate twice" provable. `pg_trgm` gives "similar subject" matching for duplicates. |
| DB access | **`pg` + plain SQL migrations** (no ORM) | Locking and transactions are visible in the code, so they are easy to explain and review. |
| Dates | **Luxon** | Reliable time zones. Everything is computed in `Asia/Kolkata`. |
| Frontend | **React + Vite + TypeScript + Tailwind CSS**, TanStack Query, React Router, Recharts | Fast to build a clean, consistent UI. |
| Auth | **JWT** (bearer token) + **bcrypt** passwords | Simple and stateless, so it works across two server copies. |
| Tests | **Vitest** (unit) + **Supertest** against a real Postgres | Calculator rules are pure functions. Escalation and privacy are tested end to end against the real database. |
| Run | **Docker Compose**: `db`, `api1`, `api2`, `web` (nginx) | **Two API copies run on purpose**, to prove escalation is never duplicated. |

**Alternatives rejected**
- **Next.js full stack:** a background worker that survives restarts is awkward there.
- **SQLite:** two servers sharing one file can't convincingly prove "never twice".

## 4. Architecture

```
 Browser (React SPA)
        │  /api/*
        ▼
   nginx (web) ──round-robin──►  api1 (Express + escalation worker)
                              └► api2 (Express + escalation worker)
                                        │
                                        ▼
                                 PostgreSQL (single source of truth:
                                 data, settings, test-clock offset, outbox, audit)
```

- **Stateless servers.** No deadline, timer or clock lives in memory. Everything is in Postgres, so a restart loses nothing.
- **Escalation worker.** Every API process runs a small loop (every 5 s). It asks the database for overdue grievances and **locks** them, so the other process skips them.
- **Clock service.** `clock.now()` = real time + `clock_offset_ms`, read from the `settings` table. All deadline code calls `clock.now()`, never `new Date()`. Both servers therefore share the same "fake now".

### Backend module layout
```
api/src/
  sla/calendar.ts        ← THE calculator (pure functions, heavily tested)
  sla/clock.ts           ← test clock
  domain/routing.ts      ← routing table + leave/alternate (variant D)
  domain/grievances.ts   ← state machine (all status changes go through here)
  domain/escalation.ts   ← worker: lock → escalate → audit → notify
  domain/duplicates.ts
  http/…                 ← routes, auth, role guards, response serializers
  db/migrations/*.sql, db/seed.ts
```

## 5. Data model

| Table | Key columns | Notes |
|---|---|---|
| `companies` | id, name, type (`CONTRACTOR` / `CLIENT`) | |
| `users` | id, name, email, password_hash, role (`CONTRACTOR`, `OFFICER`, `ADMIN`), company_id, designation | Officers carry their level (1/2/3) as designation info. |
| `packages` | id, code, name, contractor_company_id, chainage_from/to | One contract = one contractor. |
| `routing_rules` | package_id, category, level, officer_id | Unique on (package, category, level). Editable by admin. |
| `holidays` | date, name | Admin-managed. |
| `officer_leave` | officer_id, from_date, to_date, alternate_officer_id | Variant D. |
| `settings` | key, value (jsonb) | Variant switches, thresholds, `clock_offset_ms`. |
| `grievances` | id, number (`GRV-2026-0001`), company_id, raised_by, package_id, category, subject, description, amount, reference, status, current_level, assigned_officer_id, **sla_mode** (snapshot), submitted_at, sla_start_at, ack_due_at, **original_due_at**, **current_due_at**, paused_at, paused_total, reopen_count, cycle, breached, linked_grievance_id, resolved_at, auto_close_at, closed_at, version | |
| `grievance_routing` | grievance_id, level, officer_id | **Snapshot of the routing table at creation.** Admin edits never touch it. |
| `assignments` | grievance_id, level, intended_officer_id, actual_officer_id, reason, at | History shows both names when an alternate is used (D). |
| `escalations` | grievance_id, cycle, from_level, to_level, due_at_missed, effective_at, processed_at | **UNIQUE (grievance_id, cycle, from_level)**: the database itself refuses a second escalation. |
| `messages` | grievance_id, author_id, kind (`REPLY`, `INFO_REQUEST`, `CONTRACTOR_REPLY`, `RESOLUTION`), body | Visible to the contractor. |
| `internal_notes` | grievance_id, author_id, body | **Separate table.** Contractor code paths never query it. |
| `attachments` | grievance_id, owner (`MESSAGE` / `INTERNAL_NOTE` / `GRIEVANCE`), visibility (`PUBLIC` / `INTERNAL`), filename, storage_path, mime, size | Downloads check visibility and role. |
| `notifications` (outbox) | user_id, channel (`EMAIL` / `IN_APP`), grievance_id, subject, body, created_at, read_at, sent_at | Written **in the same transaction** as the change. |
| `audit_log` | actor_id (null = system), entity, entity_id, action, field, old_value, new_value, at_clock, at_real | One row per changed field. |

**Status values:** `SUBMITTED`, `ACKNOWLEDGED`, `UNDER_REVIEW`, `AWAITING_CONTRACTOR`, `RESOLVED`, `REOPENED`, `CLOSED`, plus a `breached` flag (the brief says "marked Breached", so it is a flag on top of the status and the L3 officer can still resolve it).

## 6. The hard rules: how each one works

### 6.1 Working-day calculator (`sla/calendar.ts`)
- **Working day:** not a Sunday, not the **2nd or 4th Saturday** of the month, and not in `holidays`. The 1st, 3rd and 5th Saturdays are working days.
- **All in IST** (`Asia/Kolkata`), whatever the server's own time zone.
- **Start day:** if submitted on a working day **before 18:00 IST**, the clock starts that day (day 0). Otherwise (after 18:00, or on a holiday or weekend) it starts on the **next working day**.
- **Deadline:** "N working days" = the end (**23:59:59 IST**) of the **N-th working day after the start day**. This is the everyday meaning of "within 2 days": raised Monday, due by end of Wednesday.
- Both the L1 acknowledge (2) and resolve (7) deadlines count from the same start day. All numbers (2 / 7 / 5 / 5 / 10 / 30 days, ₹25 lakh, 3 days for variant C) come from the brief.
- **Deadlines are derived, never hand-edited.** Each grievance stores the *inputs*: the anchor time (when the current level's clock started), the SLA length, and the paused units. `due = addWorkingDays(startDay(anchor), length + paused)`. The stored `current_due_at` is a cache. **When an admin adds or removes a holiday, every open grievance's deadlines are recomputed** from the inputs in one transaction (and audited). A holiday added after a grievance is raised still counts, and the panel can add the Monday holiday live.
- The UI shows a **deadline breakdown** ("start day Fri 11 → Tue 15 (1), Wed 16 (2)…"), so anyone can check the maths on screen.
- **Worked example (the panel scenario):** Fri **11 Dec 2026** 17:00. Sat 12 is the 2nd Saturday (off), Sun 13 is off, Mon 14 is a seeded holiday.
  - Start day = Fri 11.
  - **Acknowledge by** = 2 working days after = Tue 15 (1), Wed 16 (2), so **Wed 16 Dec, 23:59:59**.
  - **Resolve by** = 7 working days after = Tue 15, Wed 16, Thu 17, Fri 18, **Sat 19 (3rd Saturday, working)**, Mon 21, Tue 22, so **Tue 22 Dec, 23:59:59**.
  - If submitted at 18:30 instead, the start day is Tue 15, and acknowledgement is due Thu 17.

### 6.2 Clock pause
- Moving to `AWAITING_CONTRACTOR` stores `paused_at`. The worker ignores paused grievances.
- When the contractor replies: **paused days = the number of working days from the pause date (included) up to the reply date (excluded)**. Pause Wed and reply Fri gives Wed + Thu = **2**. Pause and reply on the same day gives 0.
- `paused_units += pausedDays`, then the deadline is recomputed (§6.1). The officer can only request information **after acknowledging**, so the acknowledgement deadline is never paused.
- Counting is by **IST calendar date**, so a pause and reply on the same date = 0. Example: pause Friday evening and reply Sunday = 1 (Friday only, because the 2nd Saturday and Sunday are off). Only working days that actually passed are counted.
- The clock restarts when the contractor replies. The officer can also withdraw the request (same calculation, audited).
- `original_due_at` never changes. The UI shows **both**, plus "paused N days".

### 6.3 Automatic escalation (exactly once, survives restarts)
The worker runs in every API process:
```sql
BEGIN;
SELECT … FROM grievances
 WHERE status IN (open, not paused, not resolved) AND NOT breached
   AND current_due_at < :clockNow           -- or ack_due_at missed while SUBMITTED
 FOR UPDATE SKIP LOCKED LIMIT 50;
-- for each row:
INSERT INTO escalations (grievance_id, cycle, from_level, …) ON CONFLICT DO NOTHING;
-- only if the row was inserted: move the level, set the new deadline, assignment, audit, outbox
COMMIT;
```
- **Two layers of safety:**
  1. Row locks with `SKIP LOCKED`, so two servers never work on the same grievance at once.
  2. The `UNIQUE (grievance_id, cycle, from_level)` constraint, so even buggy code cannot write a second escalation for the same level.
- **Survives restart:** the work list is "rows in the DB whose deadline has passed". After a restart the worker simply finds them again.
- **New deadline is counted from the moment the old deadline expired**, not from when the worker happened to notice. So the result is identical whether the server was up, down, or restarted. A big clock jump correctly catches up level by level (the loop repeats until nothing is due), still once per level.
- **Missed acknowledgement** (L1, 2 days) also escalates to L2.
- After **L3** is missed, an escalation row `from_level=3 → BREACHED` is written (same uniqueness rule). The grievance is flagged **Breached** and stays with L3, who can still resolve it.
- **No lag in the demo:** the worker also runs a sweep **immediately on boot** and **immediately after every test-clock change**, so the panel never sees a stale state waiting for the next 5 s tick.
- **Auto-close:** the same worker closes `RESOLVED` grievances with no contractor response after **10 working days**.

### 6.4 Routing and the snapshot
On creation, the 3 officers for (package, category) are copied into `grievance_routing`. Later admin edits only affect new grievances.

### 6.5 Private notes
- Internal notes live in a **separate table** and internal attachments are flagged `INTERNAL`.
- Contractor-facing endpoints use **whitelisted serializers** and never join `internal_notes`.
- `/internal-notes` routes require the `OFFICER` or `ADMIN` role. Contractors get **403**.
- Another company's grievance returns **404** (not 403), so a contractor cannot even learn that it exists. Company filtering happens **in the SQL query**, not after.
- Exports reuse the same role-aware serializers.

### 6.6 Duplicates
Before submitting, the UI calls `/grievances/duplicate-check`. It looks for the same company, package and category within the last 30 days (test clock), with `similarity(subject) ≥ 0.4` (pg_trgm). The contractor can **link** to the earlier grievance (setting `linked_grievance_id`) or submit anyway.

### 6.7 Notifications, audit and dashboard
- Every status change and escalation calls one helper. In **one transaction**, it updates the row and writes `audit_log` rows plus `notifications` rows (EMAIL + IN_APP to the contractor and the relevant officer).
- **Dashboard** (plain SQL): open by level × category; ageing buckets 0–7 / 8–15 / 16–30 / 30+ working days; breach rate per officer (escalations away from them ÷ grievances they held); average resolution time in working days.

### 6.8 Test clock
`Admin → Test clock` shows real time vs app time, with buttons for +1 h, +1 day, +1 week, "set exact time" and reset. It only works when `DEV_CLOCK=true` (on in docker-compose, off in production). The offset is stored in the DB, so both servers agree, and it survives restarts.

## 7. Variants: all four, switchable in Admin → Settings

Each grievance **snapshots the settings at creation**, so flipping a switch never rewrites existing deadlines (the same idea as the routing snapshot).

| Variant | Default | Behaviour |
|---|---|---|
| **A**: big claims skip L1 | ON | `amount > ₹25,00,000` (configurable) → starts at **L2** with a 5-day deadline and no L1 acknowledgement step. |
| **B**: working hours | **OFF** (the panel scenario uses days) | Office hours 09:30–18:00 IST on working days. 1 working day = 8.5 working hours, so acknowledge = 17 h, resolve = 59.5 h, L2/L3 = 42.5 h. The pause is counted in working minutes. Same calculator API, different unit. |
| **C**: reopen once | ON | The 1st reopen returns to the officer who resolved it, with a fresh deadline for that level. The **2nd dispute** goes straight to **L3 with 3 working days**. |
| **D**: leave and alternates | ON | When assigning (creation or escalation), if the officer is on leave that day, the grievance goes to their **alternate**. The history shows "Intended: X (on leave) → Assigned: Y". |

## 8. Assumptions (unclear points in the brief)

1. Deadline = end of day (23:59:59 IST) on the N-th working day **after** the start day. The start day itself is day 0.
2. "After 18:00" means 18:00:00 or later. Submissions on a non-working day also start from the next working day.
3. A missed L1 **acknowledgement** escalates as well, not only a missed resolution.
4. L2 and L3 have only a resolve deadline (5 days), with no separate acknowledgement step.
5. The new level's deadline counts from the moment the previous deadline expired (deterministic, restart-proof).
6. "Breached" is a flag plus an escalation-history row. The grievance stays open with the L3 officer. A reopen clears `breached` and starts a new cycle.
7. The 10-day reopen window and the 10-day auto-close are both **working** days.
8. A reopen (variant C off, or the first reopen) goes back to the level that resolved it, with that level's full resolve SLA, counted from the reopen time. With C off, reopens are unlimited within the 10-day window. Each reopen starts a new `cycle`, so escalation uniqueness is per cycle.
9. The panel's Monday holiday is seeded: **Mon 14 Dec 2026, "Demo holiday"**. Real gazetted holidays for 2026–27 (Christmas, Republic Day, Holi, Independence Day, Gandhi Jayanti, Diwali, …) are seeded too. Admin can add or remove holidays at any time, and deadlines follow (§6.1).
12. Variants A, C and D only change behaviour when triggered (amount > ₹25 lakh, a 2nd reopen, or an officer on leave). The seeded L1 officers for the demo package are **not** on leave on demo dates, so the base scenario is unaffected. A separate seeded officer is on leave, to demo D.
13. The test clock can jump forward and also backward (reset), but escalations already written are never undone. History is history.
10. Attachments are stored in Postgres (see decision 11), so both server copies see the same files. Limited to 10 MB each and to PDF, images, docx and xlsx.
11. The other-company check returns 404 (no existence leak). The internal-notes check returns 403.

## 9. Build plan (4 hours)

| Time | Work |
|---|---|
| 0:00–0:20 | This doc, approval, repo skeleton, docker-compose |
| 0:20–1:30 | Migrations + seed, **calendar + tests**, clock, routing snapshot, **worker + concurrency test** |
| 1:30–2:45 | Auth, API (role guards, serializers, privacy tests), React screens, notifications, audit, dashboard |
| 2:45–3:15 | Variants D → A → C → B, duplicates |
| 3:15–4:00 | README, rehearse the panel scenario, slide outline and video script |

## 10. Demo logins (seeded)

All passwords: `Rodic@123`. On the login page, clicking a demo account signs you in straight away. A new contractor can also use **Create account**: see decision 16.

- Contractors: `contractor@sahyadri.in` (Rohan Deshmukh, Sahyadri Roadways: PKG-01 and PKG-02), `contractor@narmada.in` (Priya Patel, Narmada Infra: PKG-03).
- Level 1: `pe1@demo.in` (Amit Kulkarni, PKG-01), `pe2@demo.in` (Sneha Joshi, PKG-02, on leave 7–31 Dec 2026, covered by `pe-alt@demo.in`), `pe3@demo.in` (Vikram Rao, PKG-03).
- Level 2: `pd1@demo.in` (Rajesh Iyer), `pd2@demo.in` (Meera Nair). Level 3: `ce@demo.in` (S. K. Bhatia).
- Admin: `admin@demo.in`.

The seed is a dated timeline from Sep to Dec 2026, replayed through the real domain code with the worker sweeping between steps. Every closed, escalated and breached example in the sample data was produced by the same rules the panel will test.

## 11. Decision log

| # | Decision | Why |
|---|---|---|
| 1 | Node + Express + Postgres + React (Option 1) | The best fit for the "exactly once even with 2 servers" requirement |
| 2 | Build all 4 variants as switches | Shows flexibility. The panel can toggle them live. |
| 3 | Settings snapshot per grievance | Same principle as the routing snapshot: changes never rewrite history |
| 4 | Two API containers in compose | Proves the concurrency guarantee instead of only claiming it |
| 5 | Internal notes in a separate table | Privacy is enforced by structure, not by remembering to filter |
| 6 | Deadlines are stored as inputs and recomputed when holidays change | The reviewer caught that a holiday added after submission would otherwise be ignored |
| 7 | Worker sweeps on boot and after every clock jump | The panel never waits for a timer tick |
| 8 | L3 miss writes its own `BREACHED` escalation row | "Exactly one per level" is visible in the history, including the last step |
| 10 | Each deadline is stored as inputs: anchor time + rule (START = 18:00 / next-working-day rule, EXACT = that day is day 0) + length + paused | Escalation anchors on the missed deadline with EXACT, so L2 gets exactly 5 days after the miss; recomputing on holiday change is then trivial |
| 9 | Day 0 = the submission day (if before 18:00 on a working day) | The everyday meaning of "within N days"; shown as a breakdown on screen |
| 11 | Attachments stored in Postgres (bytea), not on disk | Two API copies need the same files; one database is the only shared thing |
| 12 | Breach rate = share of grievances an officer held that escalated away from them | Counts each officer once per grievance; easy to explain on the dashboard |
| 13 | Seed replays a dated timeline through the domain code | Sample data can never contradict the rules |
| 14 | nginx round-robins between api1 and api2 | Every click in the demo may land on either server, which is the real test of statelessness |
| 15 | Variant B (hours) is off by default | The panel scenario is written in days; switch it on to demo hours |
| 16 | Contractors can create their own account, but only for a **new** company | Anyone can register, so letting them join an existing company by name would let a stranger read that company's grievances. The new company sees no packages until an admin links it under Admin → Packages, and the admins get a notification (in-app and email) when someone registers. Staff of an existing company, and all officers, are added by the admin. |
| 17 | nginx keeps one shared round-robin counter (`zone`) | Without it each nginx worker starts at api1, so short connections almost never reached api2 and the two-server demo was not really using both |
| 18 | On phones, tables become stacked cards; the deadline shows before the conversation | One markup for both sizes (CSS reads each cell's `data-label`), so desktop and phone cannot drift apart. On a phone the first question is "how late is it, and who has it?" |

## 12. Video script and slide outline

- Video script (3–5 min, plain spoken language): [`docs/video-script.md`](docs/video-script.md)
- Slides (11 slides): [`docs/slides.pptx`](docs/slides.pptx), outline in [`docs/slides-outline.md`](docs/slides-outline.md)
