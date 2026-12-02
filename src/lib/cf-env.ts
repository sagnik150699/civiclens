import * as runtime from 'cloudflare:workers';
import { env } from 'cloudflare:workers';

/**
 * The slice of the D1 API the store uses. Declared structurally so the store
 * can be unit-tested against a fake without the Workers runtime types.
 */
export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface SqlDatabase {
  prepare(query: string): SqlStatement;
  batch(statements: SqlStatement[]): Promise<unknown[]>;
}

/** The slice of the R2 API the photo store uses. */
export interface StoredObject {
  body: ReadableStream;
  size: number;
}

export interface ObjectBucket {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<unknown>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
}

/** Reads a text variable or secret bound to the Worker (falls back to process.env locally). */
export function readEnv(name: string): string | undefined {
  const bound = (env as unknown as Record<string, unknown>)[name];
  if (typeof bound === 'string' && bound.length > 0) return bound;
  const fromProcess = typeof process !== 'undefined' ? process.env?.[name] : undefined;
  return fromProcess && fromProcess.length > 0 ? fromProcess : undefined;
}

/**
 * True in the deployed Worker. Either sign is enough: the code was built for
 * production, or the Worker was deployed in production mode. Local dev and
 * tests show neither. Asked on every call, so a build that was made or
 * deployed the wrong way still keeps the production rules.
 */
export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production' || readEnv('DEPLOY_MODE') === 'production';
}

/**
 * Lets work that has started run to its end (for up to 30 seconds) even when
 * the visitor disconnects first. Without it the runtime drops the request's
 * pending work at that moment, which could leave a stored photo without its
 * report.
 */
export function keepAlive(work: Promise<unknown>): void {
  const settled = work.then(
    () => undefined,
    () => undefined
  );
  try {
    (runtime as { waitUntil?: (promise: Promise<unknown>) => void }).waitUntil?.(settled);
  } catch {
    // No request is in progress (module start-up, unit tests): nothing to extend.
  }
}

/** The D1 database that holds the reports, the counters and the staff sessions. */
export function getDb(): SqlDatabase | undefined {
  const db = (env as unknown as { DB?: SqlDatabase }).DB;
  return db ?? undefined;
}

/** The private R2 bucket that holds the report photos. */
export function getPhotoBucket(): ObjectBucket | undefined {
  const bucket = (env as unknown as { PHOTOS?: ObjectBucket }).PHOTOS;
  return bucket ?? undefined;
}
