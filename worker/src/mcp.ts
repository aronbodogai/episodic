import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
  type AuthInfo,
  type CallToolResult,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { cachedHealth, healthResponse, runChecks, supabase, tmdb } from './health.ts';

/**
 * Episodic's MCP server, at mcp.episodic.aroncreates.com/mcp, so AI agents can search TMDB's
 * catalog and the signed-in person's own library.
 *
 * Sign-in is Supabase Auth's OAuth 2.1 server: the agent finds it through the protected resource
 * metadata below, the person approves it on episodic.aroncreates.com/oauth/consent (the web app's
 * consent screen), and Supabase issues an access token for that person. Every request to /mcp
 * carries that token, which this Worker checks with Supabase before running anything. Library
 * reads go to Supabase with the same token, so row level security decides what the agent sees:
 * only that person's rows, and only while they have Plus. Agent tokens are read-only in the
 * database (public.check_request), and every tool here only reads.
 *
 * Routes:
 *   POST /mcp                                         MCP over Streamable HTTP (stateless)
 *   GET  /.well-known/oauth-protected-resource[/mcp]  where to sign in (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server      Supabase's own metadata, for older clients
 *   GET  /health                                      what the server depends on (see health.ts)
 */

export interface McpDeps {
  SUPABASE_URL: string;
  /** The project's publishable key: public, the same one the app ships with. */
  SUPABASE_PUBLISHABLE_KEY: string;
  TMDB_BASE_URL: string;
  TMDB_READ_TOKEN: string;
  fetch: typeof fetch;
  CF_VERSION_METADATA?: { id: string };
}

const MCP_PATH = '/mcp';
const RESOURCE_METADATA_PATHS = ['/.well-known/oauth-protected-resource', `/.well-known/oauth-protected-resource${MCP_PATH}`];

const INSTRUCTIONS = `Episodic tracks TV shows and movies. Titles are identified by TMDB id and type ("tv" or "movie").
Use search_titles to find a title's id, then get_show, get_season or get_movie for details and air dates.
search_library and get_watched_episodes read the signed-in person's own Episodic library, which is in the cloud only with Episodic Plus.
Everything here is read-only: nothing can be added, changed or marked watched.`;

/** Show and movie data comes from TMDB; their terms ask for this credit wherever it's shown. */
const TMDB_CREDIT = 'Data from TMDB (themoviedb.org). Episodic is not endorsed or certified by TMDB.';

/** Characters that mean something in a PostgREST filter or a LIKE pattern. */
const FILTER_SYNTAX = /[*%_\\,()"]/g;

export const mcpHealth = cachedHealth((env: McpDeps) =>
  runChecks(
    {
      supabase: supabase(true, env.fetch, env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY),
      tmdb: tmdb(true, env.fetch, env.TMDB_BASE_URL, env.TMDB_READ_TOKEN),
    },
    env.CF_VERSION_METADATA?.id ?? null,
  ),
);

/** A tool failure the agent can read and act on, rather than a protocol error. */
class ToolFailure extends Error {}

/** The claims this server reads from a Supabase access token. */
interface TokenClaims {
  sub?: string;
  exp?: number;
  client_id?: string;
  scope?: string;
}

/** Reads a JWT's claims without checking its signature: Supabase checks the token itself. */
export function readClaims(token: string): TokenClaims | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0)))) as unknown;
    return claims && typeof claims === 'object' ? (claims as TokenClaims) : null;
  } catch {
    return null;
  }
}

/**
 * Accepts only tokens from Supabase's OAuth server (they carry the agent's `client_id`), so the
 * app's own sessions can't be pasted into an agent, and asks Supabase whether the token is still
 * good: a session that was signed out or an account that was deleted fails there.
 */
export function supabaseVerifier(env: McpDeps): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token) {
      const claims = readClaims(token);
      if (!claims?.sub || !claims.exp) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Not a Supabase access token.');
      if (!claims.client_id) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Connect through OAuth: app sessions are not accepted here.');
      }
      let res: Response;
      try {
        res = await env.fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
          headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, Accept: 'application/json' },
        });
      } catch {
        throw new OAuthError(OAuthErrorCode.TemporarilyUnavailable, 'Supabase is unavailable.');
      }
      if (res.status === 401 || res.status === 403) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'The token is expired or was revoked.');
      }
      if (!res.ok) throw new OAuthError(OAuthErrorCode.ServerError, `Supabase answered ${res.status}.`);
      const user = (await res.json()) as { id?: string };
      if (user.id !== claims.sub) throw new OAuthError(OAuthErrorCode.InvalidToken, 'The token is for a different user.');
      return {
        token,
        clientId: claims.client_id,
        scopes: (claims.scope ?? '').split(' ').filter(Boolean),
        expiresAt: claims.exp,
        extra: { userId: claims.sub },
      };
    },
  };
}

