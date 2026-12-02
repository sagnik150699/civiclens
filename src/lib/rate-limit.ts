// Best-effort, in-memory sliding-window rate limiter for server actions.
// Scoped to the server instance; a restart or a different instance simply
// starts a fresh window. The limits that must hold across instances are
// counted in the database (see store.ts); this one only slows a burst.

const hits = new Map<string, number[]>();
const MAX_KEYS = 1000;

/**
 * Keeps the map bounded with a fixed amount of work per call: the oldest
 * entries go first. An entry is moved to the end each time it is used, so the
 * ones dropped are the callers that have been quiet the longest.
 */
function makeRoom(): void {
  while (hits.size >= MAX_KEYS) {
    const oldest = hits.keys().next().value;
    if (oldest === undefined) return;
    hits.delete(oldest);
  }
}

export function isRateLimited(key: string, limit = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const windowStart = now - windowMs;

  const recent = (hits.get(key) ?? []).filter((time) => time > windowStart);
  hits.delete(key);

  if (recent.length >= limit) {
    hits.set(key, recent);
    return true;
  }

  recent.push(now);
  makeRoom();
  hits.set(key, recent);
  return false;
}
