import 'server-only';

import { addressScope } from '@/lib/address';
import { isProduction, readEnv } from '@/lib/cf-env';
import { guardError } from '@/lib/errors';
import { SITE_ID } from '@/lib/site';

/**
 * Bot check for the two things a stranger can make the server do: send a
 * report and try a staff sign-in. Page views are never checked, so crawlers
 * read every page freely.
 *
 * The browser solves one Cloudflare Turnstile challenge per attempt and sends
 * the token along; the server verifies it with Cloudflare before doing
 * anything else. A token works once and only for the action it was made for.
 */

export type HumanCheckAction = 'report' | 'login';

/** The form field the browser puts the token in. */
export const TURNSTILE_FIELD = 'cf-turnstile-response';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const MAX_TOKEN_LENGTH = 2048;

const encoder = new TextEncoder();

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether a token must be shown. Without the secret the check is off in local
 * development and tests; in production that is a misconfiguration and the
 * forms stay shut instead of open.
 */
export function humanCheckEnforced(): boolean {
  const configured = Boolean(readEnv('TURNSTILE_SECRET_KEY'));
  if (!configured && isProduction()) {
    console.error('The bot-check secret is missing on this Worker.');
    throw guardError('unavailable');
  }
  return configured;
}

/**
 * A stable stand-in for the visitor in the counters, so addresses are never
 * stored. Salted with a server secret. Every address of one IPv6 /64 gives the
 * same subject: see `addressScope`.
 */
export async function subjectFor(ip: string): Promise<string> {
  const salt = readEnv('VISITOR_HASH_SECRET');
  if (!salt && isProduction()) {
    console.error('The visitor hashing secret is missing on this Worker.');
    throw guardError('unavailable');
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`${SITE_ID}|${salt ?? 'local-dev'}|${addressScope(ip)}`)
  );
  return toHex(digest).slice(0, 32);
}

function expectedHostnames(): Set<string> {
  return new Set(
    (readEnv('TURNSTILE_HOSTNAMES') ?? '')
      .split(',')
      .map((hostname) => hostname.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Canonical Turnstile siteverify. Fails closed: a network error, a bad
 * answer, the wrong action or a hostname this deployment does not serve all
 * count as "not verified".
 */
export async function verifyTurnstileToken(
  token: unknown,
  ip: string,
  action: HumanCheckAction
): Promise<boolean> {
  const secret = readEnv('TURNSTILE_SECRET_KEY');
  const hostnames = expectedHostnames();
  if (
    !secret ||
    hostnames.size === 0 ||
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH
  ) {
    return false;
  }

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== 'unknown') body.set('remoteip', ip);

    const response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;

    const result = (await response.json()) as {
      success?: unknown;
      action?: unknown;
      hostname?: unknown;
    };
    return (
      result.success === true &&
      result.action === action &&
      typeof result.hostname === 'string' &&
      hostnames.has(result.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/** Passes when the check is off (local development), or when the token verifies. */
export async function requireHuman(token: unknown, ip: string, action: HumanCheckAction): Promise<void> {
  if (!humanCheckEnforced()) return;
  if (!(await verifyTurnstileToken(token, ip, action))) throw guardError('human_check_required');
}
