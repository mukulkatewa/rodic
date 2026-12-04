# Video script (about 4 minutes)

Speak slowly. Each block says what is on screen, then what you say. The words are only a guide, so use your own.

---

## 0:00 – 0:25 · Hello, and the problem

**Screen:** login page.

> Hi, I'm Mukul. This is my submission for Rodic's Assignment 2: a grievance portal for contractors.
>
> Here's the problem. A contractor builds a highway. Their bill isn't paid, or nobody comes to inspect their work, or the land isn't handed over. Today that complaint goes into an email and sits there. Nobody owns it, and nobody knows how late it is.
>
> This portal fixes that. Every complaint gets an owner and a deadline counted in working days. If the officer misses the deadline, it moves up to their boss automatically. Nobody has to chase it.

## 0:25 – 1:05 · Raising a grievance

**Screen:** sign in as the Sahyadri contractor and click *Raise a grievance*.

> I'm signed in as a contractor. I pick the package, the stretch of road, and the category: payment delay. I write what happened and attach the bill.
>
> If I write something very similar to a complaint I raised last week, the portal warns me first. I can open the old one or link the new one to it. That stops duplicates.
>
> I press submit. The grievance gets a number, and on the right you can see the deadline. I call this card the kilometre stone, like the stones on the side of a highway. It shows how many working days are left.

## 1:05 – 1:55 · How the deadline is counted

**Screen:** test clock set to **Fri 11 Dec, 17:00**. Raise one, then open *How this deadline was counted*.

> This is the part I spent the most time on. Working days means no Sundays, no second or fourth Saturdays, and no holidays. Anything raised after 6 pm counts from the next working day.
>
> To test that, I use the admin's test clock. I set the time to Friday the 11th at 5 pm. Monday the 14th is a holiday.
>
> I raise a grievance. The acknowledge deadline is Wednesday the 16th, and the resolve deadline is Tuesday the 22nd. When I open the breakdown, every single day is listed: Saturday skipped, Sunday skipped, Monday skipped as a holiday, and then day 1, day 2 and so on. Nothing is hidden.

## 1:55 – 2:30 · Pausing the clock

**Screen:** as `pe1`: Acknowledge, then *Ask for information*. Move the clock to Friday. As the contractor: Reply.

> Now I'm the officer. I acknowledge it, and I ask the contractor for more documents. The status becomes *Awaiting contractor*, and the stone goes grey. The officer's clock is paused, because now we're waiting on the contractor, not the officer.
>
> Two working days later the contractor replies. The deadline moves from the 22nd to the 24th, exactly two days. Both dates are shown: the original deadline and the current one.

## 2:30 – 3:15 · Escalation, exactly once

**Screen:** jump to 26 Dec, then run `docker compose restart api1 api2` in a terminal, then jump to 2 Jan and 8 Jan. Open the Escalations panel.

> Now nobody acts on it. I jump past the deadline, and it moves to Level 2, the Project Director, with a new five-day deadline.
>
> Here's something important. I'm running two copies of the server on purpose. Now I restart both of them and jump again. It goes to Level 3, then it's marked Breached. I jump once more and nothing new happens.
>
> Look at the escalations list: exactly one row per level, and it even shows which server did each one. Two things make this safe. First, a server locks the row while it works on it, so the other server skips it. Second, the database has a rule that allows only one escalation per level. Even if the code had a bug, the database would refuse a duplicate.

## 3:15 – 3:45 · Privacy

**Screen:** officer view with internal notes, then contractor view of the same grievance, then the terminal with two curl calls returning 404 and 403.

> Officers can write internal notes. On the officer's screen, here they are. On the contractor's screen, they simply don't exist.
>
> And it isn't only hidden on screen. I call the API directly as the other contractor company. Asking for this grievance gives *not found*. Asking for its internal notes gives *forbidden*. Internal notes are kept in a separate table, and the contractor's data is built from an allow-list, so there's no field to forget to hide.

## 3:45 – 4:15 · Dashboard, admin, variants

**Screen:** dashboard, then Admin → Rules and variants, Holidays, Audit trail.

> The dashboard shows open grievances by level, how old they are, and which officers miss deadlines most often.
>
> The admin manages routing, holidays and leave. I built all four variants, and you can switch each one here. Big claims start at Level 2. Deadlines can be counted in office hours. A second dispute goes straight to the Chief Engineer. And if an officer is on leave, the grievance goes to their alternate. A grievance always keeps the rules it was raised under.
>
> Every change is in the audit trail: who, what, the old value, the new value, and when.

## 4:15 – 4:35 · Wrap up

**Screen:** README, the test run (`docker compose --profile test run --rm api-test`, all green).

> It starts with one command, `docker compose up`. There are more than 150 automated tests, and the exact panel scenario is one of them. It's also live at rodic-grievance.onrender.com, and the README covers how to run it, the design and my assumptions.
>
> Thank you for watching.
