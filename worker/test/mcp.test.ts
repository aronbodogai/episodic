import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { handleMcp, readClaims, type McpDeps } from '../src/mcp.ts';

const USER = '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f';

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'ES256', typ: 'JWT' })}.${part(claims)}.signature`;
}

const future = Math.floor(Date.now() / 1000) + 3600;
const AGENT_TOKEN = jwt({ sub: USER, exp: future, client_id: 'client-1', role: 'authenticated', scope: 'openid' });
const APP_TOKEN = jwt({ sub: USER, exp: future, role: 'authenticated' });

interface Fake {
  plus?: boolean;
  /** Supabase's answer to /auth/v1/user. */
  user?: () => Response;
}

function env(fake: Fake = {}) {
  const calls: { url: string; auth: string | null }[] = [];
  const deps: McpDeps = {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    TMDB_BASE_URL: 'https://tmdb.test/3',
    TMDB_READ_TOKEN: 'tmdb-token',
    fetch: (async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      const auth = new Headers(init.headers).get('Authorization');
      calls.push({ url: input, auth });
      if (url.pathname === '/auth/v1/user') return fake.user?.() ?? Response.json({ id: USER });
      if (url.pathname === '/rest/v1/rpc/is_plus') return Response.json(fake.plus ?? true);
      if (url.pathname === '/rest/v1/tracked') {
        return Response.json([
          { type: 'tv', tmdb_id: 1396, name: 'Breaking Bad', year: 2008, state: 'completed', rating: 5, remind: false, watched_at: '2024-01-02', added_at: '2023-01-01T00:00:00Z', updated_at: '2024-01-02T00:00:00Z' },
        ]);
      }
      if (url.pathname === '/rest/v1/watched_episodes') {
        return Response.json([
          { season: 1, episode: 1, watched_at: '2024-01-01T20:00:00Z' },
          { season: 1, episode: 2, watched_at: '2024-01-03T20:00:00Z' },
        ]);
      }
      if (url.pathname === '/3/search/multi') {
        return Response.json({
          results: [
            { id: 1396, media_type: 'tv', name: 'Breaking Bad', first_air_date: '2008-01-20', overview: 'A teacher turns to crime.' },
            { id: 17419, media_type: 'person', name: 'Bryan Cranston' },
          ],
        });
      }
      if (url.pathname === '/3/tv/999') return new Response('{}', { status: 404 });
      return new Response('unexpected', { status: 500 });
    }) as unknown as typeof fetch,
  };
  return { deps, calls };
}

function rpc(body: unknown, token?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'Mcp-Protocol-Version': '2025-06-18',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request('https://mcp.test/mcp', { method: 'POST', headers, body: JSON.stringify(body) });
}

/** The JSON-RPC message in a response, whether it came as JSON or as one SSE event. */
async function message(res: Response): Promise<{ result?: any; error?: any }> {
  const body = await res.text();
  if ((res.headers.get('Content-Type') ?? '').includes('text/event-stream')) {
    const data = body.split('\n').find((line) => line.startsWith('data: '));
    assert.ok(data, `no SSE data in ${body}`);
    return JSON.parse(data.slice(6));
  }
  return JSON.parse(body);
}

const call = (name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

describe('handleMcp', () => {
  it('points agents at Supabase Auth to sign in', async () => {
    const { deps } = env();
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const res = await handleMcp(new Request(`https://mcp.test${path}`), deps);
      assert.equal(res.status, 200);
      assert.deepEqual((await res.json()).authorization_servers, ['https://project.supabase.co/auth/v1']);
    }
  });

  it('answers 401 with where to sign in when there is no token, without asking Supabase', async () => {
    const { deps, calls } = env();
    const res = await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), deps);
    assert.equal(res.status, 401);
    assert.match(res.headers.get('WWW-Authenticate') ?? '', /resource_metadata="https:\/\/mcp\.test\/\.well-known\/oauth-protected-resource\/mcp"/);
    assert.equal(calls.length, 0);
  });

  it("refuses the app's own sessions, which carry no OAuth client", async () => {
    const { deps, calls } = env();
    const res = await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, APP_TOKEN), deps);
    assert.equal(res.status, 401);
    assert.equal(calls.length, 0);
  });

  it('refuses tokens Supabase no longer accepts', async () => {
    const { deps } = env({ user: () => new Response('{}', { status: 401 }) });
    const res = await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, AGENT_TOKEN), deps);
    assert.equal(res.status, 401);
  });

  it('lists only read-only tools', async () => {
    const { deps } = env();
    const { result } = await message(await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, AGENT_TOKEN), deps));
    const names = result.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, ['get_movie', 'get_season', 'get_show', 'get_watched_episodes', 'search_library', 'search_titles']);
    for (const t of result.tools) assert.equal(t.annotations.readOnlyHint, true);
  });

  it('searches TMDB with the server token and leaves out people', async () => {
    const { deps, calls } = env();
    const { result } = await message(await handleMcp(rpc(call('search_titles', { query: 'breaking bad' }), AGENT_TOKEN), deps));
    const data = JSON.parse(result.content[0].text);
    assert.deepEqual(data.results.map((r: { tmdb_id: number }) => r.tmdb_id), [1396]);
    assert.equal(data.results[0].year, 2008);
    assert.equal(calls.find((c) => c.url.includes('/search/multi'))?.auth, 'Bearer tmdb-token');
  });

  it('reads the library as the signed-in person, so row level security applies', async () => {
    const { deps, calls } = env();
    const { result } = await message(await handleMcp(rpc(call('search_library', { query: 'bad*,(x)' }), AGENT_TOKEN), deps));
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.titles[0].title, 'Breaking Bad');
    const read = calls.find((c) => c.url.includes('/rest/v1/tracked'));
    assert.equal(read?.auth, `Bearer ${AGENT_TOKEN}`);
    // Filter syntax in the query can't change the request.
    assert.equal(new URL(read!.url).searchParams.get('name'), 'ilike.*bad   x*');
  });

  it('explains when the account has no Plus instead of returning an empty library', async () => {
    const { deps } = env({ plus: false });
    const { result } = await message(await handleMcp(rpc(call('get_watched_episodes', { tmdb_id: 1396 }), AGENT_TOKEN), deps));
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Plus/);
  });

  it('sums up watched episodes', async () => {
    const { deps } = env();
    const { result } = await message(await handleMcp(rpc(call('get_watched_episodes', { tmdb_id: 1396 }), AGENT_TOKEN), deps));
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.watched, 2);
    assert.deepEqual(data.last_watched, { season: 1, episode: 2, watched_at: '2024-01-03T20:00:00Z' });
  });

  it('tells the agent when a title id is unknown', async () => {
    const { deps } = env();
    const { result } = await message(await handleMcp(rpc(call('get_show', { tmdb_id: 999 }), AGENT_TOKEN), deps));
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /no title with that id/);
  });
});

describe('readClaims', () => {
  it('reads base64url claims and rejects anything else', () => {
    assert.equal(readClaims(AGENT_TOKEN)?.client_id, 'client-1');
    assert.equal(readClaims('not-a-token'), null);
    assert.equal(readClaims('a.!!!.c'), null);
  });
});
