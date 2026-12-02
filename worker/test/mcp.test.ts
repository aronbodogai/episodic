import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { handleMcp, readClaims, type McpDeps } from '../src/mcp.ts';
import { CHARACTER_LIMIT, day, fit, pageInfo } from '../src/mcp-tools.ts';

const USER = '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f';
const ORIGIN = 'http://localhost:8787';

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
  /** TMDB's answer to everything, instead of the canned ones. */
  tmdb?: () => Response;
}

const TRACKED = { type: 'tv', tmdb_id: 1396, name: 'Breaking Bad', year: 2008, state: 'completed', rating: 5, remind: false, watched_at: '2024-01-02', added_at: '2023-01-01T00:00:00Z', updated_at: '2024-01-02T00:00:00Z' };

function env(fake: Fake = {}) {
  const calls: { url: string; auth: string | null; prefer: string | null }[] = [];
  const deps: McpDeps = {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    TMDB_BASE_URL: 'https://tmdb.test/3',
    TMDB_READ_TOKEN: 'tmdb-token',
    fetch: (async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      const headers = new Headers(init.headers);
      calls.push({ url: input, auth: headers.get('Authorization'), prefer: headers.get('Prefer') });
      const counted = (rows: unknown[], total: number) =>
        Response.json(rows, { headers: headers.get('Prefer') === 'count=exact' ? { 'Content-Range': `0-${rows.length - 1}/${total}` } : {} });
      if (url.pathname === '/auth/v1/user') return fake.user?.() ?? Response.json({ id: USER });
      if (url.pathname === '/rest/v1/rpc/is_plus') return Response.json(fake.plus ?? true);
      if (url.pathname === '/rest/v1/tracked') return counted([TRACKED], 30);
      if (url.pathname === '/rest/v1/watched_episodes') {
        if (url.searchParams.get('order') === 'watched_at.desc') return Response.json([{ season: 2, episode: 1, watched_at: '2024-02-01T20:00:00Z' }]);
        return counted(
          [
            { season: 1, episode: 1, watched_at: '2024-01-01T20:00:00Z' },
            { season: 1, episode: 2, watched_at: '2024-01-03T20:00:00Z' },
          ],
          8,
        );
      }
      if (url.hostname === 'tmdb.test' && fake.tmdb) return fake.tmdb();
      if (url.pathname === '/3/search/multi') {
        return Response.json({
          page: 1,
          total_pages: 3,
          total_results: 41,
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

function rpc(body: unknown, token?: string, host?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'Mcp-Protocol-Version': '2025-06-18',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (host) headers.Host = host;
  return new Request(`${ORIGIN}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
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

const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const call = (name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

/** Calls a tool as the signed-in agent and returns its result. */
async function tool(deps: McpDeps, name: string, args: Record<string, unknown>) {
  const { result, error } = await message(await handleMcp(rpc(call(name, args), AGENT_TOKEN), deps));
  assert.equal(error, undefined, JSON.stringify(error));
  return result as { content: { type: string; text: string }[]; structuredContent?: any; isError?: boolean };
}

describe('handleMcp: sign-in', () => {
  it('points agents at Supabase Auth to sign in', async () => {
    const { deps } = env();
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const res = await handleMcp(new Request(`${ORIGIN}${path}`), deps);
      assert.equal(res.status, 200);
      assert.deepEqual((await res.json()).authorization_servers, ['https://project.supabase.co/auth/v1']);
    }
  });

  it('answers 401 with where to sign in when there is no token, without asking Supabase', async () => {
    const { deps, calls } = env();
    const res = await handleMcp(rpc(LIST), deps);
    assert.equal(res.status, 401);
    assert.match(res.headers.get('WWW-Authenticate') ?? '', /resource_metadata="http:\/\/localhost:8787\/\.well-known\/oauth-protected-resource\/mcp"/);
    assert.equal(calls.length, 0);
  });

  it("refuses the app's own sessions, which carry no OAuth client", async () => {
    const { deps, calls } = env();
    assert.equal((await handleMcp(rpc(LIST, APP_TOKEN), deps)).status, 401);
    assert.equal(calls.length, 0);
  });

  it('refuses tokens Supabase no longer accepts', async () => {
    const { deps } = env({ user: () => new Response('{}', { status: 401 }) });
    assert.equal((await handleMcp(rpc(LIST, AGENT_TOKEN), deps)).status, 401);
  });

  it('refuses hosts it does not serve (DNS rebinding)', async () => {
    const { deps, calls } = env();
    const res = await handleMcp(rpc(LIST, AGENT_TOKEN, 'evil.example'), deps);
    assert.equal(res.status, 403);
    assert.equal(calls.length, 0);
    assert.equal((await handleMcp(rpc(LIST, AGENT_TOKEN, 'mcp.episodic.aroncreates.com'), deps)).status, 200);
  });
});

describe('handleMcp: tools', () => {
  it('lists six prefixed, read-only tools with strict inputs', async () => {
    const { deps } = env();
    const { result } = await message(await handleMcp(rpc(LIST, AGENT_TOKEN), deps));
    const names = result.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, [
      'episodic_get_movie',
      'episodic_get_season',
      'episodic_get_show',
      'episodic_get_watched_episodes',
      'episodic_search_library',
      'episodic_search_titles',
    ]);
    for (const t of result.tools) {
      assert.equal(t.annotations.readOnlyHint, true);
      assert.equal(t.annotations.destructiveHint, false);
      assert.equal(t.inputSchema.additionalProperties, false, `${t.name} accepts unknown arguments`);
      assert.ok(t.inputSchema.properties.response_format, `${t.name} has no response_format`);
    }
  });

  it('searches TMDB with the server token, leaves out people, and answers in Markdown', async () => {
    const { deps, calls } = env();
    const result = await tool(deps, 'episodic_search_titles', { query: 'breaking bad' });
    const text = result.content[0].text;
    assert.match(text, /\*\*Breaking Bad\*\* \(2008\): TV show, tmdb_id 1396/);
    assert.doesNotMatch(text, /Cranston/);
    assert.match(text, /call again with page=2/);
    assert.match(text, /Data from TMDB/);
    assert.equal(result.structuredContent, undefined);
    assert.equal(calls.find((c) => c.url.includes('/search/multi'))?.auth, 'Bearer tmdb-token');
  });

  it('answers with structured content when asked for JSON', async () => {
    const { deps } = env();
    const result = await tool(deps, 'episodic_search_titles', { query: 'breaking bad', response_format: 'json' });
    const data = result.structuredContent;
    assert.deepEqual(JSON.parse(result.content[0].text), data);
    assert.deepEqual(data.results.map((r: { tmdb_id: number }) => r.tmdb_id), [1396]);
    assert.equal(data.has_more, true);
    assert.equal(data.next_page, 2);
  });

  it('reads the library as the signed-in person, a page at a time', async () => {
    const { deps, calls } = env();
    const result = await tool(deps, 'episodic_search_library', { query: 'bad*,(x)', limit: 1, offset: 4, response_format: 'json' });
    const data = result.structuredContent;
    assert.equal(data.titles[0].title, 'Breaking Bad');
    assert.deepEqual({ total: data.total, count: data.count, offset: data.offset, has_more: data.has_more, next_offset: data.next_offset }, { total: 30, count: 1, offset: 4, has_more: true, next_offset: 5 });
    const read = calls.find((c) => c.url.includes('/rest/v1/tracked'))!;
    assert.equal(read.auth, `Bearer ${AGENT_TOKEN}`);
    assert.equal(read.prefer, 'count=exact');
    const params = new URL(read.url).searchParams;
    // Filter syntax in the query can't change the request.
    assert.equal(params.get('name'), 'ilike.*bad   x*');
    assert.equal(params.get('limit'), '1');
    assert.equal(params.get('offset'), '4');
  });

  it('says how to get the next page in Markdown', async () => {
    const { deps } = env();
    const text = (await tool(deps, 'episodic_search_library', { limit: 1 })).content[0].text;
    assert.match(text, /30 titles/);
    assert.match(text, /call again with offset=1/);
  });

  it('explains when the account has no Plus instead of returning an empty library', async () => {
    const { deps } = env({ plus: false });
    const result = await tool(deps, 'episodic_get_watched_episodes', { tmdb_id: 1396 });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Plus/);
  });

  it('sums up watched episodes, with the most recent one', async () => {
    const { deps } = env();
    const data = (await tool(deps, 'episodic_get_watched_episodes', { tmdb_id: 1396, response_format: 'json' })).structuredContent;
    assert.equal(data.title, 'Breaking Bad');
    assert.equal(data.total, 8);
    assert.equal(data.episodes.length, 2);
    assert.deepEqual(data.last_watched, { season: 2, episode: 1, watched_at: '2024-02-01T20:00:00Z' });
  });

  it('tells the agent when a title id is unknown, and how to find the right one', async () => {
    const { deps } = env();
    const result = await tool(deps, 'episodic_get_show', { tmdb_id: 999 });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /episodic_search_titles/);
  });

  it('says to wait when TMDB rate limits', async () => {
    const { deps } = env({ tmdb: () => new Response('{}', { status: 429 }) });
    const result = await tool(deps, 'episodic_get_movie', { tmdb_id: 603 });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Wait a few seconds/);
  });

  it("doesn't show the agent internal errors", async () => {
    const { deps } = env({ tmdb: () => new Response('not json', { status: 200 }) });
    const result = await tool(deps, 'episodic_get_movie', { tmdb_id: 603 });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^Something went wrong on the Episodic server/);
  });

  it('rejects arguments the tool does not take', async () => {
    const { deps } = env();
    const result = await tool(deps, 'episodic_get_movie', { tmdb_id: 603, id: 603 });
    assert.equal(result.isError, true);
  });
});

describe('the MCP client', () => {
  it('connects, lists tools and calls one over Streamable HTTP', async () => {
    const { deps } = env();
    const client = new Client({ name: 'self-check', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${AGENT_TOKEN}` } },
      fetch: (input, init) => handleMcp(new Request(input, init), deps),
    });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      assert.equal(tools.length, 6);
      const result = await client.callTool({ name: 'episodic_search_titles', arguments: { query: 'breaking bad', response_format: 'json' } });
      assert.equal(result.isError, undefined);
      assert.equal((result.structuredContent as { results: unknown[] }).results.length, 1);
    } finally {
      await client.close();
    }
  });
});

