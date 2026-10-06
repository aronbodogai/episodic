/** Web version of kv.ts, backed by localStorage. */
export const kv = {
  get: (key: string): string | null => globalThis.localStorage?.getItem(key) ?? null,
  set: (key: string, value: string): void => globalThis.localStorage?.setItem(key, value),
  remove: (key: string): void => globalThis.localStorage?.removeItem(key),
};

export const authStorage = {
  getItem: async (key: string) => kv.get(key),
  setItem: async (key: string, value: string) => kv.set(key, value),
  removeItem: async (key: string) => kv.remove(key),
};
