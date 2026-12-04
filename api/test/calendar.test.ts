import { describe, expect, it } from 'vitest';
import {
  addWorkingDays, endOfDayIst, explainDue, isWorkingDay, slaDayZero, workingDaysElapsed, workingDaysInRange, workingDaysUntil,
} from '../src/sla/calendar.js';

const h = new Set(['2026-12-14', '2026-12-25']);
const ist = (s: string) => new Date(s + '+05:30');

describe('isWorkingDay', () => {
  it.each([
    ['2026-12-05', true, '1st Saturday works'],
    ['2026-12-12', false, '2nd Saturday off'],
    ['2026-12-19', true, '3rd Saturday works'],
    ['2026-12-26', false, '4th Saturday off'],
    ['2027-01-30', true, '5th Saturday works'],
    ['2026-12-13', false, 'Sunday off'],
    ['2026-12-14', false, 'holiday off'],
    ['2026-12-15', true, 'ordinary Tuesday'],
  ])('%s → %s (%s)', (day, expected) => {
    expect(isWorkingDay(day, h)).toBe(expected);
  });
});

describe('slaDayZero (START rule: 18:00 IST cut-off)', () => {
  it('before 18:00 on a working day counts that day', () => {
    expect(slaDayZero(ist('2026-12-11T17:00:00'), 'START', h)).toBe('2026-12-11');
    expect(slaDayZero(ist('2026-12-11T17:59:59'), 'START', h)).toBe('2026-12-11');
  });
  it('at or after 18:00 moves to the next working day (skips 2nd Sat, Sun, holiday)', () => {
    expect(slaDayZero(ist('2026-12-11T18:00:00'), 'START', h)).toBe('2026-12-15');
  });
  it('a non-working day moves to the next working day', () => {
    expect(slaDayZero(ist('2026-12-13T10:00:00'), 'START', h)).toBe('2026-12-15');
  });
  it('uses IST, not UTC: 13:00Z is 18:30 IST', () => {
    expect(slaDayZero(new Date('2026-12-11T13:00:00Z'), 'START', h)).toBe('2026-12-15');
  });
  it('EXACT rule keeps the IST date as it is', () => {
    expect(slaDayZero(endOfDayIst('2026-12-24'), 'EXACT', h)).toBe('2026-12-24');
  });
});

describe('addWorkingDays — the panel scenario numbers', () => {
  it('acknowledge in 2 days from Fri 11 Dec → Wed 16 Dec', () => {
    expect(addWorkingDays('2026-12-11', 2, h)).toBe('2026-12-16');
  });
  it('resolve in 7 days from Fri 11 Dec → Tue 22 Dec (3rd Saturday counts)', () => {
    expect(addWorkingDays('2026-12-11', 7, h)).toBe('2026-12-22');
  });
  it('2 paused days push 22 Dec → 24 Dec', () => {
    expect(addWorkingDays('2026-12-22', 2, h)).toBe('2026-12-24');
  });
  it('L2: 5 days after 24 Dec skips Christmas and the 4th Saturday → Fri 1 Jan', () => {
    expect(addWorkingDays('2026-12-24', 5, h)).toBe('2027-01-01');
  });
  it('L3: 5 days after 1 Jan → Thu 7 Jan (1st Saturday works)', () => {
    expect(addWorkingDays('2027-01-01', 5, h)).toBe('2027-01-07');
  });
  it('0 days returns day zero', () => {
    expect(addWorkingDays('2026-12-11', 0, h)).toBe('2026-12-11');
  });
});

describe('endOfDayIst', () => {
  it('is 23:59:59.999 IST', () => {
    expect(endOfDayIst('2026-12-16').toISOString()).toBe('2026-12-16T18:29:59.999Z');
  });
});

describe('workingDaysInRange (pause counting)', () => {
  it('Wed→Fri counts Wed and Thu = 2', () => {
    expect(workingDaysInRange('2026-12-16', '2026-12-18', h)).toBe(2);
  });
  it('Fri→Sun counts Fri only (2nd Sat off) = 1', () => {
    expect(workingDaysInRange('2026-12-11', '2026-12-13', h)).toBe(1);
  });
  it('same day = 0', () => {
    expect(workingDaysInRange('2026-12-16', '2026-12-16', h)).toBe(0);
  });
  it('Fri→Tue skips Sat, Sun and the Monday holiday = 1', () => {
    expect(workingDaysInRange('2026-12-11', '2026-12-15', h)).toBe(1);
  });
});

describe('workingDaysElapsed (ageing)', () => {
  it('counts working days from day zero to today', () => {
    expect(workingDaysElapsed(ist('2026-12-11T17:00:00'), ist('2026-12-16T09:00:00'), h)).toBe(2);
  });
  it('is 0 on the same day', () => {
    expect(workingDaysElapsed(ist('2026-12-15T09:00:00'), ist('2026-12-15T20:00:00'), h)).toBe(0);
  });
});

describe('explainDue', () => {
  it('lists skipped days with reasons and counted days with numbers', () => {
    const names = new Map([['2026-12-14', 'Demo holiday']]);
    expect(explainDue('2026-12-11', 2, h, names)).toEqual([
      { day: '2026-12-12', counted: false, reason: 'SECOND_SATURDAY' },
      { day: '2026-12-13', counted: false, reason: 'SUNDAY' },
      { day: '2026-12-14', counted: false, reason: 'HOLIDAY', holidayName: 'Demo holiday' },
      { day: '2026-12-15', counted: true, n: 1 },
      { day: '2026-12-16', counted: true, n: 2 },
    ]);
  });
});

describe('workingDaysUntil (days left on the deadline card)', () => {
  it('Tue → due end of Wed: 1 left (today not counted)', () => {
    expect(workingDaysUntil(ist('2026-12-15T10:00:00'), endOfDayIst('2026-12-16'), h)).toBe(1);
  });
  it('Fri → due end of Wed, skipping 2nd Sat, Sun, holiday: 2 left', () => {
    expect(workingDaysUntil(ist('2026-12-11T17:00:00'), endOfDayIst('2026-12-16'), h)).toBe(2);
  });
  it('due today → 0', () => {
    expect(workingDaysUntil(ist('2026-12-16T10:00:00'), endOfDayIst('2026-12-16'), h)).toBe(0);
  });
  it('overdue by working days → negative', () => {
    expect(workingDaysUntil(ist('2026-12-18T10:00:00'), endOfDayIst('2026-12-16'), h)).toBe(-2);
  });
});
