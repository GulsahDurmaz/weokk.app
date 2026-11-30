/**
 * A small in-memory rate limiter: at most `max` hits per key within `windowMs`.
 * Enough for one server process; a restart forgets the counts, which only errs on the
 * generous side.
 */
export interface RateLimiter {
  /** Counts one hit for the key. False when the key is over its limit (the hit is not counted). */
  allow(key: string, now?: number): boolean;
}

export function createRateLimiter(max: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();
  let lastSweep = 0;

  return {
    allow(key, now = Date.now()) {
      const since = now - windowMs;
      // Forget addresses that have been quiet for a whole window, so the map cannot grow for ever.
      if (now - lastSweep > windowMs) {
        lastSweep = now;
        for (const [other, times] of hits) if (times.every((at) => at <= since)) hits.delete(other);
      }
      const recent = (hits.get(key) ?? []).filter((at) => at > since);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
  };
}
