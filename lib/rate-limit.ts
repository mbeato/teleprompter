/**
 * Tiny fixed-window rate limiter. Per-key (typically per-IP) counter
 * that resets every WINDOW_MS. Stateless from the caller's perspective.
 *
 * In-memory only — fine for a single-process server (local dev, a
 * self-hosted Node instance) but not for horizontally-scaled
 * serverless deployments where each function invocation gets a fresh
 * instance. Swap the Map for Upstash Redis / Vercel KV / similar
 * before deploying behind a real load balancer.
 */

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 10;
const MAX_TRACKED_KEYS = 10_000;

type Bucket = { count: number; windowStart: number };

const buckets = new Map<string, Bucket>();

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export function checkRateLimit(
  key: string,
  now: number = Date.now(),
): RateLimitResult {
  const bucket = buckets.get(key);

  if (!bucket || now - bucket.windowStart >= WINDOW_MS) {
    buckets.set(key, { count: 1, windowStart: now });
    if (buckets.size > MAX_TRACKED_KEYS) sweepStale(now);
    return { allowed: true };
  }

  if (bucket.count >= MAX_REQUESTS) {
    const retryAfterSeconds = Math.ceil(
      (WINDOW_MS - (now - bucket.windowStart)) / 1000,
    );
    return { allowed: false, retryAfterSeconds };
  }

  bucket.count += 1;
  return { allowed: true };
}

function sweepStale(now: number) {
  for (const [key, bucket] of buckets) {
    if (now - bucket.windowStart >= WINDOW_MS) buckets.delete(key);
  }
}

export function _resetForTests() {
  buckets.clear();
}

export const _config = { WINDOW_MS, MAX_REQUESTS };
