# Slide outline (docs/slides.pptx, 12 slides)

The order follows the brief's "What we look for": the problem, the stack and why, architecture and data model, the hard requirement, security and robustness, the variant, UX, then tests and the live change. Each slide has speaker notes saying what to say.

| # | Slide | Marking point it answers |
|---|---|---|
| 1 | **Contractor grievances, tracked to closure on a fixed clock.** Name, repo, live link. | |
| 2 | **Today a complaint sits in an email with no owner.** Who has it, how late is it, what if nobody acts. | Understanding the problem |
| 3 | **Why this stack.** Node + TypeScript, PostgreSQL, plain SQL, Luxon (IST), React, tests on real Postgres. | "Explain why you chose your stack" |
| 4 | **Stateless servers, one database as the source of truth.** Browser, nginx, api1 and api2, Postgres; how it runs on Render. | Architecture |
| 5 | **Data model: deadlines stored as inputs, not dates.** The tables in five groups, and the status flow. | Data model |
| 6 | **Raised Friday at 5 pm, with Monday a holiday.** Day by day: acknowledge by Wed 16, resolve by Tue 22. | The hard requirement (panel step 1) |
| 7 | **Waiting for the contractor stops the officer's clock.** 22 → 24 Dec, and how the pause is counted. | The hard requirement (panel step 2) |
| 8 | **Escalation happens exactly once, even with two servers.** L1 → L2 → L3 → Breached; row lock, unique rule, restart-safe worker. | The hard requirement (panel step 3) |
| 9 | **Security and robustness.** 404 / 403 / 404, plus hashing, throttling, validation, upload limits, one transaction per change. | Security and robustness (panel step 4) |
| 10 | **All four variants built, each a switch in Admin.** A, B, C, D. | Your variant |
| 11 | **Built for the people who use it.** Kilometre stone, phone layout, sign-up and one-click demo, plain language, stretch goals. | UX for real users |
| 12 | **Proven by tests, ready for a live change.** 150+ tests; where each rule lives in the code. | Tests and code quality; the live change |

The spoken script for the screen recording is in `video-script.md`.
