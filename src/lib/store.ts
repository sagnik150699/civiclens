import 'server-only';

import { getDb, keepAlive, type SqlDatabase } from '@/lib/cf-env';
import type { IssueReport } from '@/lib/data';
import { describeError, guardError } from '@/lib/errors';
import {
  ISSUE_CATEGORY_VALUES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  NEW_ISSUE_NOTE,
  NEW_ISSUE_PRIORITY,
  NEW_ISSUE_STATUS,
  type IssueCategory,
  type IssuePriority,
  type IssueStatus,
} from '@/lib/issue-values';

/**
 * The site's database (Cloudflare D1):
 *
 * - `issues`          the reports.
 * - `counters`        how often something happened in a period, per visitor or
 *                     in total. The visitor is a salted hash, never an address.
 * - `staff_sessions`  the signed-in staff sessions (a hash of each token).
 *
 * A missing or failing database refuses the request. Nothing here is ever
 * skipped because it could not be counted.
 */

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS issues (
     id TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL,
     category TEXT NOT NULL,
     description TEXT NOT NULL,
     address TEXT NOT NULL,
     lat REAL NOT NULL DEFAULT 0,
     lng REAL NOT NULL DEFAULT 0,
     photo_key TEXT,
     photo_type TEXT,
     photo_bytes INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL,
     priority TEXT NOT NULL,
     reason TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS issues_by_time ON issues (created_at)`,
  `CREATE TABLE IF NOT EXISTS counters (
     period TEXT NOT NULL,
     bucket TEXT NOT NULL,
     subject TEXT NOT NULL,
     used INTEGER NOT NULL DEFAULT 0,
     expires_at INTEGER NOT NULL,
     PRIMARY KEY (period, bucket, subject)
   )`,
  `CREATE TABLE IF NOT EXISTS staff_sessions (
     token_hash TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   )`,
];

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** How much the demo may hold. New reports are refused beyond this. */
export const STORE_LIMITS = {
  reports: 2000,
  photoBytes: 2 * 1024 * 1024 * 1024,
} as const;

/** The dashboard shows the newest reports up to this many. */
export const DASHBOARD_REPORTS = 500;

let schemaReady: Promise<void> | null = null;

function ensureSchema(db: SqlDatabase): Promise<void> {
  if (!schemaReady) {
    schemaReady = db
      .batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)))
      .then(() => undefined)
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  return schemaReady;
}

/** The database, ready to use. Throws the "unavailable" refusal when there is none. */
async function openStore(): Promise<SqlDatabase> {
  const db = getDb();
  if (!db) throw guardError('unavailable');
  try {
    await ensureSchema(db);
  } catch (error) {
    console.error('The database is not reachable:', describeError(error));
    throw guardError('unavailable');
  }
  return db;
}

/** Runs one piece of database work; a failure becomes the "unavailable" refusal. */
async function withStore<T>(label: string, work: (db: SqlDatabase) => Promise<T>): Promise<T> {
  const db = await openStore();
  try {
    return await work(db);
  } catch (error) {
    console.error(`${label} failed:`, describeError(error));
    throw guardError('unavailable');
  }
}

// ---------------------------------------------------------------------------
// Counters
// ---------------------------------------------------------------------------

/** A stretch of time a counter belongs to, and when its row may be deleted. */
export type CounterPeriod = { key: string; expiresAt: number };

/** The current UTC day. */
export function dayPeriod(now: number = Date.now()): CounterPeriod {
  const start = Math.floor(now / DAY_MS) * DAY_MS;
  return { key: `d:${new Date(start).toISOString().slice(0, 10)}`, expiresAt: start + 2 * DAY_MS };
}

/** The current UTC hour. */
export function hourPeriod(now: number = Date.now()): CounterPeriod {
  const start = Math.floor(now / HOUR_MS) * HOUR_MS;
  return { key: `h:${new Date(start).toISOString().slice(0, 13)}`, expiresAt: start + 2 * HOUR_MS };
}

/** The current quarter of an hour. */
export function quarterHourPeriod(now: number = Date.now()): CounterPeriod {
  const index = Math.floor(now / (15 * MINUTE_MS));
  return { key: `q:${index}`, expiresAt: (index + 2) * 15 * MINUTE_MS };
}

/**
 * Counts one use and reports whether it was still within the limit. The count
 * and the check are one statement, so requests arriving together cannot all
 * squeeze under the limit.
 */
export async function takeCount(
  period: CounterPeriod,
  bucket: string,
  subject: string,
  limit: number
): Promise<boolean> {
  const row = await withStore('Counter update', (db) =>
    db
      .prepare(
        `INSERT INTO counters (period, bucket, subject, used, expires_at) VALUES (?1, ?2, ?3, 1, ?4)
         ON CONFLICT(period, bucket, subject) DO UPDATE SET used = counters.used + 1
         WHERE counters.used < ?5
         RETURNING used`
      )
      .bind(period.key, bucket, subject, period.expiresAt, limit)
      .first<{ used: number }>()
  );
  cleanUpWhenDue();
  return row !== null && limit > 0;
}

/** Takes one use back off a counter. A failure only leaves the count, which errs on the strict side. */
export async function giveBack(period: CounterPeriod, bucket: string, subject: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    await db
      .prepare(
        `UPDATE counters SET used = MAX(0, used - 1)
          WHERE period = ?1 AND bucket = ?2 AND subject = ?3`
      )
      .bind(period.key, bucket, subject)
      .run();
  } catch (error) {
    console.error('A counter could not be lowered:', describeError(error));
  }
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

type IssueRow = {
  id: string;
  created_at: number;
  category: string;
  description: string;
  address: string;
  lat: number;
  lng: number;
  photo_key: string | null;
  photo_type: string | null;
  status: string;
  priority: string;
  reason: string;
};

const ISSUE_COLUMNS =
  'id, created_at, category, description, address, lat, lng, photo_key, photo_type, status, priority, reason';

function oneOf<T extends string>(allowed: readonly T[], value: string, fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Where signed-in staff fetch a report's photo from. */
export function photoPath(issueId: string): string {
  return `/admin/photos/${issueId}`;
}

function toReport(row: IssueRow): IssueReport {
  return {
    id: row.id,
    description: row.description,
    category: oneOf<IssueCategory>(ISSUE_CATEGORY_VALUES, row.category, ISSUE_CATEGORY_VALUES[0]),
    location: { lat: Number(row.lat) || 0, lng: Number(row.lng) || 0 },
    address: row.address,
    photoUrl: row.photo_key ? photoPath(row.id) : null,
    status: oneOf<IssueStatus>(ISSUE_STATUSES, row.status, NEW_ISSUE_STATUS),
    priority: oneOf<IssuePriority>(ISSUE_PRIORITIES, row.priority, NEW_ISSUE_PRIORITY),
    reason: row.reason,
    createdAt: new Date(Number(row.created_at)),
  };
}

export type NewIssue = {
  id: string;
  createdAt: number;
  category: IssueCategory;
  description: string;
  address: string;
  lat: number;
  lng: number;
  photoKey: string | null;
  photoType: string | null;
  photoBytes: number;
};

/** Whether the demo still has room for one more report with a photo of this size. */
export async function hasRoomFor(photoBytes: number): Promise<boolean> {
  const row = await withStore('Room check', (db) =>
    db
      .prepare(`SELECT COUNT(*) AS reports, COALESCE(SUM(photo_bytes), 0) AS bytes FROM issues`)
      .first<{ reports: number; bytes: number }>()
  );
  const reports = Number(row?.reports ?? 0);
  const bytes = Number(row?.bytes ?? 0);
  return reports < STORE_LIMITS.reports && bytes + photoBytes <= STORE_LIMITS.photoBytes;
}

/**
 * Stores a report. Returns false, storing nothing, when the demo is full: the
 * room check is part of the insert itself, so reports arriving together cannot
 * overfill it.
 */
export async function insertIssue(issue: NewIssue): Promise<boolean> {
  const row = await withStore('Report insert', (db) =>
    db
      .prepare(
        `INSERT INTO issues
           (id, created_at, category, description, address, lat, lng,
            photo_key, photo_type, photo_bytes, status, priority, reason)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13
          WHERE (SELECT COUNT(*) FROM issues) < ?14
            AND (SELECT COALESCE(SUM(photo_bytes), 0) FROM issues) + ?10 <= ?15
         RETURNING id`
      )
      .bind(
        issue.id,
        issue.createdAt,
        issue.category,
        issue.description,
        issue.address,
        issue.lat,
        issue.lng,
        issue.photoKey,
        issue.photoType,
        issue.photoBytes,
        NEW_ISSUE_STATUS,
        NEW_ISSUE_PRIORITY,
        NEW_ISSUE_NOTE,
        STORE_LIMITS.reports,
        STORE_LIMITS.photoBytes
      )
      .first<{ id: string }>()
  );
  return row !== null;
}

/** The newest reports, newest first. */
export async function listIssues(limit: number = DASHBOARD_REPORTS): Promise<IssueReport[]> {
  const result = await withStore('Report list', (db) =>
    db
      .prepare(`SELECT ${ISSUE_COLUMNS} FROM issues ORDER BY created_at DESC, id LIMIT ?1`)
      .bind(limit)
      .all<IssueRow>()
  );
  return result.results.map(toReport);
}

export async function countIssues(): Promise<number> {
  const row = await withStore('Report count', (db) =>
    db.prepare(`SELECT COUNT(*) AS reports FROM issues`).first<{ reports: number }>()
  );
  return Number(row?.reports ?? 0);
}

/** Sets a report's status. Returns the changed report, or null when there is no such report. */
export async function setIssueStatus(id: string, status: IssueStatus): Promise<IssueReport | null> {
  const row = await withStore('Status update', (db) =>
    db
      .prepare(`UPDATE issues SET status = ?2 WHERE id = ?1 RETURNING ${ISSUE_COLUMNS}`)
      .bind(id, status)
      .first<IssueRow>()
  );
  return row ? toReport(row) : null;
}

export type IssueDetails = {
  status: IssueStatus;
  priority: IssuePriority;
  reason: string;
  address: string;
  lat: number;
  lng: number;
};

/** Saves staff edits to a report. Returns the changed report, or null when there is no such report. */
export async function setIssueDetails(id: string, details: IssueDetails): Promise<IssueReport | null> {
  const row = await withStore('Report update', (db) =>
    db
      .prepare(
        `UPDATE issues
            SET status = ?2, priority = ?3, reason = ?4, address = ?5, lat = ?6, lng = ?7
          WHERE id = ?1
         RETURNING ${ISSUE_COLUMNS}`
      )
      .bind(id, details.status, details.priority, details.reason, details.address, details.lat, details.lng)
      .first<IssueRow>()
  );
  return row ? toReport(row) : null;
}

/** Deletes a report. Returns its photo's storage key (or null), or undefined when there is no such report. */
export async function removeIssue(id: string): Promise<{ photoKey: string | null } | undefined> {
  const row = await withStore('Report delete', (db) =>
    db
      .prepare(`DELETE FROM issues WHERE id = ?1 RETURNING photo_key`)
      .bind(id)
      .first<{ photo_key: string | null }>()
  );
  return row ? { photoKey: row.photo_key } : undefined;
}

/** Where a report's photo is stored and what kind of image it is, or null when it has none. */
export async function findIssuePhoto(id: string): Promise<{ key: string; type: string } | null> {
  const row = await withStore('Photo lookup', (db) =>
    db
      .prepare(`SELECT photo_key, photo_type FROM issues WHERE id = ?1`)
      .bind(id)
      .first<{ photo_key: string | null; photo_type: string | null }>()
  );
  return row?.photo_key && row.photo_type ? { key: row.photo_key, type: row.photo_type } : null;
}

// ---------------------------------------------------------------------------
// Staff sessions
// ---------------------------------------------------------------------------

/** Sessions kept at once. Signing in again beyond this ends the oldest ones. */
const SESSIONS_KEPT = 5;

export async function saveSession(tokenHash: string, expiresAt: number, now: number = Date.now()): Promise<void> {
  await withStore('Session save', async (db) => {
    await db.batch([
      db.prepare(`DELETE FROM staff_sessions WHERE expires_at <= ?1`).bind(now),
      db
        .prepare(`INSERT INTO staff_sessions (token_hash, created_at, expires_at) VALUES (?1, ?2, ?3)`)
        .bind(tokenHash, now, expiresAt),
      db
        .prepare(
          `DELETE FROM staff_sessions WHERE token_hash NOT IN (
             SELECT token_hash FROM staff_sessions ORDER BY created_at DESC, token_hash LIMIT ?1
           )`
        )
        .bind(SESSIONS_KEPT),
    ]);
  });
}

export async function hasSession(tokenHash: string, now: number = Date.now()): Promise<boolean> {
  const row = await withStore('Session lookup', (db) =>
    db
      .prepare(`SELECT 1 AS found FROM staff_sessions WHERE token_hash = ?1 AND expires_at > ?2`)
      .bind(tokenHash, now)
      .first<{ found: number }>()
  );
  return row !== null;
}

export async function dropSession(tokenHash: string): Promise<void> {
  await withStore('Session delete', (db) =>
    db.prepare(`DELETE FROM staff_sessions WHERE token_hash = ?1`).bind(tokenHash).run()
  );
}

// ---------------------------------------------------------------------------
// Clean-up
// ---------------------------------------------------------------------------

let lastPruneAt = 0;

/**
 * Deletes rows that are past their keep time: at most once an hour per Worker
 * instance, and allowed to finish after the response has gone out. Every
 * count asks for it, and so does every page view, so the clean-up does not
 * wait for the next report or sign-in.
 */
export function cleanUpWhenDue(): void {
  const now = Date.now();
  if (now - lastPruneAt < HOUR_MS) return;
  lastPruneAt = now;
  keepAlive(prune(now));
}

async function prune(now: number): Promise<void> {
  if (!getDb()) return;
  try {
    const db = await openStore();
    await db.batch([
      db.prepare(`DELETE FROM counters WHERE expires_at <= ?1`).bind(now),
      db.prepare(`DELETE FROM staff_sessions WHERE expires_at <= ?1`).bind(now),
    ]);
  } catch (error) {
    console.error('Clean-up failed:', describeError(error));
  }
}