function text(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] };
}

/** Runs a tool and turns a ToolFailure into an error result the agent sees. */
async function tool(run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return text(await run());
  } catch (error) {
    if (error instanceof ToolFailure) return { ...text(error.message), isError: true };
    console.log(JSON.stringify({ event: 'mcp_tool_failed', message: error instanceof Error ? error.message : String(error) }));
    return { ...text('Something went wrong. Try again in a moment.'), isError: true };
  }
}

const year = (date: string | null | undefined) => (date ? Number(date.slice(0, 4)) || null : null);
const clip = (value: string | null | undefined, max = 400) =>
  value && value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value || null;

interface Episode {
  season_number: number;
  episode_number: number;
  name: string;
  air_date: string | null;
  runtime?: number | null;
  overview?: string;
}

const episode = (e: Episode | null) =>
  e && { season: e.season_number, episode: e.episode_number, name: e.name, air_date: e.air_date };

/** The read-only TMDB and Supabase calls behind the tools, for one signed-in person. */
export function catalog(env: McpDeps, auth: AuthInfo) {
  async function fromTmdb<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const query = new URLSearchParams({ language: 'en-US' });
    for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
    const res = await env.fetch(`${env.TMDB_BASE_URL}${path}?${query}`, {
      headers: { Authorization: `Bearer ${env.TMDB_READ_TOKEN}`, Accept: 'application/json' },
    });
    if (res.status === 404) throw new ToolFailure('TMDB has no title with that id. Check the id and type with search_titles.');
    if (!res.ok) throw new Error(`TMDB answered ${res.status} for ${path}`);
    return (await res.json()) as T;
  }

  /** A Data API read as the signed-in person, so row level security applies. */
  async function fromSupabase<T>(path: string): Promise<T> {
    const res = await env.fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${auth.token}`, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Supabase answered ${res.status} for ${path.split('?')[0]}`);
    return (await res.json()) as T;
  }

  /** Library tables answer with nothing for accounts without Plus, so say why instead. */
  async function requirePlus() {
    if (!(await fromSupabase<boolean>('rpc/is_plus'))) {
      throw new ToolFailure(
        "This account doesn't have Episodic Plus, so its library is only on the person's devices and can't be searched here. TMDB search still works.",
      );
    }
  }

  return {
    async searchTitles(query: string, type: 'any' | 'tv' | 'movie', releaseYear?: number) {
      const path = type === 'any' ? '/search/multi' : `/search/${type}`;
      const yearParam = type === 'tv' ? { first_air_date_year: releaseYear } : type === 'movie' ? { year: releaseYear } : {};
      const page = await fromTmdb<{
        results: { id: number; media_type?: string; name?: string; title?: string; first_air_date?: string; release_date?: string; overview?: string }[];
      }>(path, { query, include_adult: 'false', ...yearParam });
      const results = page.results
        .map((r) => ({ ...r, media_type: r.media_type ?? type }))
        .filter((r) => r.media_type === 'tv' || r.media_type === 'movie')
        .filter((r) => type !== 'any' || releaseYear === undefined || year(r.first_air_date ?? r.release_date) === releaseYear)
        .slice(0, 10)
        .map((r) => ({
          type: r.media_type,
          tmdb_id: r.id,
          title: r.name ?? r.title ?? '',
          year: year(r.first_air_date ?? r.release_date),
          overview: clip(r.overview, 240),
        }));
      return { results, credit: TMDB_CREDIT };
    },

    async getShow(id: number) {
      const show = await fromTmdb<{
        id: number;
        name: string;
        first_air_date: string | null;
        status: string;
        overview: string;
        genres: { name: string }[];
        networks?: { name: string }[];
        number_of_seasons: number;
        number_of_episodes?: number;
        seasons: { season_number: number; name: string; episode_count: number; air_date: string | null }[];
        last_episode_to_air: Episode | null;
        next_episode_to_air: Episode | null;
        external_ids?: { imdb_id: string | null };
      }>(`/tv/${id}`, { append_to_response: 'external_ids' });
      return {
        type: 'tv',
        tmdb_id: show.id,
        title: show.name,
        year: year(show.first_air_date),
        first_air_date: show.first_air_date,
        status: show.status,
        overview: clip(show.overview),
        genres: show.genres.map((g) => g.name),
        networks: (show.networks ?? []).map((n) => n.name),
        seasons: show.seasons.map((s) => ({ season: s.season_number, name: s.name, episodes: s.episode_count, air_date: s.air_date })),
        episodes: show.number_of_episodes ?? null,
        last_episode: episode(show.last_episode_to_air),
        next_episode: episode(show.next_episode_to_air),
        imdb_id: show.external_ids?.imdb_id ?? null,
        credit: TMDB_CREDIT,
      };
    },

    async getSeason(id: number, season: number) {
      const data = await fromTmdb<{ name: string; air_date: string | null; episodes: Episode[] }>(`/tv/${id}/season/${season}`);
      return {
        tmdb_id: id,
        season,
        name: data.name,
        air_date: data.air_date,
        episodes: data.episodes.map((e) => ({
          episode: e.episode_number,
          name: e.name,
          air_date: e.air_date,
          runtime: e.runtime ?? null,
          overview: clip(e.overview, 200),
        })),
        credit: TMDB_CREDIT,
      };
    },

    async getMovie(id: number) {
      const movie = await fromTmdb<{
        id: number;
        title: string;
        release_date: string | null;
        runtime: number | null;
        status: string;
        overview: string;
        genres: { name: string }[];
        imdb_id: string | null;
        belongs_to_collection?: { id: number; name: string } | null;
      }>(`/movie/${id}`);
      return {
        type: 'movie',
        tmdb_id: movie.id,
        title: movie.title,
        year: year(movie.release_date),
        release_date: movie.release_date,
        runtime: movie.runtime,
        status: movie.status,
        overview: clip(movie.overview),
        genres: movie.genres.map((g) => g.name),
        collection: movie.belongs_to_collection ? { id: movie.belongs_to_collection.id, name: movie.belongs_to_collection.name } : null,
        imdb_id: movie.imdb_id,
        credit: TMDB_CREDIT,
      };
    },

    async searchLibrary(filter: { query?: string; type?: 'tv' | 'movie'; state?: string; limit: number }) {
      await requirePlus();
      const params = new URLSearchParams({
        select: 'type,tmdb_id,name,year,state,rating,remind,watched_at,added_at,updated_at',
        deleted: 'is.false',
        order: 'updated_at.desc',
        limit: String(filter.limit),
      });
      const words = filter.query?.replace(FILTER_SYNTAX, ' ').trim();
      if (words) params.set('name', `ilike.*${words}*`);
      if (filter.type) params.set('type', `eq.${filter.type}`);
      if (filter.state) params.set('state', `eq.${filter.state}`);
      const titles = await fromSupabase<
        { type: string; tmdb_id: number; name: string; year: number | null; state: string; rating: number | null; remind: boolean; watched_at: string | null; added_at: string; updated_at: string }[]
      >(`tracked?${params}`);
      return {
        count: titles.length,
        titles: titles.map((t) => ({
          type: t.type,
          tmdb_id: t.tmdb_id,
          title: t.name,
          year: t.year,
          state: t.state,
          rating: t.rating,
          reminders: t.remind,
          watched_on: t.watched_at,
          added_at: t.added_at,
        })),
      };
    },

    async getWatchedEpisodes(showId: number) {
      await requirePlus();
      const params = new URLSearchParams({
        select: 'season,episode,watched_at',
        show_id: `eq.${showId}`,
        deleted: 'is.false',
        order: 'season.asc,episode.asc',
      });
      const episodes = await fromSupabase<{ season: number; episode: number; watched_at: string }[]>(`watched_episodes?${params}`);
      const latest = episodes.reduce<(typeof episodes)[number] | null>((a, e) => (!a || e.watched_at > a.watched_at ? e : a), null);
      return {
        tmdb_id: showId,
        watched: episodes.length,
        last_watched: latest,
        episodes,
      };
    },
  };
}

