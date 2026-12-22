/**
 * Keeps the sign-in session in the system keychain, in the shape Supabase Auth expects.
 *
 * A session is 2 to 4 KB, and some iOS versions refuse keychain values over 2 KB, so it's split
 * into parts. A marker in the app's own storage says which parts are current: `<generation>:<count>`.
 * New parts are written before the marker moves to them, so an interrupted save leaves the old
 * session in place. The marker also covers a reinstall on iOS, where the keychain outlives the app:
 * without it, the old parts are ignored.
 */

export interface AsyncStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** UTF-8 can take 3 bytes for one of these characters, so this stays under 2,048 bytes. */
const PART_LENGTH = 680;

export function sessionStorage(keychain: AsyncStore, plain: AsyncStore, generation: () => string): AsyncStore {
  const markerKey = (key: string) => `keychain:${key}`;
  const partKey = (key: string, gen: string, i: number) => `${key}.${gen}.${i}`;

  async function marker(key: string): Promise<{ gen: string; count: number } | null> {
    const [gen, count] = ((await plain.getItem(markerKey(key))) ?? '').split(':');
    return gen && Number(count) > 0 ? { gen, count: Number(count) } : null;
  }

  async function dropParts(key: string, old: { gen: string; count: number } | null): Promise<void> {
    if (!old) return;
    await Promise.all(Array.from({ length: old.count }, (_, i) => keychain.removeItem(partKey(key, old.gen, i)).catch(() => {})));
  }

  async function setItem(key: string, value: string): Promise<void> {
    const old = await marker(key);
    const gen = generation();
    const count = Math.max(1, Math.ceil(value.length / PART_LENGTH));
    for (let i = 0; i < count; i++) {
      await keychain.setItem(partKey(key, gen, i), value.slice(i * PART_LENGTH, (i + 1) * PART_LENGTH));
    }
    await plain.setItem(markerKey(key), `${gen}:${count}`);
    await plain.removeItem(key);
    await dropParts(key, old);
  }

  return {
    async getItem(key) {
      const current = await marker(key);
      if (current) {
        const parts = await Promise.all(Array.from({ length: current.count }, (_, i) => keychain.getItem(partKey(key, current.gen, i))));
        // A missing part means the keychain was cleared, as after restoring a backup: signed out.
        return parts.every((p) => p !== null) ? parts.join('') : null;
      }
      // Earlier releases kept the session in the app's own storage. Move it on first use.
      const legacy = await plain.getItem(key);
      if (legacy !== null) await setItem(key, legacy).catch(() => {});
      return legacy;
    },
    setItem,
    async removeItem(key) {
      const old = await marker(key);
      await plain.removeItem(markerKey(key));
      await plain.removeItem(key);
      await dropParts(key, old);
    },
  };
}
