# Contractor Grievance Redressal Portal

Rodic full-stack case study, **Assignment 2**. Contractors on a road project raise grievances (an unpaid bill, an RFI nobody inspected, land not handed over). Officers must act within a fixed number of **working days** at each level. If they don't, the grievance **escalates to a more senior officer by itself**. Every change is audited and notified.

All four variants (A, B, C, D) are built, and each can be switched on or off in the app.

**Live demo:** https://rodic-grievance.onrender.com (free plan, so the first visit after a quiet spell takes about 30 seconds while it wakes up).

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/mukulkatewa/rodic)

The button reads `render.yaml`. It creates one web service (the API, which also serves the web app) and a free Postgres 16, and loads the sample data with the test clock on. The free plan runs one server copy and sleeps when idle. On waking, the escalation worker sweeps straight away, so no deadline is missed while it slept.

---

## Run it (one command)

```bash
docker compose up --build
```

Open **http://localhost:8080**. Sample data loads on first start.

All demo accounts use the password `Rodic@123`. On the login page, click any demo account to sign in at once, or type an email and password.

A new contractor can click **Create account**. This registers a *new* company; an admin then links it to its package under **Admin → Packages** (the admins are notified). Joining an existing company is refused, so no stranger can read another contractor's grievances.

| Who | Email | What they see |
|---|---|---|
| Contractor (Sahyadri Roadways) | `contractor@sahyadri.in` | Own company's grievances only |
| Contractor (Narmada Infra) | `contractor@narmada.in` | Own company's grievances only (the "other company" in the panel test) |
| Level 1: Package Engineer, PKG-01 | `pe1@demo.in` | Their queue, internal notes |
| Level 1: Package Engineer, PKG-02 (on leave in Dec) | `pe2@demo.in` | Variant D demo |
| Level 2: Project Director | `pd1@demo.in` | Escalated grievances |
| Level 3: Chief Engineer | `ce@demo.in` | Final level |
| Admin | `admin@demo.in` | Test clock, routing, holidays, leave, users, variants, audit, outbox |

Run the tests (the API has 150+ tests and needs the database container):

```bash
docker compose --profile test run --rm api-test
# or locally: docker compose up -d db && cd api && npm ci && npm test
```

Reset to fresh sample data: `docker compose down -v && docker compose up --build`, or in the app: **Admin → Test clock → Reset demo data** (dev mode only; works on the live site too).

---

## The panel scenario, step by step

1. Sign in as **admin**, open **Test clock**, and set **11 Dec 2026, 17:00**. That is a Friday. Monday 14 Dec is already in the holiday list, and Saturday 12 Dec is a 2nd Saturday.
2. Sign in as **contractor@sahyadri.in** and raise a grievance on **PKG-01**.
   - **Acknowledge by: Wed 16 Dec** (Tue 15 = day 1, Wed 16 = day 2).
   - **Resolve by: Tue 22 Dec.** Sat 19 is a 3rd Saturday, which is a working day.
   - Open *How this deadline was counted* to see every skipped day.
3. As **pe1@demo.in**: set the clock to Tue 15 and **Acknowledge**. Then set Wed 16 and **Ask for information**. The stone turns grey: *Clock paused*.
4. Set the clock to **Fri 18 Dec**. As the contractor, **Reply**. Original deadline: Tue 22. **Current deadline: Thu 24, moved by exactly 2.**
5. Jump to **26 Dec**. It escalates to **Level 2** (new deadline Fri 1 Jan; Christmas and the 4th Saturday are skipped).
6. **Restart the servers**: `docker compose restart api1 api2`.
7. Jump to **2 Jan** (Level 3, due Thu 7 Jan), then **8 Jan** (**Breached**). Jump again: nothing more happens. The *Escalations* panel shows exactly one row per level, and which server processed it.
8. As the other contractor, call the API directly with your token:
   ```bash
   TOKEN=$(curl -s localhost:8080/api/auth/login -H 'content-type: application/json' \
     -d '{"email":"contractor@narmada.in","password":"Rodic@123"}' | sed 's/.*"token":"\([^"]*\)".*/\1/')
   curl -i localhost:8080/api/grievances/<id> -H "Authorization: Bearer $TOKEN"                 # 404
   curl -i localhost:8080/api/grievances/<id>/internal-notes -H "Authorization: Bearer $TOKEN"  # 403
   ```

