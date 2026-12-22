import { sessionStorage, type AsyncStore } from '../session-storage';

function memory(limit = Infinity) {
  const data = new Map<string, string>();
  const store: AsyncStore = {
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => {
      if (new TextEncoder().encode(v).length > limit) throw new Error('value too large');
      data.set(k, v);
    },
    removeItem: async (k) => void data.delete(k),
  };
  return { data, store };
}

function setup() {
  const keychain = memory(2048);
  const plain = memory();
  let n = 0;
  return { keychain, plain, storage: sessionStorage(keychain.store, plain.store, () => `g${n++}`) };
}

const session = JSON.stringify({ access_token: 'secret'.repeat(600), name: 'Áron 日本' });

test('a session bigger than one keychain value round-trips, with nothing secret outside the keychain', async () => {
  const { storage, plain } = setup();
  await storage.setItem('sb-auth', session);
  expect(await storage.getItem('sb-auth')).toBe(session);
  expect([...plain.data.values()].join()).not.toContain('secret');
});

test('replacing and removing leaves no old parts behind', async () => {
  const { storage, keychain } = setup();
  await storage.setItem('sb-auth', session);
  await storage.setItem('sb-auth', 'short');
  expect([...keychain.data.values()]).toEqual(['short']);
  await storage.removeItem('sb-auth');
  expect(keychain.data.size).toBe(0);
  expect(await storage.getItem('sb-auth')).toBeNull();
});

test('a session from an earlier release moves to the keychain', async () => {
  const { storage, plain } = setup();
  plain.data.set('sb-auth', session);
  expect(await storage.getItem('sb-auth')).toBe(session);
  expect(plain.data.has('sb-auth')).toBe(false);
  expect(await storage.getItem('sb-auth')).toBe(session);
});

test('an interrupted save keeps the old session', async () => {
  const { storage, keychain } = setup();
  await storage.setItem('sb-auth', 'old');
  const set = keychain.store.setItem;
  let writes = 0;
  keychain.store.setItem = async (k, v) => {
    if (writes++ === 1) throw new Error('app closed');
    await set(k, v);
  };
  await expect(storage.setItem('sb-auth', session)).rejects.toThrow();
  expect(await storage.getItem('sb-auth')).toBe('old');
});

test('after a reinstall, what the keychain still holds is ignored', async () => {
  const { storage, plain } = setup();
  await storage.setItem('sb-auth', session);
  plain.data.clear();
  expect(await storage.getItem('sb-auth')).toBeNull();
});
