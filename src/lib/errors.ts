/**
 * Refusals the server actions turn into a plain message for the person. Any
 * other error becomes that action's generic "failed" message, so internal
 * details never reach the browser.
 */

export type GuardCode =
  | 'rate_limited'
  | 'human_check_required'
  | 'daily_limit'
  | 'demo_full'
  | 'too_many_sign_ins'
  | 'unavailable';

export class GuardError extends Error {
  readonly code: GuardCode;

  constructor(code: GuardCode, message: string) {
    super(message);
    this.name = 'GuardError';
    this.code = code;
  }
}

export const GUARD_MESSAGES: Record<GuardCode, string> = {
  rate_limited: 'Too many requests. Please wait a minute and try again.',
  human_check_required: 'The quick human check did not complete. Please try again.',
  daily_limit: "You have reached today's limit for demo reports. Please come back tomorrow.",
  demo_full: 'The demo is not taking new reports right now. Please try again later.',
  too_many_sign_ins: 'Too many sign-in attempts. Please wait a while and try again.',
  unavailable: 'The service is temporarily unavailable. Please try again in a few minutes.',
};

export function guardError(code: GuardCode): GuardError {
  return new GuardError(code, GUARD_MESSAGES[code]);
}

/** What goes in the log for an unexpected error: its name and text, never the request's content. */
export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
}
