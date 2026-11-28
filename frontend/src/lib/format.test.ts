import { describe, expect, it } from 'vitest';
import { formatSessionDate, shortDateLabel } from './format';

describe('formatSessionDate', () => {
  it('prints the date part of an ISO timestamp', () => {
    expect(formatSessionDate('2026-11-24T09:15:00Z')).toBe('2026-11-24');
  });

  it('says so plainly when the API supplied no date', () => {
    expect(formatSessionDate(undefined)).toBe('Date not recorded');
    expect(formatSessionDate('')).toBe('Date not recorded');
    expect(formatSessionDate('not a date')).toBe('Date not recorded');
  });
});

describe('shortDateLabel', () => {
  it('shortens ISO dates for axis ticks and leaves other labels alone', () => {
    expect(shortDateLabel('2026-11-24')).toBe('11-24');
    expect(shortDateLabel('Session 1')).toBe('Session 1');
  });
});
