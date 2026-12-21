import type { RateLimitDecision, RateLimiterOptions, SlidingWindowRateLimiter } from '../types';

/**
 * In-memory sliding-window rate limiter suitable for protecting AI generation endpoints
 * in Node or Edge workers without external database dependencies.
 */
export function createSlidingWindowRateLimiter(
  options: RateLimiterOptions = {},
): SlidingWindowRateLimiter {
  const maxRequests = Math.max(1, Math.floor(options.maxRequests ?? 12));
  const windowMs = Math.max(1, Math.floor(options.windowMs ?? 60_000));
  const buckets = new Map<string, number[]>();

  return {
    check(key: string, nowMs = Date.now()): RateLimitDecision {
      const existing = buckets.get(key) ?? [];
      const active = existing.filter((ts) => nowMs - ts < windowMs);

      if (active.length >= maxRequests) {
        buckets.set(key, active);
        const oldest = active[0];
        const resetAtMs = oldest + windowMs;
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)),
          resetAtMs,
        };
      }

      active.push(nowMs);
      buckets.set(key, active);
      return {
        allowed: true,
        remaining: maxRequests - active.length,
        retryAfterSec: 0,
        resetAtMs: active[0] + windowMs,
      };
    },

    reset(key?: string): void {
      if (key === undefined) {
        buckets.clear();
      } else {
        buckets.delete(key);
      }
    },
  };
}
