import { RateLimitError } from "./errors";

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
}

export interface RateLimiter {
  consume(
    key: string,
    limit: number,
    windowMs: number
  ): Promise<RateLimitDecision>;
}

/**
 * In-memory sliding-window rate limiter for single-instance/dev use.
 */
export class MemorySlidingWindowRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, number[]>();

  async consume(
    key: string,
    limit: number,
    windowMs: number
  ): Promise<RateLimitDecision> {
    const now = Date.now();
    const cutoff = now - windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= limit) {
      const oldest = active[0] ?? now;
      this.buckets.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        resetAtMs: oldest + windowMs,
      };
    }

    active.push(now);
    this.buckets.set(key, active);

    return {
      allowed: true,
      remaining: Math.max(0, limit - active.length),
      resetAtMs: now + windowMs,
    };
  }
}

/**
 * Distributed fixed-window counter backed by Upstash Redis REST API.
 */
export class UpstashRestRateLimiter implements RateLimiter {
  constructor(
    private readonly restUrl: string,
    private readonly restToken: string
  ) {}

  async consume(
    key: string,
    limit: number,
    windowMs: number
  ): Promise<RateLimitDecision> {
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
    const bucketKey = `hmt:rl:${key}:${Math.floor(Date.now() / windowMs)}`;

    const res = await fetch(`${this.restUrl.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.restToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", bucketKey],
        ["EXPIRE", bucketKey, windowSec],
      ]),
    });

    if (!res.ok) {
      throw new Error(`Upstash rate limit error: ${res.status}`);
    }

    const data = (await res.json()) as Array<{ result?: number }>;
    const count = Number(data[0]?.result ?? 1);
    const resetAtMs = (Math.floor(Date.now() / windowMs) + 1) * windowMs;

    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetAtMs,
    };
  }
}

const memoryFallback = new MemorySlidingWindowRateLimiter();

export function getActiveRateLimiter(): RateLimiter {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    return new UpstashRestRateLimiter(url, token);
  }
  return memoryFallback;
}

export async function enforceRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  limiter: RateLimiter = getActiveRateLimiter()
): Promise<void> {
  const decision = await limiter.consume(key, limit, windowMs);
  if (!decision.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((decision.resetAtMs - Date.now()) / 1000)
    );
    throw new RateLimitError(
      `Rate limit exceeded. Retry in ${retryAfterSeconds}s.`,
      retryAfterSeconds
    );
  }
}
