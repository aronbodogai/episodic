/** How long a request may take, answer included, before the app gives up on it. */
export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * fetch() that ends. A stalled connection otherwise leaves a spinner on the screen for as long as
 * the system keeps it open. The time covers reading the answer too: the timer isn't cleared once
 * the headers arrive, and aborting a request that has finished does nothing.
 *
 * AbortSignal.timeout() would do, but React Native doesn't have it.
 */
export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const outer = init.signal;
  if (outer?.aborted) controller.abort();
  else outer?.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
}
