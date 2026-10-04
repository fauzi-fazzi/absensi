/** Rate limiter in-memory (NFR-SEC-11). */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limitPerMin: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowMs = 60_000;
  let arr = buckets.get(key);
  if (!arr) { arr = []; buckets.set(key, arr); }
  while (arr.length && arr[0] < now - windowMs) arr.shift();
  if (arr.length >= limitPerMin) {
    return { ok: false, retryAfterSec: Math.ceil((arr[0] + windowMs - now) / 1000) };
  }
  arr.push(now);
  return { ok: true, retryAfterSec: 0 };
}

// pembersihan berkala bucket kosong
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of buckets) {
    while (arr.length && arr[0] < now - 60_000) arr.shift();
    if (!arr.length) buckets.delete(k);
  }
}, 60_000).unref?.();

export function resetRateLimits() { buckets.clear(); }