describe('output helpers', () => {
  it('returns fewer items until the answer fits', () => {
    const items = Array.from({ length: 100 }, (_, i) => 'x'.repeat(1000) + i);
    const rendered = fit(items, 'markdown', (shown) => ({ data: { shown: shown.length }, markdown: shown.join('\n') }));
    assert.ok(rendered.markdown.length <= CHARACTER_LIMIT);
    assert.equal(rendered.data.shown, 13);
  });

  it('describes a page', () => {
    assert.deepEqual(pageInfo(30, 0, 25), { total: 30, count: 25, offset: 0, has_more: true, next_offset: 25 });
    assert.deepEqual(pageInfo(30, 25, 5), { total: 30, count: 5, offset: 25, has_more: false });
  });

  it('writes dates the way people read them, on the stored day', () => {
    assert.equal(day('2013-09-29'), 'Sep 29, 2013');
    assert.equal(day('2024-01-01T23:30:00Z'), 'Jan 1, 2024');
    assert.equal(day(null), null);
  });
});

describe('readClaims', () => {
  it('reads base64url claims and rejects anything else', () => {
    assert.equal(readClaims(AGENT_TOKEN)?.client_id, 'client-1');
    assert.equal(readClaims('not-a-token'), null);
    assert.equal(readClaims('a.!!!.c'), null);
  });
});
