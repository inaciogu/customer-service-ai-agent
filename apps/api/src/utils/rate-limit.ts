/** Fixed-window counter. Returns the seconds to wait, or 0 when the request is allowed. */
export function rateLimiter(max: number, windowMs = 60_000, capacity = 10_000) {
  const entries = new Map<string, { count: number; until: number }>();
  return (key: string): number => {
    const now = Date.now();
    // Every window has the same length, so insertion order is also expiry order.
    for (const [name, entry] of entries) {
      if (entry.until > now) break;
      entries.delete(name);
    }
    let entry = entries.get(key);
    if (!entry) {
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
      entry = { count: 0, until: now + windowMs };
      entries.set(key, entry);
    }
    if (entry.count >= max) return Math.max(1, Math.ceil((entry.until - now) / 1000));
    entry.count++;
    return 0;
  };
}
