'use server';

import { redirect } from 'next/navigation';

import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  compareCredentials,
  endSession,
  isSessionValid,
  startSession,
} from '@/lib/auth';
import { readEnv } from '@/lib/cf-env';
import type { IssueReport } from '@/lib/data';
import { GuardError, describeError, guardError } from '@/lib/errors';
import { TURNSTILE_FIELD, requireHuman, subjectFor } from '@/lib/human-check';
import type { IssuePriority, IssueStatus } from '@/lib/issue-values';
import { removePhoto } from '@/lib/photos';
import { isRateLimited } from '@/lib/rate-limit';
import { getRequestContext } from '@/lib/request-context';
import { issueDetailsSchema, issueIdSchema, statusUpdateSchema } from '@/lib/schemas';
import {
  findIssuePhoto,
  giveBack,
  hourPeriod,
  quarterHourPeriod,
  removeIssue,
  setIssueDetails,
  setIssueStatus,
  takeCount,
} from '@/lib/store';

type AuthState = { success: boolean; message: string } | undefined;

type StaffResult = { success: boolean; message: string; issue?: IssueReport };

const UNAUTHORIZED_MESSAGE = 'You must be signed in as an administrator to do that.';
const NOT_FOUND_MESSAGE = 'That report no longer exists.';

/** Sign-in attempts one visitor may make per minute, per Worker instance. */
const DEFAULT_BURST_PER_MINUTE = 10;
/**
 * Wrong sign-ins one visitor may make per quarter of an hour, and wrong
 * passwords for the staff name from all visitors together per hour.
 */
const WRONG_SIGN_INS_PER_VISITOR = 5;
const WRONG_SIGN_INS_PER_HOUR = 60;
/** The count of guesses with another name is kept but never refuses anyone. */
const NEVER_REFUSED = 1_000_000_000;

function burstPerMinute(): number {
  const configured = Number(readEnv('BURST_LIMIT_PER_MINUTE'));
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_BURST_PER_MINUTE;
}

/**
 * Runs a staff action. A server action is a public address, so each one checks
 * the session itself and never relies on the dashboard page being protected.
 * Never throws: the result always says what happened.
 */
async function asStaff(name: string, work: () => Promise<StaffResult>): Promise<StaffResult> {
  try {
    const context = await getRequestContext();
    if (!context || !(await isSessionValid(context.getCookie(SESSION_COOKIE)))) {
      return { success: false, message: UNAUTHORIZED_MESSAGE };
    }
    return await work();
  } catch (error) {
    if (error instanceof GuardError) return { success: false, message: error.message };
    console.error(`Error in action ${name}:`, describeError(error));
    return { success: false, message: 'That could not be saved. Please try again.' };
  }
}

export async function updateIssueStatus(id: string, status: IssueStatus): Promise<StaffResult> {
  return asStaff('updateIssueStatus', async () => {
    const validated = statusUpdateSchema.safeParse({ id, status });
    if (!validated.success) return { success: false, message: 'Invalid data provided.' };

    const issue = await setIssueStatus(validated.data.id, validated.data.status);
    if (!issue) return { success: false, message: NOT_FOUND_MESSAGE };
    return { success: true, message: `Status updated to ${issue.status}.`, issue };
  });
}

export async function updateIssueDetails(input: {
  id: string;
  status: IssueStatus;
  priority: IssuePriority;
  reason: string;
  address: string;
  lat: number;
  lng: number;
}): Promise<StaffResult> {
  return asStaff('updateIssueDetails', async () => {
    const validated = issueDetailsSchema.safeParse(input);
    if (!validated.success) {
      return { success: false, message: validated.error.issues[0]?.message ?? 'Invalid issue update.' };
    }

    const { id, ...details } = validated.data;
    const issue = await setIssueDetails(id, details);
    if (!issue) return { success: false, message: NOT_FOUND_MESSAGE };
    return { success: true, message: 'Issue details updated.', issue };
  });
}

export async function deleteIssue(id: string): Promise<StaffResult> {
  return asStaff('deleteIssue', async () => {
    const validated = issueIdSchema.safeParse(id);
    if (!validated.success) return { success: false, message: 'Invalid data provided.' };

    // The photo goes first. If it cannot be deleted the report stays, so
    // trying again finishes the job and no photo is left without its report.
    const photo = await findIssuePhoto(validated.data);
    if (photo && !(await removePhoto(photo.key))) {
      return { success: false, message: 'The report could not be deleted. Please try again.' };
    }

    const removed = await removeIssue(validated.data);
    if (!removed) return { success: false, message: NOT_FOUND_MESSAGE };
    // A key the first step did not see is removed as well.
    if (removed.photoKey && removed.photoKey !== photo?.key) await removePhoto(removed.photoKey);
    return { success: true, message: 'Report deleted.' };
  });
}

export async function login(_previous: AuthState, formData: FormData): Promise<AuthState> {
  let signedIn = false;
  try {
    const context = await getRequestContext();
    if (!context) throw guardError('unavailable');

    // Limits are counted per visitor: one address, or the /64 of an IPv6 one.
    if (isRateLimited(`sign-in:${context.scope}`, burstPerMinute())) throw guardError('rate_limited');
    await requireHuman(formData.get(TURNSTILE_FIELD), context.ip, 'login');

    // Each attempt takes its place in the counts before it can succeed, so
    // attempts sent together cannot all be tried.
    const subject = await subjectFor(context.scope);
    const quarterHour = quarterHourPeriod();
    const hour = hourPeriod();
    if (!(await takeCount(quarterHour, 'sign-in', subject, WRONG_SIGN_INS_PER_VISITOR))) {
      throw guardError('too_many_sign_ins');
    }

    const given = await compareCredentials(formData.get('username'), formData.get('password'));
    // Guesses at the staff account are also counted in total, whoever sends
    // them. A guess with another name can never work, so it counts only
    // against the visitor who sent it: someone who does not know the staff
    // name cannot use up the total and keep staff out. Both kinds do the same
    // database work.
    const total = given.nameMatches
      ? { bucket: 'sign-in-all', limit: WRONG_SIGN_INS_PER_HOUR }
      : { bucket: 'sign-in-other', limit: NEVER_REFUSED };
    if (!(await takeCount(hour, total.bucket, 'all', total.limit))) throw guardError('too_many_sign_ins');

    if (given.nameMatches && given.passwordMatches) {
      // A sign-in that succeeded was not a guess: it does not count.
      await Promise.all([giveBack(quarterHour, 'sign-in', subject), giveBack(hour, total.bucket, 'all')]);
      const token = await startSession();
      context.setCookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS);
      signedIn = true;
    }
  } catch (error) {
    if (error instanceof GuardError) return { success: false, message: error.message };
    console.error('Error in action login:', describeError(error));
    return { success: false, message: 'Sign-in is not available right now. Please try again later.' };
  }

  // redirect() works by throwing, so it stays outside the try block above.
  if (signedIn) redirect('/admin');
  return { success: false, message: 'Invalid username or password.' };
}

export async function logout(): Promise<void> {
  try {
    const context = await getRequestContext();
    if (context) {
      const token = context.getCookie(SESSION_COOKIE);
      context.setCookie(SESSION_COOKIE, '', 0);
      await endSession(token);
    }
  } catch (error) {
    console.error('Error in action logout:', describeError(error));
  }
  redirect('/login');
}
