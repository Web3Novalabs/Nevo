import {
  SECONDS_PER_LEDGER,
  applicationDeadlineMs,
  estimateLedgerTimeMs,
  formatTimeUntil,
} from './deadlines';

const NOW = Date.UTC(2026, 0, 1);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('applicationDeadlineMs', () => {
  it('converts unix seconds to milliseconds', () => {
    expect(applicationDeadlineMs('1767225600')).toBe(1767225600 * 1000);
    expect(applicationDeadlineMs(1767225600)).toBe(1767225600 * 1000);
  });

  it('treats zero, empty and invalid values as no deadline', () => {
    expect(applicationDeadlineMs('0')).toBeNull();
    expect(applicationDeadlineMs(null)).toBeNull();
    expect(applicationDeadlineMs(undefined)).toBeNull();
    expect(applicationDeadlineMs('abc')).toBeNull();
  });
});

describe('estimateLedgerTimeMs', () => {
  const latest = { sequence: 1000, closeTime: NOW / 1000 };

  it('projects a future ledger forward from the latest close time', () => {
    expect(estimateLedgerTimeMs(1100, latest)).toBe(
      NOW + 100 * SECONDS_PER_LEDGER * 1000
    );
  });

  it('returns the latest close time for the latest ledger', () => {
    expect(estimateLedgerTimeMs(1000, latest)).toBe(NOW);
  });

  it('projects a past ledger backwards', () => {
    expect(estimateLedgerTimeMs(900, latest)).toBeLessThan(NOW);
  });
});

describe('formatTimeUntil', () => {
  it('formats days, hours and minutes before the deadline', () => {
    expect(formatTimeUntil(NOW + 3 * DAY + HOUR, NOW)).toBe('3 days');
    expect(formatTimeUntil(NOW + DAY, NOW)).toBe('1 day');
    expect(formatTimeUntil(NOW + 5 * HOUR, NOW)).toBe('5 hours');
    expect(formatTimeUntil(NOW + 12 * MINUTE, NOW)).toBe('12 minutes');
  });

  it('handles the moments right around the deadline', () => {
    expect(formatTimeUntil(NOW + 30_000, NOW)).toBe('less than a minute');
    expect(formatTimeUntil(NOW, NOW)).toBe('less than a minute');
  });
});