The same scenario is an automated test: `api/test/panel-scenario.test.ts`.

---

## Stack and why

| Layer | Choice | Why |
|---|---|---|
| Backend | Node.js 22, TypeScript, Express 5 | Node was required. TypeScript catches date and status mistakes at compile time. Express 5 forwards async errors on its own. |
| Database | PostgreSQL 16 (+ `pg_trgm`) | Row locks with `SKIP LOCKED`, unique constraints and transactions make "escalate exactly once" provable. Trigram similarity powers duplicate detection. |
| Data access | `pg` with plain SQL migrations | Locking and transactions are visible in the code, not hidden behind an ORM. |
| Dates | Luxon, everything in `Asia/Kolkata` | Correct IST maths whatever the server's time zone. |
| Frontend | React 19, Vite, Tailwind 4, TanStack Query, Recharts | Fast to build a clean, consistent UI. Screens refresh in the background so escalations show up without a reload. |
| Auth | JWT (8 h) + bcrypt, role checks per route | Stateless, so it works across two server copies. |
| Tests | Vitest + Supertest against a real Postgres | The tricky rules are tested against the real database, not mocks. |
| Run | Docker Compose: `db`, `api1`, `api2`, `web` (nginx) | **Two API copies on purpose**, to prove escalation is never duplicated. |

---

## Architecture

```
 Browser (React)
       │ /api
       ▼
 nginx (web) ── round-robin ──►  api1  (Express + escalation worker)
                             └─► api2  (Express + escalation worker)
                                          │
                                          ▼
                                   PostgreSQL ── the only source of truth:
                                   data, deadlines, test-clock offset, outbox, audit
```

- **Stateless servers.** No timer, deadline or clock lives in memory. A restart loses nothing.
- **One calculator.** All working-day and working-hour maths is in `api/src/sla/calendar.ts` (pure functions, about 40 tests). Nothing else does date arithmetic.
- **Deadlines are derived.** Each grievance stores the *inputs*: anchor time, rule (`START` = 18:00 rule / `EXACT` = from a missed deadline), length, and paused units. Deadlines are computed from these, so when an admin adds a holiday, every open deadline is recalculated and audited.
- **The escalation worker** runs in every API copy, immediately on boot, every 5 seconds, and immediately after a test-clock change:
  1. `SELECT … FOR UPDATE SKIP LOCKED` claims overdue rows. A second server skips rows the first one holds.
  2. `INSERT INTO escalations … ON CONFLICT (grievance_id, cycle, from_level) DO NOTHING`. The **database itself** refuses a second escalation for the same level.
  3. The new level's deadline counts from the moment the **old deadline expired**, not from when the worker noticed. A server that was down for a week catches up with exactly the dates it would have produced had it been running.
- **Every change** goes through one helper that writes the change, the **audit rows** (who, field, old, new, app time and real time) and the **outbox** (EMAIL + IN_APP) in **one transaction**.
- **Privacy by structure.** Internal notes live in their own table, and contractor responses are built from a whitelist. Another company's grievance returns **404**, so you can't learn that it exists. Internal-note routes return **403** to contractors before anything is loaded. Attachments carry `PUBLIC`/`INTERNAL` visibility and are stored in Postgres, so both server copies see the same files.

Code map:
```
api/src/sla/        calendar.ts (the calculator), deadlines.ts, clock.ts (test clock)
api/src/domain/     grievances.ts (status machine), escalation.ts (worker), routing.ts (snapshot + leave),
                    holidays.ts, duplicates.ts, dashboard.ts, events.ts (audit + outbox), settings.ts
api/src/http/       app.ts, auth.ts, views.ts (role-aware responses), routes/*
api/test/           calendar, deadlines, transitions, escalation (incl. 3 concurrent servers), privacy,
                    holidays, dashboard, admin, seed, panel-scenario
web/src/            pages/*, components/Milestone.tsx (the deadline "kilometre stone"), AppShell.tsx
```

---

## Data model

