/**
 * The ONE place where working-day / working-hour maths lives.
 *
 * Pure functions only: no database, no "now". Every deadline in the system is computed
 * through this file, so the rules are tested once and applied everywhere.
 *
 * Rules (all in IST, Asia/Kolkata):
 *  - A working day is not a Sunday, not the 2nd or 4th Saturday, and not a stored holiday.
 *  - Something raised at/after 18:00, or on a non-working day, counts from the next working day.
 *  - "N working days" = end of the N-th working day after day zero (23:59:59.999 IST).
 *  - Variant B: office hours 09:30–18:00, i.e. 510 working minutes per working day.
 */
import { DateTime } from 'luxon';

export const ZONE = 'Asia/Kolkata';

/** Human-readable IST time for messages and emails, e.g. "Fri 01 Jan 2027, 23:59 IST". */
export function formatIst(t: Date): string {
  return DateTime.fromJSDate(t, { zone: ZONE }).toFormat('ccc dd LLL yyyy, HH:mm') + ' IST';
}
export const CUTOFF_HOUR = 18;
export const OFFICE_START_MIN = 9 * 60 + 30; // 09:30
export const OFFICE_END_MIN = 18 * 60; // 18:00
export const MINUTES_PER_DAY = OFFICE_END_MIN - OFFICE_START_MIN; // 510

export type Holidays = ReadonlySet<string>;
export type AnchorRule = 'START' | 'EXACT';
export type NonWorkingReason = 'SUNDAY' | 'SECOND_SATURDAY' | 'FOURTH_SATURDAY' | 'HOLIDAY';

const MAX_STEPS = 3660; // ten years of days: a guard against runaway loops

function toIst(t: Date): DateTime {
  return DateTime.fromJSDate(t, { zone: ZONE });
}

function day(iso: string): DateTime {
  return DateTime.fromISO(iso, { zone: ZONE });
}

function iso(d: DateTime): string {
  return d.toISODate()!;
}

/** Calendar date in IST, 'yyyy-MM-dd'. */
export function istDate(t: Date): string {
  return iso(toIst(t));
}

/** Why a day is not a working day, or null if it is one. */
export function nonWorkingReason(dayIso: string, h: Holidays): NonWorkingReason | null {
  if (h.has(dayIso)) return 'HOLIDAY';
  const d = day(dayIso);
  if (d.weekday === 7) return 'SUNDAY';
  if (d.weekday === 6) {
    const nth = Math.ceil(d.day / 7);
    if (nth === 2) return 'SECOND_SATURDAY';
    if (nth === 4) return 'FOURTH_SATURDAY';
  }
  return null;
}

export function isWorkingDay(dayIso: string, h: Holidays): boolean {
  return nonWorkingReason(dayIso, h) === null;
}

/** The next working day strictly after `dayIso`. */
export function nextWorkingDay(dayIso: string, h: Holidays): string {
  let d = day(dayIso);
  for (let i = 0; i < MAX_STEPS; i++) {
    d = d.plus({ days: 1 });
    if (isWorkingDay(iso(d), h)) return iso(d);
  }
  throw new Error('No working day found within range');
}

/**
 * Day zero of an SLA clock.
 *  START: the 18:00 rule. Before 18:00 on a working day → that day; otherwise the next working day.
 *  EXACT: the IST date of the instant as-is (used when a new level starts at a missed deadline).
 */
export function slaDayZero(t: Date, rule: AnchorRule, h: Holidays): string {
  const local = toIst(t);
  const d = iso(local);
  if (rule === 'EXACT') return d;
  if (isWorkingDay(d, h) && local.hour < CUTOFF_HOUR) return d;
  return nextWorkingDay(d, h);
}

/** The n-th working day after day zero (n = 0 returns day zero). */
export function addWorkingDays(day0: string, n: number, h: Holidays): string {
  let d = day0;
  for (let i = 0; i < n; i++) d = nextWorkingDay(d, h);
  return d;
}

/** 23:59:59.999 IST on the given date. */
export function endOfDayIst(dayIso: string): Date {
  return day(dayIso).endOf('day').toJSDate();
}

/** Working days in [fromInclusive, toExclusive). Used for the clock pause. */
export function workingDaysInRange(fromInclusive: string, toExclusive: string, h: Holidays): number {
  let n = 0;
  let d = day(fromInclusive);
  const end = day(toExclusive);
  for (let i = 0; d < end; i++) {
    if (i > MAX_STEPS) throw new Error('Range too large');
    if (isWorkingDay(iso(d), h)) n++;
    d = d.plus({ days: 1 });
  }
  return n;
}

