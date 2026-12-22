let asked = false;

/**
 * Asks the browser to keep this site's data. Without that, a browser that runs low on space may
 * delete the library. Chromium and Safari decide by themselves; Firefox asks the person, so call
 * this once there is a library to keep, not on the first visit. Asks once per page load.
 */
export async function keepStorage(): Promise<void> {
  if (asked) return;
  asked = true;
  try {
    if (!navigator.storage?.persist || (await navigator.storage.persisted())) return;
    await navigator.storage.persist();
  } catch {
    // Private windows and old browsers refuse. The library still works, as before.
  }
}
