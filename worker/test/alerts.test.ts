import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkShows, CHECKS_PER_RUN, showAlerts, type AlertDeps, type ShowState, type TmdbShow } from '../src/alerts.ts';
import { memoryStore } from './memory-store.ts';

const NOW = Date.UTC(2026, 9, 7, 9, 0);
const DAY = 24 * 60 * 60 * 1000;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';

function tmdb(overrides: Partial<TmdbShow> = {}): TmdbShow {
  return { id: 1, name: 'Night Ferry', status: 'Returning Series', number_of_seasons: 2, last_air_date: '2026-05-01', seasons: [], ...overrides };
}

const seen = (overrides: Partial<ShowState> = {}): ShowState => ({ status: 'Returning Series', seasons: 2, checkedAt: NOW - 2 * DAY, ...overrides });

describe('showAlerts', () => {
  it('stays quiet the first time it sees a show, and when nothing changed', () => {
    assert.deepEqual(showAlerts(undefined, tmdb()), []);
    assert.deepEqual(showAlerts(seen(), tmdb()), []);
  });

  it('announces a new season, with its start date when TMDB has one', () => {
    const [dated] = showAlerts(seen(), tmdb({ number_of_seasons: 3, seasons: [{ season_number: 3, air_date: '2027-03-12' }] }));
    assert.equal(dated.title, 'Night Ferry: season 3 is coming');
    assert.equal(dated.body, 'It starts 12 March 2027.');
    const [undated] = showAlerts(seen(), tmdb({ number_of_seasons: 3 }));
    assert.match(undated.body, /No start date yet/);
  });

  it('tells ended and cancelled apart, once', () => {
    assert.equal(showAlerts(seen(), tmdb({ status: 'Ended' }))[0].title, 'Night Ferry has ended');
    assert.equal(showAlerts(seen(), tmdb({ status: 'Canceled' }))[0].title, 'Night Ferry was cancelled');
    assert.deepEqual(showAlerts(seen({ status: 'Ended' }), tmdb({ status: 'Canceled' })), []);
  });
});

describe('checkShows', () => {
  function fakeEnv(shows: TmdbShow[], states: Map<number, ShowState>, recipients: Record<string, unknown>[]) {
    const store = memoryStore();
    const calls: string[] = [];
    const env: AlertDeps = {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      ALERT_JOB_KEY: 'job-key',
      TMDB_READ_TOKEN: 'tmdb-token',
      STORE: store,
      STATES: {
        load: async () => new Map(states),
        save: async (id, state) => void states.set(id, state),
      },
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push(url);
        if (url.endsWith('/rpc/alert_shows')) return Response.json(shows.map((s) => ({ tmdb_id: s.id, name: s.name })));
        if (url.endsWith('/rpc/alert_recipients')) {
          assert.equal(JSON.parse(String(init?.body)).job_key, 'job-key');
          return Response.json(recipients);
        }
        const id = Number(/\/tv\/(\d+)/.exec(url)?.[1]);
        return Response.json(shows.find((s) => s.id === id));
      }) as unknown as typeof fetch,
    };
    return { env, store, calls, states };
  }

  // Real keys from a browser-like subscription, so the alert can be encrypted for it.
  async function recipient(overrides: Record<string, unknown> = {}) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
    return { tmdb_id: 1, name: 'Night Ferry', new_seasons: true, endings: true, endpoint: ENDPOINT, p256dh: b64(raw), auth: b64(crypto.getRandomValues(new Uint8Array(16))), ...overrides };
  }

  it('queues an encrypted alert for each interested browser and remembers what it saw', async () => {
    const { env, store, states } = fakeEnv([tmdb({ number_of_seasons: 3 })], new Map([[1, seen()]]), [await recipient(), await recipient({ new_seasons: false, endpoint: `${ENDPOINT}2` })]);
    assert.deepEqual(await checkShows(env, NOW), { checked: 1, queued: 1 });
    assert.equal(states.get(1)?.seasons, 3);
    const [[, queued]] = [...store.reminders.entries()];
    assert.equal(queued.length, 1);
    assert.equal(queued[0].kind, 'alert');
    assert.match(queued[0].payload, /^[A-Za-z0-9_-]+$/);
  });

  it('only checks shows not seen for a day, at most a run’s worth', async () => {
    const shows = Array.from({ length: CHECKS_PER_RUN + 10 }, (_, i) => tmdb({ id: i + 1 }));
    const states = new Map<number, ShowState>([[1, seen({ checkedAt: NOW - 1000 })]]);
    const { env, calls } = fakeEnv(shows, states, []);
    const result = await checkShows(env, NOW);
    assert.equal(result.checked, CHECKS_PER_RUN);
    assert.equal(calls.filter((url) => url.includes('/tv/1?')).length, 0);
    assert.ok(calls.length <= CHECKS_PER_RUN + 2);
  });
});
