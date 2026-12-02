import 'server-only';

import { readEnv } from '@/lib/cf-env';
import { guardError } from '@/lib/errors';
import { getRequestContext } from '@/lib/request-context';
import { dropSession, hasSession, saveSession } from '@/lib/store';

/**
 * Staff sign-in.
 *
 * There is one staff account; its name and password are Worker secrets. A
 * successful sign-in creates a random session token. The browser holds the
 * token in a cookie scripts cannot read; the database holds only its hash, so
 * signing out really ends the session and a copy of the database cannot be
 * used to sign in.
 */

export const SESSION_COOKIE = '__Host-civiclens_session';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

/** Longer input than this is never a real name or password and is refused unread. */
const MAX_CREDENTIAL_LENGTH = 256;

const encoder = new TextEncoder();

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Compares two hashes of the same length without stopping at the first difference. */
function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  let difference = left.length ^ right.length;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ (right[index] ?? 0);
  }
  return difference === 0;
}

export type CredentialMatch = { nameMatches: boolean; passwordMatches: boolean };

/**
 * Whether the name and the password are the staff account's. Both are always
 * hashed and compared, so the time this takes says nothing about how long the
 * real values are, how much of a guess was right, or which of the two was wrong.
 */
export async function compareCredentials(username: unknown, password: unknown): Promise<CredentialMatch> {
  const expectedName = readEnv('ADMIN_USERNAME')?.trim();
  const expectedPassword = readEnv('ADMIN_PASSWORD');
  if (!expectedName || !expectedPassword) {
    console.error('The staff account is not set up on this Worker.');
    throw guardError('unavailable');
  }

  // Anything that is not text, or is far too long, is compared as an empty guess.
  const usable = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_CREDENTIAL_LENGTH;
  const bothUsable = usable(username) && usable(password);
  const name = usable(username) ? username.trim() : '';
  const secret = usable(password) ? password : '';

  const [givenName, wantedName, givenPassword, wantedPassword] = await Promise.all([
    sha256(`name|${name}`),
    sha256(`name|${expectedName}`),
    sha256(`password|${secret}`),
    sha256(`password|${expectedPassword}`),
  ]);
  const nameMatches = sameBytes(givenName, wantedName);
  const passwordMatches = sameBytes(givenPassword, wantedPassword);
  return { nameMatches: bothUsable && nameMatches, passwordMatches: bothUsable && passwordMatches };
}

/** True when the name and password are the staff account's. */
export async function checkCredentials(username: unknown, password: unknown): Promise<boolean> {
  const match = await compareCredentials(username, password);
  return match.nameMatches && match.passwordMatches;
}

/** What the database stores for a session token. */
export async function sessionHash(token: string): Promise<string> {
  return toHex(await sha256(`session|${token}`));
}

function isTokenShaped(token: string | undefined): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Starts a session and returns its token, to be put in the session cookie. */
export async function startSession(now: number = Date.now()): Promise<string> {
  const token = newToken();
  await saveSession(await sessionHash(token), now + SESSION_TTL_SECONDS * 1000, now);
  return token;
}

/** True when the token belongs to a session that has neither ended nor run out. */
export async function isSessionValid(token: string | undefined, now: number = Date.now()): Promise<boolean> {
  if (!isTokenShaped(token)) return false;
  return hasSession(await sessionHash(token), now);
}

export async function endSession(token: string | undefined): Promise<void> {
  if (!isTokenShaped(token)) return;
  await dropSession(await sessionHash(token));
}

/**
 * True when the current request comes from signed-in staff. Every staff action
 * and the dashboard itself call this: a server action is a public address, so
 * none of them relies on the page having been protected.
 */
export async function isStaffRequest(): Promise<boolean> {
  const context = await getRequestContext();
  if (!context) return false;
  return isSessionValid(context.getCookie(SESSION_COOKIE));
}