| Table | Purpose |
|---|---|
| `companies`, `users` | Contractor companies and the client; users with role `CONTRACTOR` / `OFFICER` (level 1–3) / `ADMIN` |
| `packages` | One contract (a stretch of road, chainage from/to), one contractor |
| `routing_rules` | (package, category, level) → officer. Edited by admin |
| `grievance_routing` | **Snapshot** of the routing at creation. Admin edits never change it |
| `assignments` | Who actually held it at each level: intended vs actual officer (variant D) |
| `holidays`, `officer_leave`, `settings` | Holiday list; leave with alternate; variant switches + test-clock offset |
| `grievances` | Status, level, deadline inputs (anchor, rule, length, paused), derived deadlines (ack, original, current), cycle, reopen count, breached, rules snapshot |
| `escalations` | One row per escalation step. `UNIQUE (grievance_id, cycle, from_level)` |
| `messages` | Conversation visible to the contractor |
| `internal_notes` | Officers only (separate table) |
| `attachments` | Files with `PUBLIC` / `INTERNAL` visibility, stored in Postgres |
| `notifications` | Outbox: EMAIL and IN_APP rows |
| `audit_log` | Who, entity, action, field, old value, new value, app time, real time |

Status flow: `SUBMITTED → ACKNOWLEDGED → UNDER_REVIEW ⇄ AWAITING_CONTRACTOR → RESOLVED → CLOSED` (accepted, or automatically after 10 working days) or `REOPENED` (disputed within 10 working days), plus a `breached` flag after Level 3.

---

## Variants (Admin → Rules and variants)

| | Rule | Default |
|---|---|---|
| **A** | Amount over ₹25 lakh (threshold editable) skips Level 1 and starts at Level 2 with 5 working days | On |
| **B** | SLA counted in working hours, 09:30–18:00 (1 working day = 8.5 h) | Off, so the panel's day-based scenario works as written |
| **C** | The first dispute returns to the resolving officer. The **second dispute goes straight to Level 3 with 3 working days** | On |
| **D** | Officer on leave → the grievance goes to their named alternate, and the history shows both names | On (`pe2` is on leave 7–31 Dec, `pe-alt` covers) |

Each grievance **keeps the rules in force when it was raised**, so flipping a switch never rewrites existing deadlines. This follows the same principle as the routing snapshot.

Stretch goals done: acknowledgement **letter as PDF**, contractor **satisfaction rating** at closure, **Excel export** of the register (role-scoped; never includes internal notes).

---

## Assumptions

1. **Deadline = end of the N-th working day after day zero** (23:59:59 IST). Day zero is the submission day if it is a working day and the time is before 18:00; otherwise the next working day. This is the everyday meaning of "within 2 days": raised Monday, due by end of Wednesday.
2. At or after 18:00 counts from the next working day. So does a submission on a Sunday, a 2nd or 4th Saturday, or a holiday.
3. Both the Level 1 acknowledge (2 days) and resolve (7 days) deadlines count from the same day zero. **A missed acknowledgement escalates too.**
4. Levels 2 and 3 have a single 5-day resolve deadline, with no separate acknowledgement deadline.
5. **Pause:** working days by IST date from the pause day (included) to the reply day (excluded). Pausing on Wednesday and replying on Friday gives 2; pausing and replying the same day gives 0. The officer can also withdraw the request, with the same maths. Information can only be requested after acknowledging, so the acknowledgement clock is never paused.
6. **Escalation:** the next level's deadline counts from the moment the previous deadline expired, so the result doesn't depend on when the worker ran.
7. **Breached** is a flag plus a final escalation row. The grievance stays open with the Chief Engineer, who can still resolve it. A reopen clears it and starts a new cycle.
8. The 10-day dispute window and the 10-day auto-close are both working days.
9. A reopen goes back to the level that resolved it, with that level's full deadline. Without variant C, reopens are unlimited within the window.
10. Adding or removing a holiday recalculates open deadlines. Escalations that already happened are never undone.
11. The test clock can move back as well as forward, but history is never rewritten.
12. Variant D: one hop only. If the alternate is also on leave, the routed officer keeps it, so it is never orphaned.
13. Duplicates: same company, package and category, subject trigram similarity ≥ 0.4, raised in the last 30 days. The contractor can open the earlier one, raise the new one linked to it, or raise it anyway.
14. Officers see grievances routed to them at any level (or handed to them as an alternate). Only the officer currently holding a grievance, or an admin, can act on it.
15. Attachments: PDF, PNG, JPG, DOCX, XLSX; at most 5 files of 10 MB each.
16. Self-registration is for contractor companies only, and always creates a new company. Officers and extra staff of an existing company are added by the admin.

More detail, the reasoning behind each decision, and the decision log are in [`project.md`](project.md).
