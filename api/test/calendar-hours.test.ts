import { describe, expect, it } from 'vitest';
import { addWorkingMinutes, workingMinutesBetween, MINUTES_PER_DAY } from '../src/sla/calendar.js';

const h = new Set(['2026-12-14', '2026-12-25']);
const ist = (s: string) => new Date(s + '+05:30');

describe('working hours (variant B: 09:30–18:00 IST)', () => {
  it('a working day is 510 minutes', () => {
    expect(MINUTES_PER_DAY).toBe(510);
  });
  it('Fri 17:30 + 60 min → Tue 10:00 (30 on Fri, then skips Sat/Sun/holiday)', () => {
    expect(addWorkingMinutes(ist('2026-12-11T17:30:00'), 60, h).toISOString()).toBe(ist('2026-12-15T10:00:00').toISOString());
  });
  it('after hours starts next morning: Fri 19:00 + 510 → Tue 18:00', () => {
    expect(addWorkingMinutes(ist('2026-12-11T19:00:00'), 510, h).toISOString()).toBe(ist('2026-12-15T18:00:00').toISOString());
  });
  it('before opening starts at 09:30: Tue 08:00 + 30 → Tue 10:00', () => {
    expect(addWorkingMinutes(ist('2026-12-15T08:00:00'), 30, h).toISOString()).toBe(ist('2026-12-15T10:00:00').toISOString());
  });
  it('counts in whole minutes: 09:30:00.002 + 1020 → next day 18:00, not spilling over', () => {
    expect(addWorkingMinutes(new Date(ist('2026-12-15T09:30:00').getTime() + 2), 1020, h).toISOString()).toBe(ist('2026-12-16T18:00:00').toISOString());
  });
  it('counts working minutes between two instants', () => {
    expect(workingMinutesBetween(ist('2026-12-11T17:30:00'), ist('2026-12-15T10:00:00'), h)).toBe(60);
    expect(workingMinutesBetween(ist('2026-12-15T10:00:00'), ist('2026-12-15T10:00:00'), h)).toBe(0);
  });
});
