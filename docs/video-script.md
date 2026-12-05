# Video script (about 4 minutes, one browser window)

Everything happens on **https://rodic-grievance.onrender.com** in one window.
To change user: click **Sign out** (bottom left), then click a name on the login page. One click signs you in.

**The four users you will click:**
- **Grievance Cell**: the admin. Controls the test clock.
- **Rohan Deshmukh**: a contractor.
- **Amit Kulkarni**: the officer (Package Engineer).
- **Priya Patel**: a contractor from another company.

**Moving the clock:** sign in as Grievance Cell, open **Test clock**, type the date and time in *Set an exact time*, and click **Set time**.

---

## Before you record

1. Open the site and wait until the login page loads. It can take 30 seconds if the site was asleep.
2. Sign in as **Grievance Cell**, open **Test clock**, click **Reset demo data** and confirm.
3. Still on Test clock, set the time to **Fri 11 Dec 2026, 17:00**.
4. Sign out. Start recording on the login page.

---

## 1. Introduction (20 seconds)

**Screen:** login page.

> Hi, I'm Mukul. This is my project for Rodic: a portal where road contractors raise complaints, like an unpaid bill.
> Every complaint gets an officer and a deadline. If the officer misses the deadline, the complaint moves up to a senior officer automatically.

## 2. Raise a complaint (30 seconds)

**Screen:** click **Rohan Deshmukh**, then **Raise a grievance**. Pick package **PKG-01** and category **Payment delay**, then type a subject, a short description and a bill number. Click **Raise grievance**.

> I'm signed in as a contractor. New users can also create an account with an email and password.
> I choose my road package, the type of problem, and describe it. Then I submit.

## 3. The deadline (40 seconds)

**Screen:** the new grievance page. Point at the deadline box, then click **How this deadline was counted**. Note the grievance number in the address bar.

> The test clock says it's Friday the 11th at 5 pm, and Monday the 14th is a holiday.
> Deadlines count only working days: no Sundays, no 2nd or 4th Saturdays, no holidays.
> So the officer must acknowledge by Wednesday the 16th and resolve by Tuesday the 22nd.
> This list shows every day it counted and every day it skipped.

## 4. Pause the clock (50 seconds)

**Screen:**
1. Sign out. Click **Amit Kulkarni**. Open the grievance. Click **Acknowledge**.
2. Sign out. Click **Grievance Cell**. Set the clock to **Wed 16 Dec, 10:00**.
3. Sign out. Click **Amit Kulkarni**. Open the grievance. Add an **internal note**, for example "Check with accounts". Then click **Ask for information**.
4. Sign out. Click **Grievance Cell**. Set the clock to **Fri 18 Dec, 10:00**.
5. Sign out. Click **Rohan Deshmukh**. Open the grievance and **Reply**. Point at the deadline box.

> Now I'm the officer. I acknowledge the complaint, and I add a private note that only officers can see.
> Then I ask the contractor for a document. While we wait for the contractor, the officer's clock stops.
> The contractor replies two working days later. The deadline moves from the 22nd to the 24th: exactly two days.
> Both the old and the new deadline are shown.
> Also, as the contractor, I can't see the officer's private note.

## 5. Automatic escalation (50 seconds)

**Screen:**
1. Sign out. Click **Grievance Cell**. Set the clock to **Sat 26 Dec, 10:00**.
2. Open **Grievances** and open this grievance. It is now at **Level 2**.
3. Set the clock to **Sat 2 Jan 2027**, then **Fri 8 Jan 2027**, then **Fri 15 Jan 2027**.
4. Open the grievance again. Show the **Escalations** box.

> Now nobody acts. I move the clock past the deadline, and the complaint has moved to Level 2, the Project Director, with a new deadline.
> Nobody clicked anything. A background job checks every few seconds.
> I move the clock again: Level 3, the Chief Engineer, and then it is marked Breached.
> One more jump, and nothing new happens.
> The Escalations box shows exactly one move per level, never twice, even with two servers running or after a restart.

## 6. Privacy (25 seconds)

**Screen:** sign out. Click **Priya Patel**. Type the grievance address in the address bar, for example `rodic-grievance.onrender.com/grievances/15`. It shows **Grievance not found**.

> Priya is a contractor from a different company. If she opens this complaint directly, she gets "not found".
> She can't even tell it exists. The server blocks it, not just the screen, and private notes are never sent to contractors.

## 7. Dashboard and admin (30 seconds)

**Screen:** sign out. Click **Grievance Cell**. Show the **Dashboard**, then **Rules and variants**, then **Audit trail**.

> The dashboard shows open complaints by level and type, how old they are, and which officers miss deadlines.
> The admin manages users, packages, holidays and rules. I built all four extra rules, each with an on/off switch.
> And every change is recorded here: who did it, what changed, and when.

## 8. Close (15 seconds)

**Screen:** the dashboard.

> The code is on GitHub with a README, it starts locally with one command, and over 150 automated tests check these rules.
> It also works on a phone. Thank you.

---

## After you record

Sign in as **Grievance Cell**, open **Test clock**, click **Reset demo data**. Now the panel gets a clean demo.