/** Working days that have passed since something was raised (ageing, resolution time). */
export function workingDaysElapsed(from: Date, to: Date, h: Holidays): number {
  const start = slaDayZero(from, 'START', h);
  const end = istDate(to);
  if (end <= start) return 0;
  // Days after day zero up to and including `end`.
  return workingDaysInRange(iso(day(start).plus({ days: 1 })), iso(day(end).plus({ days: 1 })), h);
}

export type DueStep =
  | { day: string; counted: true; n: number }
  | { day: string; counted: false; reason: NonWorkingReason; holidayName?: string };

/** Day-by-day breakdown of how a deadline was counted, for the UI. */
export function explainDue(day0: string, n: number, h: Holidays, names?: ReadonlyMap<string, string>): DueStep[] {
  const out: DueStep[] = [];
  let d = day(day0);
  let counted = 0;
  for (let i = 0; counted < n; i++) {
    if (i > MAX_STEPS) throw new Error('Range too large');
    d = d.plus({ days: 1 });
    const k = iso(d);
    const reason = nonWorkingReason(k, h);
    if (reason === null) out.push({ day: k, counted: true, n: ++counted });
    else if (reason === 'HOLIDAY' && names?.has(k)) out.push({ day: k, counted: false, reason, holidayName: names.get(k)! });
    else out.push({ day: k, counted: false, reason });
  }
  return out;
}

// ---------------------------------------------------------------- variant B: working hours

function minuteOfDay(d: DateTime): number {
  return d.hour * 60 + d.minute + d.second / 60 + d.millisecond / 60000;
}

/** Move an instant forward to the nearest moment inside office hours (or keep it). */
function clampToOffice(t: DateTime, h: Holidays): DateTime {
  let d = t;
  for (let i = 0; i < MAX_STEPS; i++) {
    const k = iso(d);
    const m = minuteOfDay(d);
    if (isWorkingDay(k, h)) {
      if (m < OFFICE_START_MIN) return d.startOf('day').plus({ minutes: OFFICE_START_MIN });
      if (m < OFFICE_END_MIN) return d;
    }
    d = d.startOf('day').plus({ days: 1 });
  }
  throw new Error('No office hours found within range');
}

/** Add working minutes (09:30–18:00 on working days). */
export function addWorkingMinutes(start: Date, minutes: number, h: Holidays): Date {
  // Working-hour SLAs are counted in whole minutes.
  let d = toIst(start).startOf('minute');
  if (minutes <= 0) return start;
  let left = minutes;
  for (let i = 0; i < MAX_STEPS; i++) {
    d = clampToOffice(d, h);
    const available = OFFICE_END_MIN - minuteOfDay(d);
    if (left <= available) return d.plus({ minutes: left }).toJSDate();
    left -= available;
    d = d.startOf('day').plus({ days: 1 });
  }
  throw new Error('Range too large');
}

/** Working minutes between two instants (0 if b <= a). */
export function workingMinutesBetween(a: Date, b: Date, h: Holidays): number {
  if (b <= a) return 0;
  let d = toIst(a);
  const end = toIst(b);
  let total = 0;
  for (let i = 0; i < MAX_STEPS; i++) {
    if (d >= end) return Math.round(total);
    if (isWorkingDay(iso(d), h)) {
      const dayStart = d.startOf('day');
      const from = Math.max(minuteOfDay(d), OFFICE_START_MIN);
      const sameDay = iso(d) === iso(end);
      const to = Math.min(sameDay ? minuteOfDay(end) : OFFICE_END_MIN, OFFICE_END_MIN);
      if (to > from) total += to - from;
      if (sameDay) return Math.round(total);
      d = dayStart.plus({ days: 1 });
    } else {
      d = d.startOf('day').plus({ days: 1 });
    }
  }
  throw new Error('Range too large');
}

/** Working days left until a deadline (today not counted; 0 = due today; negative = overdue by that many). */
export function workingDaysUntil(now: Date, due: Date, h: Holidays): number {
  const today = istDate(now);
  const dueDay = istDate(due);
  const next = (d: string) => iso(day(d).plus({ days: 1 }));
  if (dueDay >= today) return workingDaysInRange(next(today), next(dueDay), h);
  return -workingDaysInRange(next(dueDay), next(today), h);
}
