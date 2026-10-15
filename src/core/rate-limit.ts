/**
 * Spaces out calls to an API that allows `max` calls in any `windowMs`. Waiters are served in order,
 * so parallel refreshes share one budget instead of each assuming it has the whole limit.
 */
export function rateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  let recent: number[] = [];
  let queue: Promise<unknown> = Promise.resolve();

  async function take(cost: number): Promise<void> {
    for (;;) {
      const t = now();
      recent = recent.filter((start) => t - start < windowMs);
      const over = recent.length + cost - max;
      if (over <= 0) {
        for (let i = 0; i < cost; i++) recent.push(t);
        return;
      }
      // Wait until enough of the oldest calls have left the window.
      await new Promise((resolve) => setTimeout(resolve, recent[over - 1] + windowMs - t));
    }
  }

  /** Resolves when `cost` more calls fit in the window, and counts them. */
  return function slot(cost = 1): Promise<void> {
    const result = queue.then(() => take(Math.min(cost, max)));
    queue = result.catch(() => {});
    return result;
  };
}
