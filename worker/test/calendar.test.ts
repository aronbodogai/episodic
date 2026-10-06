import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { handleCalendar, type CalendarDeps } from '../src/calendar.ts';

const TOKEN = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

function env(answer: () => Response) {
  const calls: { url: string; body: string }[] = [];
  const deps: CalendarDeps = {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return answer();
    }) as unknown as typeof fetch,
  };
  return { deps, calls };
}

const get = (path: string, method = 'GET') => new Request(`https://calendar.test${path}`, { method });

describe('handleCalendar', () => {
  it('serves the feed behind a token as a calendar', async () => {
    const { deps, calls } = env(() => Response.json('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'));
    const res = await handleCalendar(get(`/${TOKEN.toUpperCase()}.ics`), deps);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('Content-Type') ?? '', /^text\/calendar/);
    assert.equal(await res.text(), 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n');
    assert.equal(calls[0].url, 'https://project.supabase.co/rest/v1/rpc/calendar_feed');
    assert.deepEqual(JSON.parse(calls[0].body), { feed_token: TOKEN });
  });

  it('answers 404 for unknown links and anything that isn’t a token, without asking Supabase about the latter', async () => {
    const { deps, calls } = env(() => Response.json(null));
    assert.equal((await handleCalendar(get(`/${TOKEN}.ics`), deps)).status, 404);
    assert.equal((await handleCalendar(get('/../etc/passwd'), deps)).status, 404);
    assert.equal((await handleCalendar(get('/'), deps)).status, 404);
    assert.equal(calls.length, 1);
  });

  it('says to try later when Supabase fails, and refuses other methods', async () => {
    const { deps } = env(() => new Response('oops', { status: 500 }));
    assert.equal((await handleCalendar(get(`/${TOKEN}.ics`), deps)).status, 502);
    assert.equal((await handleCalendar(get(`/${TOKEN}.ics`, 'POST'), deps)).status, 405);
  });
});
