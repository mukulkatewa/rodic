# Video script: live demo on Render (about 4 minutes)

Everything is shown on the live site, **https://rodic-grievance.onrender.com**. Speak slowly and naturally. Each part says what to show, then what to say. The words are a guide, so put them in your own way.

## Before you record (10 minutes)

1. **Wake the site.** Open the link a minute early: the free plan sleeps when idle, and the first visit takes about 30 seconds.
2. **Start clean.** Sign in as *Grievance Cell* (admin), open **Test clock**, click **Reset demo data** and confirm. This puts back the original sample data and real time.
3. **Use two browser windows, side by side:**
   - **Window A** (normal): signed in as the admin, open on **Test clock**.
   - **Window B** (incognito): for the contractor and the officer. Switch with **Sign out** at the bottom left, then one click on a demo account.
4. **Open a second tab with the Render dashboard** on the `rodic-grievance` service. You'll restart the server from there in Part 5. Find **Restart service** (under the *Manual Deploy* menu, top right) before you record.
5. **Have a terminal ready** with the commands from Part 6.

## After you record

Window A → **Test clock** → **Reset demo data**, so the panel finds a clean demo.

---

## Part 1 (0:00 – 0:20) · The problem

**Show:** the login page of the live site.

> Hi, I'm Mukul, and this is my submission for Rodic's Assignment 2: a grievance portal for road contractors. It's live at rodic-grievance.onrender.com.
>
> Today, when a contractor's bill is unpaid or their work isn't inspected, the complaint goes into an email and gets lost. Nobody owns it, and nobody knows how late it is. In this portal, every complaint gets an owner and a deadline, and if the deadline is missed, it moves up to a senior officer on its own.

## Part 2 (0:20 – 0:45) · Signing in and raising a grievance

**Show:** Window A: set the test clock to **Fri 11 Dec 2026, 17:00** (type it in *Set an exact time*, click *Set time*). Window B: click *Rohan Deshmukh*, then *Raise a grievance*. Package **PKG-01**, category **Payment delay**, a subject, a description and a bill number. Click *Raise grievance*.

> There's a normal email and password login, and a new contractor company can create its own account. For the demo, one click signs me in as a contractor.
>
> I pick my package, which is my stretch of road, and the category, payment delay. I describe the problem and add the bill number. If I raise something very similar to a recent complaint, the portal warns me and offers to link it instead.

## Part 3 (0:45 – 1:25) · How the deadline is counted

**Show:** the new grievance page. Point at the deadline card, then open *How this deadline was counted*. **Note the number in the address bar** (for Part 6).

> This is the hardest part. Deadlines are counted in working days: no Sundays, no second or fourth Saturdays, and no holidays from the holiday list. Anything raised after 6 pm counts from the next working day.
>
> Using the admin's test clock, I raised this on Friday the 11th at 5 pm, and Monday the 14th is a holiday. So the officer must acknowledge by Wednesday the 16th and resolve by Tuesday the 22nd. The breakdown lists every day: Saturday skipped, Sunday skipped, Monday skipped as a holiday. Nothing is hidden.

## Part 4 (1:25 – 1:55) · Pausing the clock

**Show:** Window A: clock to **Tue 15 Dec, 10:00**. Window B: sign out, click *Amit Kulkarni*, open the grievance, click **Acknowledge**. Window A: clock to **Wed 16 Dec, 10:00**. Window B: **Ask for information**. Window A: clock to **Fri 18 Dec, 10:00**. Window B: sign out, *Rohan Deshmukh*, open it, **Reply**.

> Now I'm the officer. I acknowledge it and ask the contractor for documents. The status becomes *Awaiting contractor*, and the clock pauses, because now we're waiting on the contractor, not the officer.
>
> Two working days later, the contractor replies. The deadline moves from the 22nd to the 24th, exactly two days. The screen shows both the original and the current deadline.

## Part 5 (1:55 – 2:45) · Escalation, exactly once, even after a restart

**Show:** Window A: clock to **Sat 26 Dec, 10:00**. Window B: the grievance now sits at Level 2. Then, in the Render tab, **Restart service** and wait until it's back. Window A: clock to **Sat 2 Jan 2027**, then **Fri 8 Jan 2027**, then once more to **Fri 15 Jan 2027**. Window B: open the grievance and show the **Escalations** panel and the history.

> Now nobody acts. I jump past the deadline, and it has moved to Level 2, the Project Director, with a new five-day deadline. Nobody had to open the app; a background worker checks every few seconds.
>
> Now I restart the server on Render. Nothing is kept in memory, so nothing is lost. I jump again: it goes to Level 3, the Chief Engineer, and then it's marked Breached. One more jump, and nothing new happens.
>
> The escalations list has exactly one row per level. Two things make that safe: a server locks a grievance while it works on it, so a second server skips it, and the database itself allows only one escalation per level. The live site runs one server, but locally I run two at once, and an automated test makes three servers race. There's still exactly one escalation.

## Part 6 (2:45 – 3:15) · Privacy

**Show:** Window B: sign out, *Amit Kulkarni*, open the grievance, add an internal note. Sign out, *Rohan Deshmukh*: the same grievance has no internal notes. Then the terminal (below), as the **Narmada** contractor: `404`, then `403`.

> Officers can add internal notes and files. The officer sees them here; on the contractor's screen, they simply don't exist.
>
> And it isn't just hidden on the screen. I call the live API directly as a different contractor company. Asking for this grievance gives *not found*, so they can't even tell it exists. Asking for its internal notes gives *forbidden*. Internal notes live in a separate table, so they can't slip into a screen, the API or the Excel export.

Terminal commands (replace `<id>` with the number from the address bar):

```bash
TOKEN=$(curl -s https://rodic-grievance.onrender.com/api/auth/login -H 'content-type: application/json' -d '{"email":"contractor@narmada.in","password":"Rodic@123"}' | sed 's/.*"token":"\([^"]*\)".*/\1/')
curl -i https://rodic-grievance.onrender.com/api/grievances/<id> -H "Authorization: Bearer $TOKEN"
curl -i https://rodic-grievance.onrender.com/api/grievances/<id>/internal-notes -H "Authorization: Bearer $TOKEN"
```

## Part 7 (3:15 – 3:45) · Dashboard, admin and variants

**Show:** Window A: **Dashboard**, then **Rules and variants**, then **Audit trail**.

> The dashboard shows open grievances by level and category, how old they are, which officers miss deadlines, and the average time to resolve.
>
> The admin manages users, packages, the routing table, holidays and leave. I built all four variants, each with a switch: big claims start at Level 2, deadlines in office hours, a second dispute goes straight to the Chief Engineer, and leave hands work to an alternate. Every change lands in the audit trail: who, what, the old value, the new value, and when.

## Part 8 (3:45 – 4:05) · Wrap up

**Show:** the GitHub README, then the live site in a phone-sized window (browser dev tools, phone view).

> The code is on GitHub with a README covering how to run it, the design, the data model and my assumptions. Locally it starts with one command, docker compose up, with sample data. Over a hundred and fifty automated tests run on a real database, including this exact panel scenario. And it works on a phone too.
>
> Thank you for watching.
