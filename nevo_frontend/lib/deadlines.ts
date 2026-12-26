/** Average ledger close time on Stellar, used to project ledger sequences to dates. */
export const SECONDS_PER_LEDGER = 5;

export interface LatestLedger {
  sequence: number;
  /** Unix close time of the ledger, in seconds. */
  closeTime: number;
}

/**
 * Converts a pool's `applicationDeadline` (unix seconds, `0`/empty meaning
 * "no deadline") to milliseconds, or `null` when there is no deadline.
 */
export function applicationDeadlineMs(
  value: string | number | null | undefined
): number | null {
  const seconds = Number(value ?? 0);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds * 1000;
}

/** Approximates when `targetSequence` will close, based on the latest ledger. */
export function estimateLedgerTimeMs(
  targetSequence: number,
  latest: LatestLedger
): number {
  return (
    (latest.closeTime +
      (targetSequence - latest.sequence) * SECONDS_PER_LEDGER) *
    1000
  );
}

/** Human-readable distance until `targetMs`, e.g. "3 days" or "5 hours". */
export function formatTimeUntil(targetMs: number, nowMs: number): string {
  const minutes = Math.floor((targetMs - nowMs) / 60_000);
  if (minutes < 1) return 'less than a minute';
  const plural = (n: number, unit: string) =>
    `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');
  return plural(Math.floor(hours / 24), 'day');
}

export function formatDeadlineDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
