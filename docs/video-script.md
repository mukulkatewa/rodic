# Video script (about 4 minutes)

Speak slowly and naturally. Each part says what to show, then what to say. The words are a guide, so put them in your own way.

**Before you record**
- Start fresh: `docker compose down -v && docker compose up --build`, then open http://localhost:8080.
- Keep a terminal open next to the browser, for the restart and the two API calls.
- Note the id of the grievance you raise in Part 3 (it's in the address bar). You need it in Part 6.

---

## Part 1 (0:00 – 0:20) · The problem

**Show:** the login page.

> Hi, I'm Mukul, and this is my submission for Rodic's Assignment 2: a grievance portal for road contractors.
>
> Today, when a contractor's bill is unpaid or their work isn't inspected, the complaint goes into an email and gets lost. Nobody owns it, and nobody knows how late it is. In this portal, every complaint gets an owner and a deadline. If the deadline is missed, it moves up to a senior officer on its own.

## Part 2 (0:20 – 0:45) · Raising a grievance

**Show:** click the *Rohan Deshmukh* demo account, then *Raise a grievance*, and fill in the form.

> There's a normal email and password login, and a new contractor can create an account. For the demo, one click signs me in as a contractor.
>
> I pick my package, which is my stretch of road, and a category, like payment delay. I describe the problem, add the bill number and attach the bill. If I raise something similar to a recent complaint, the portal warns me and lets me link to it instead.

## Part 3 (0:45 – 1:25) · How the deadline is counted

**Show:** as admin, set the test clock to **Fri 11 Dec 2026, 17:00**. As the contractor, raise a grievance on PKG-01. Open *How this deadline was counted*.

> This is the hardest part. Deadlines are in working days: no Sundays, no second or fourth Saturdays, and no holidays. Anything raised after 6 pm counts from the next working day.
>
> The admin has a test clock, so I set it to Friday the 11th at 5 pm. Monday the 14th is a holiday. I raise the grievance. The officer must acknowledge by Wednesday the 16th and resolve it by Tuesday the 22nd. The breakdown shows every day: Saturday skipped, Sunday skipped, Monday skipped as a holiday. Nothing is hidden.

## Part 4 (1:25 – 1:55) · Pausing the clock

**Show:** set the clock to Tue 15 Dec. As `pe1`, *Acknowledge*. Set Wed 16 Dec, then *Ask for information*. Set Fri 18 Dec. As the contractor, *Reply*.

> Now I'm the officer. I acknowledge it and ask the contractor for documents. The status becomes *Awaiting contractor*, and the clock pauses, because now we're waiting on the contractor.
>
> Two working days later the contractor replies, and the deadline moves from the 22nd to the 24th, exactly two days. The screen shows both the original and the current deadline.

## Part 5 (1:55 – 2:40) · Escalation, exactly once

**Show:** jump to 26 Dec. In the terminal, run `docker compose restart api1 api2`. Jump to 2 Jan, then 8 Jan, then once more. Open *Escalations*.

> Now nobody acts. I jump past the deadline, and it moves to Level 2, the Project Director, with a new five-day deadline. Nobody had to open the app; a background worker checks every few seconds.
>
> I'm running two copies of the server on purpose. I restart both, and jump again. It goes to Level 3, then it's marked Breached. One more jump, and nothing new happens.
>
> The escalations list has exactly one row per level, and shows which server did each one. Two things make that safe: a server locks the grievance while it works, so the other one skips it, and the database itself allows only one escalation per level.

## Part 6 (2:40 – 3:10) · Privacy

**Show:** the officer view with an internal note, then the contractor view. Then two `curl` calls as the Narmada contractor: 404 and 403.

> Officers can add internal notes and files. The officer sees them; on the contractor's screen they don't exist.
>
> And it's not just hidden on screen. Calling the API as a different contractor company, this grievance gives *not found*, so they can't even tell it exists, and its internal notes give *forbidden*. Internal notes live in a separate table, so they can't slip into a screen, the API or the Excel export.

## Part 7 (3:10 – 3:40) · Dashboard, admin and variants

**Show:** the dashboard, then Admin → *Rules and variants*, then *Audit trail*.

> The dashboard shows open grievances by level and category, how old they are, which officers miss deadlines, and average resolution time.
>
> The admin manages users, packages, routing, holidays and leave. I built all four variants, each with a switch: big claims start at Level 2, office-hour deadlines, a second dispute goes straight to the Chief Engineer, and leave hands work to an alternate. Every change is in the audit trail: who, what, old value, new value, and when.

## Part 8 (3:40 – 4:00) · Wrap up

**Show:** the test run (`docker compose --profile test run --rm api-test`, all green), then the live site.

> It starts with one command, `docker compose up`, with sample data. Over a hundred and fifty automated tests run on a real database, including the exact panel scenario. It works on a phone, and it's live at rodic-grievance.onrender.com.
>
> Thank you for watching.
