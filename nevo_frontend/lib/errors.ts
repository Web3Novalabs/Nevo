import * as Sentry from '@sentry/nextjs';
import { ApiError } from './api-client';

const FALLBACK_MESSAGE = 'Something went wrong. Please try again.';

/**
 * Maps on-chain `ContractError` numeric codes to user-facing messages.
 *
 * Codes must stay in sync with `ContractError` in `nevo_contract` (documented in
 * `nevo_contract/ERRORS.md`). Codes are append-only and unique: 1-38 are the
 * original set, 39 is `CrowdfundingTokenNotSet` and 40-60 replaced the former
 * string panics (issue #1813).
 */
export const CONTRACT_ERROR_MESSAGES: Record<number, string> = {
  1: 'Pool not found.',
  2: 'This pool is not in a state that allows this action.',
  3: 'Unauthorized: only the platform admin can do this.',
  4: 'This pool is closed.',
  5: 'You have already applied to this pool.',
  6: 'This student has not applied to the pool.',
  7: 'Only the school linked to this pool can approve applications.',
  8: 'A pool must be disbursed or cancelled before it can be closed.',
  9: 'No platform admin has been configured.',
  10: 'There are no protocol fees to claim.',
  11: 'Invalid fee value.',
  12: 'The pool deadline (and refund grace period) has not passed yet.',
  13: 'No contribution to refund.',
  14: 'School is not registered.',
  15: 'This pool has no linked school.',
  16: 'This pool is already closed.',
  17: 'Pool name cannot be empty.',
  18: 'Pool goal must be greater than zero.',
  19: 'Invalid pool deadline.',
  20: 'This campaign has expired.',
  21: 'Emergency withdrawal was not requested.',
  22: 'The emergency withdrawal grace period has not elapsed.',
  23: 'Invalid claim amount.',
  24: 'Application status not found.',
  25: 'Application is not approved.',
  26: 'Claim exceeds the funds available in the pool.',
  27: 'Amount must be greater than zero.',
  28: 'Token transfer failed.',
  29: 'Invalid token address.',
  30: 'That application status change is not allowed.',
  31: 'Refund deadline cannot be before the funding deadline.',
  32: 'The claim exceeds the milestones released so far.',
  33: 'Donor funds must be refunded before this pool can be closed.',
  34: 'Arithmetic overflow.',
  35: 'Milestone amounts must add up to the approved amount.',
  36: 'Locked funds total overflowed.',
  37: 'Pool is insolvent: locked funds exceed collected funds.',
  38: 'There is no surplus to withdraw.',
  39: 'No crowdfunding token has been configured.',
  40: 'Description cannot be empty.',
  41: 'Description is too long.',
  42: 'URL is too long.',
  43: 'Image hash is too long.',
  44: 'Add at least one signer.',
  45: 'Required signatures must be at least one.',
  46: 'Required signatures exceed the number of signers.',
  47: 'Signers must be unique.',
  48: 'Deadline must be in the future.',
  49: 'Deadline is too far in the future.',
  50: 'Add at least one milestone.',
  51: 'Milestone does not exist.',
  52: 'Milestone was already released.',
  53: 'An emergency withdrawal is already pending for this pool.',
  54: 'Donation would overflow the pool total.',
  55: 'Milestones cannot be changed after one has been released.',
  56: 'The same milestone was listed more than once.',
  57: 'That pool state change is not allowed.',
  58: 'There are applications still waiting for a decision.',
  59: 'Approved funds have not been fully claimed yet.',
  60: 'You are not allowed to do this for this pool.',
};

/**
 * Returns the user-facing message for a `ContractError` code, or `undefined`
 * when the code is unknown.
 */
export function getContractErrorMessage(code: number): string | undefined {
  return CONTRACT_ERROR_MESSAGES[code];
}

interface AxiosErrorResponseData {
  message?: unknown;
  error?: unknown;
}

interface AxiosLikeError {
  isAxiosError?: boolean;
  response?: {
    data?: AxiosErrorResponseData;
  };
  message?: unknown;
}

function isAxiosError(err: unknown): err is AxiosLikeError {
  if (typeof err !== 'object' || err === null) {
    return false;
  }

  const candidate = err as AxiosLikeError;
  if (candidate.isAxiosError === true) {
    return true;
  }

  return (
    'response' in candidate &&
    typeof candidate.response === 'object' &&
    candidate.response !== null
  );
}

function extractString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function extractFromPayload(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) {
    return undefined;
  }

  const record = payload as AxiosErrorResponseData;
  return extractString(record.message) ?? extractString(record.error);
}

/**
 * Extracts a human-readable message from an error of unknown shape.
 *
 * **Precedence order** (first match wins):
 * 1. Axios-shaped error (`err.response.data.message` or `.error`)
 * 2. `ApiError` instance (`err.data.message` or `.error`)
 * 3. Standard `Error` instance (`err.message`)
 * 4. Generic object with a `message` property
 * 5. Fallback string: `"Something went wrong. Please try again."`
 *
 * This order ensures server-provided messages are preferred over generic stack
 * traces, and structured API errors are preferred over plain `Error` objects.
 */
export function parseApiError(err: unknown): string {
  if (isAxiosError(err)) {
    const fromResponse = extractFromPayload(err.response?.data);
    if (fromResponse) {
      return fromResponse;
    }
  }

  if (err instanceof ApiError) {
    const fromData = extractFromPayload(err.data);
    if (fromData) {
      return fromData;
    }
  }

  if (err instanceof Error && err.message) {
    return err.message;
  }

  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string'
  ) {
    const message = (err as { message: string }).message;
    if (message.length > 0) {
      return message;
    }
  }

  return FALLBACK_MESSAGE;
}

export interface ErrorContext {
  /** Page or component where the error was caught, e.g. `pool-detail`. */
  page: string;
  /** Action that failed, e.g. `withdraw`. */
  action: string;
}

/**
 * Reports a caught error to Sentry, tagged with the page and action that
 * failed. Logs to the console only in development. Callers remain
 * responsible for showing the user a toast or inline error.
 */
export function reportError(err: unknown, context: ErrorContext): void {
  Sentry.captureException(err, {
    tags: { page: context.page, action: context.action },
  });
  if (process.env.NODE_ENV === 'development') {
    console.error(`[${context.page}] ${context.action} failed:`, err);
  }
}
