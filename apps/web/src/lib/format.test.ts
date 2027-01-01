import { describe, expect, it } from 'vitest';
import {
  clampText,
  daysLeft,
  durationDays,
  formatCountdown,
  formatDateRange,
  formatDateTime,
  formatRelative,
  formatSeats,
  formatSeatsBadge,
  fromDatetimeLocalValue,
  initialsOf,
  percentElapsed,
  toDatetimeLocalValue,
} from './format';

const NOW = Date.parse('2027-03-10T12:00:00.000Z');

describe('capacity formatting', () => {
  it('formats seats with singular and plural', () => {
    expect(formatSeats(1)).toBe('1 seat');
    expect(formatSeats(25)).toBe('25 seats');
    expect(formatSeatsBadge(1)).toBe('1 SEAT');
    expect(formatSeatsBadge(40)).toBe('40 SEATS');
  });
});

describe('date formatting', () => {
  it('formats ranges inside the same year once', () => {
    expect(formatDateRange('2027-03-12T12:00:00.000Z', '2027-03-20T12:00:00.000Z')).toBe(
      'Mar 12 – Mar 20, 2027',
    );
  });

  it('formats ranges across years with both years', () => {
    expect(formatDateRange('2027-12-28T12:00:00.000Z', '2028-01-05T12:00:00.000Z')).toBe(
      'Dec 28, 2027 – Jan 5, 2028',
    );
  });

  it('returns an em dash for invalid dates', () => {
    expect(formatDateRange('not-a-date', '2027-03-20T12:00:00.000Z')).toBe('—');
    expect(formatDateTime('nope')).toBe('—');
  });

  it('includes the year when requested', () => {
    expect(formatDateTime('2027-03-12T12:00:00.000Z', { year: true })).toContain('2027');
  });
});

describe('countdowns and relative time', () => {
  it('formats future countdowns by magnitude', () => {
    expect(formatCountdown('2027-03-22T12:00:00.000Z', NOW)).toBe('in 12 days');
    expect(formatCountdown('2027-03-11T12:00:00.000Z', NOW)).toBe('in 1 day');
    expect(formatCountdown('2027-03-10T17:00:00.000Z', NOW)).toBe('in 5 h');
    expect(formatCountdown('2027-03-10T12:30:00.000Z', NOW)).toBe('in 30 min');
    expect(formatCountdown('2027-03-10T11:00:00.000Z', NOW)).toBe('Ended');
  });

  it('formats relative times in the past and future', () => {
    expect(formatRelative('2027-03-10T11:59:45.000Z', NOW)).toBe('just now');
    expect(formatRelative('2027-03-10T11:30:00.000Z', NOW)).toBe('30 min ago');
    expect(formatRelative('2027-03-10T09:00:00.000Z', NOW)).toBe('3 h ago');
    expect(formatRelative('2027-03-07T12:00:00.000Z', NOW)).toBe('3 days ago');
    expect(formatRelative('2027-03-11T12:00:00.000Z', NOW)).toBe('in 1 day');
    expect(formatRelative('2027-01-15T12:00:00.000Z', NOW)).toBe('Jan 15, 2027');
  });

  it('computes days left, duration and elapsed percent', () => {
    expect(daysLeft('2027-03-13T12:00:00.000Z', NOW)).toBe(3);
    expect(daysLeft('2027-03-09T12:00:00.000Z', NOW)).toBe(0);
    expect(durationDays('2027-03-10T12:00:00.000Z', '2027-03-20T12:00:00.000Z')).toBe(10);
    expect(percentElapsed('2027-03-05T12:00:00.000Z', '2027-03-15T12:00:00.000Z', NOW)).toBe(50);
    expect(percentElapsed('2027-03-01T12:00:00.000Z', '2027-03-05T12:00:00.000Z', NOW)).toBe(100);
    expect(percentElapsed('2027-03-20T12:00:00.000Z', '2027-03-25T12:00:00.000Z', NOW)).toBe(0);
  });
});

describe('form helpers', () => {
  it('round-trips datetime-local values through ISO', () => {
    const local = '2027-04-02T09:30';
    const iso = fromDatetimeLocalValue(local);
    expect(iso).toBe(new Date(local).toISOString());
    expect(toDatetimeLocalValue(iso)).toBe(local);
  });

  it('returns an empty string for invalid datetime input', () => {
    expect(fromDatetimeLocalValue('')).toBe('');
    expect(fromDatetimeLocalValue('not-a-date')).toBe('');
    expect(toDatetimeLocalValue('not-a-date')).toBe('');
  });

  it('builds initials and clamps long text', () => {
    expect(initialsOf('Maya Chen')).toBe('MC');
    expect(initialsOf('Northstar Academy')).toBe('NA');
    expect(clampText('hello world', 8)).toBe('hello w…');
    expect(clampText('short', 10)).toBe('short');
  });
});
