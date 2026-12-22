const KEY = 'reloaded-for-missing-file';
const RETRY_AFTER_MS = 60_000;

/**
 * Each screen is its own file, named after its content. A tab that stays open over an update asks
 * for files that are gone, so load the new version. If that doesn't help, as when offline, the
 * error screen stays: this reloads at most once a minute.
 */
export function reloadForMissingFile(error: Error): void {
  if (error.name !== 'AsyncRequireError') return;
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < RETRY_AFTER_MS) return;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return;
  }
  // The server answers index.html for a missing file, and browsers keep files under /_expo/static
  // for a year. Asking again past the cache replaces that answer, in case the file comes back.
  const file = (error as Error & { request?: string }).request;
  const refetched = file ? fetch(file, { cache: 'reload' }).catch(() => {}) : Promise.resolve();
  refetched.then(() => window.location.reload());
}