type Catalog = ReturnType<typeof catalog>;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const id = z.number().int().positive();

export function buildServer(lib: Catalog): McpServer {
  const server = new McpServer({ name: 'episodic', title: 'Episodic', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'search_titles',
    {
      title: 'Search shows and movies',
      description: "Searches TMDB's catalog of TV shows and movies by name. Returns up to 10 matches with their TMDB id and type.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(200).describe('The title, or part of it'),
        type: z.enum(['any', 'tv', 'movie']).default('any').describe('Only shows, only movies, or both'),
        year: z.number().int().min(1870).max(2100).optional().describe('First air year for shows, release year for movies'),
      }),
      annotations: READ_ONLY,
    },
    ({ query, type, year }) => tool(() => lib.searchTitles(query, type, year)),
  );

  server.registerTool(
    'get_show',
    {
      title: 'Show details',
      description: 'A TV show from TMDB: status (for example Returning Series, Ended, Canceled), seasons, the last episode that aired and the next one scheduled.',
      inputSchema: z.object({ tmdb_id: id.describe('The show\'s TMDB id, from search_titles') }),
      annotations: READ_ONLY,
    },
    ({ tmdb_id }) => tool(() => lib.getShow(tmdb_id)),
  );

  server.registerTool(
    'get_season',
    {
      title: 'Season episodes',
      description: 'Every episode in one season of a TV show, with air dates. Season 0 holds specials.',
      inputSchema: z.object({
        tmdb_id: id.describe('The show\'s TMDB id'),
        season: z.number().int().min(0).max(500).describe('Season number'),
      }),
      annotations: READ_ONLY,
    },
    ({ tmdb_id, season }) => tool(() => lib.getSeason(tmdb_id, season)),
  );

  server.registerTool(
    'get_movie',
    {
      title: 'Movie details',
      description: 'A movie from TMDB: release date, runtime, status and the collection (movie series) it belongs to.',
      inputSchema: z.object({ tmdb_id: id.describe('The movie\'s TMDB id, from search_titles') }),
      annotations: READ_ONLY,
    },
    ({ tmdb_id }) => tool(() => lib.getMovie(tmdb_id)),
  );

  server.registerTool(
    'search_library',
    {
      title: "Search the person's library",
      description:
        "Searches the signed-in person's Episodic library: the shows and movies they track, with their state (watching, planned, completed or dropped) and rating. Leave query empty to list the most recently changed titles. Needs Episodic Plus.",
      inputSchema: z.object({
        query: z.string().trim().max(200).optional().describe('Part of a title'),
        type: z.enum(['tv', 'movie']).optional(),
        state: z.enum(['watching', 'planned', 'completed', 'dropped']).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    (filter) => tool(() => lib.searchLibrary(filter)),
  );

  server.registerTool(
    'get_watched_episodes',
    {
      title: 'Watched episodes of a show',
      description: "Which episodes of a show the signed-in person has marked watched in Episodic, and when. Needs Episodic Plus.",
      inputSchema: z.object({ tmdb_id: id.describe('The show\'s TMDB id') }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    ({ tmdb_id }) => tool(() => lib.getWatchedEpisodes(tmdb_id)),
  );

  return server;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version',
};

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

/** RFC 9728: the token comes from Supabase Auth, and goes in the Authorization header. */
export function resourceMetadata(origin: string, env: McpDeps) {
  return {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [`${env.SUPABASE_URL}/auth/v1`],
    bearer_methods_supported: ['header'],
    resource_name: 'Episodic',
    resource_documentation: 'https://episodic.aroncreates.com/support',
  };
}

export async function handleMcp(request: Request, env: McpDeps): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (url.pathname === '/health') return healthResponse(await mcpHealth(env), request);

  if (RESOURCE_METADATA_PATHS.includes(url.pathname)) {
    if (request.method !== 'GET') return withCors(new Response('Method not allowed.', { status: 405, headers: { Allow: 'GET' } }));
    return withCors(Response.json(resourceMetadata(url.origin, env), { headers: { 'Cache-Control': 'public, max-age=3600' } }));
  }

  // Clients written before RFC 9728 look for the authorization server here; it's Supabase's.
  if (url.pathname === '/.well-known/oauth-authorization-server') {
    const res = await env.fetch(`${env.SUPABASE_URL}/.well-known/oauth-authorization-server/auth/v1`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return withCors(new Response('Sign-in is unavailable right now.', { status: 502 }));
    return withCors(new Response(await res.text(), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } }));
  }

  if (url.pathname !== MCP_PATH) return new Response('Not found.', { status: 404 });

  const gate = requireBearerAuth({
    verifier: supabaseVerifier(env),
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(MCP_PATH, url.origin)),
  });
  const auth = await gate(request);
  if (auth instanceof Response) return withCors(auth);

  const handler = createMcpHandler(() => buildServer(catalog(env, auth)), {
    onerror: (error) => console.log(JSON.stringify({ event: 'mcp_error', message: error.message })),
  });
  return withCors(await handler.fetch(request, { authInfo: auth }));
}

interface McpEnv {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  TMDB_BASE_URL: string;
  TMDB_READ_TOKEN: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

export default {
  fetch: (request, env) => handleMcp(request, { ...env, fetch: (input, init) => fetch(input, init) }),
} satisfies ExportedHandler<McpEnv>;
