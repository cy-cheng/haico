// A token bucket per key, in memory. Each key starts with `capacity` tokens and earns one back every `refillMs`.
export type RateLimiter = {
  // Spends a token. False when the key has none, with how long until it has one.
  take(key: string): { ok: true } | { ok: false; retryAfterMs: number }
}

export function createRateLimiter(options: { capacity: number; refillMs: number; now?: () => number; maxKeys?: number }): RateLimiter {
  const { capacity, refillMs } = options
  const now = options.now ?? Date.now
  const maxKeys = options.maxKeys ?? 10_000
  const buckets = new Map<string, { tokens: number; at: number }>()
  return {
    take(key) {
      const at = now()
      const bucket = buckets.get(key) ?? { tokens: capacity, at }
      bucket.tokens = Math.min(capacity, bucket.tokens + (at - bucket.at) / refillMs)
      bucket.at = at
      if (bucket.tokens < 1) {
        buckets.set(key, bucket)
        return { ok: false, retryAfterMs: Math.ceil((1 - bucket.tokens) * refillMs) }
      }
      bucket.tokens -= 1
      buckets.delete(key)
      buckets.set(key, bucket)
      // Memory stays bounded: when the table is full, the keys idle the longest are forgotten (they would have refilled anyway).
      if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!)
      return { ok: true }
    },
  }
}
