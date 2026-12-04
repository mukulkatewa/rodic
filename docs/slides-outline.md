# Slide outline (docs/slides.pptx, 12 slides)

The order follows the brief's "What we look for": the problem, proof that every requirement is covered, the stack and why, architecture and data model, the hard requirement (the four panel steps, with screenshots from a real run), security and robustness, the variant, UX, then tests, assumptions and trade-offs. Each slide has an action title that states its point, and speaker notes saying what to say.

| # | Slide | Marking point it answers |
|---|---|---|
| 1 | **Contractor grievances, tracked to closure on a fixed clock.** Name, live link, repo. | |
| 2 | **Who uses it, and the one promise it makes.** The promise, plus the four roles: contractor, Package Engineer, Project Director and Chief Engineer, admin. | Understanding the problem |
| 3 | **Everything the brief asked for is built and proven.** All 10 core requirements, the stretch goals and the variants, each with where it is proven. | Hard requirement works; completeness |
| 4 | **Why this stack.** A table of layer, choice and reason. | "Explain why you chose your stack" |
| 5 | **Stateless servers, one database as the source of truth.** Browser, nginx, api1 and api2, Postgres; one calculator, derived deadlines, one transaction per change; how it runs on Render. | Architecture |
| 6 | **Data model: a grievance stores the inputs of its deadline.** Rule tables, the grievance, activity tables, audit log and the status flow. | Data model |
| 7 | **Working days, counted in the open.** Real screenshots: Fri 11 Dec 17:00 with Mon 14 a holiday (acknowledge by Wed 16, resolve by Tue 22); a 2-day pause moves it to 24 Dec. | Hard requirement (panel steps 1 and 2) |
| 8 | **Escalation happens exactly once, even across restarts.** L1 → L2 → L3 → Breached; row lock, unique rule, restart-safe; real screenshot showing api1 and api2 taking turns. | Hard requirement (panel step 3) |
| 9 | **Security and robustness.** 404 and 403 for another company's contractor, and the hardening list. | Security and robustness (panel step 4) |
| 10 | **All four variants are built, each a switch.** A, B, C, D, the settings screen, and a blank to fill in your assigned variant. | Your variant |
| 11 | **Built for the people who use it.** Dashboard and phone screenshots, the kilometre stone, sign-up, plain language, stretch goals. | UX for real users |
| 12 | **Tests, assumptions and trade-offs.** 159 tests by area, the key assumptions, the known trade-offs and next steps, links. | Tests and code quality; communication; the live change (in the notes) |

Before presenting, write your assigned variant on slide 10.

The spoken script for the screen recording is in `video-script.md`.
