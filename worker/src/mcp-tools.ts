import { McpServer, type AuthInfo, type CallToolResult } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

/**
 * The MCP server's tools (served by mcp.ts). All of them only read: four look up TMDB's catalog
 * with the Worker's token, and two read the signed-in person's library from Supabase with their
 * own token, so row level security applies.
 *
 * Every tool answers in Markdown by default, or as JSON with structuredContent when asked
 * (response_format: "json"). Lists page with limit and offset (TMDB search with page), and every
 * answer stays under CHARACTER_LIMIT by returning fewer items, never by cutting text.
 */

export interface ToolDeps {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  TMDB_BASE_URL: string;
  TMDB_READ_TOKEN: string;
  fetch: typeof fetch;
}

/** The most text one tool result carries, so a single answer can't flood the agent's context. */
export const CHARACTER_LIMIT = 25_000;
/** Each upstream request, whatever the client's own cancellation does. */
export const UPSTREAM_TIMEOUT_MS = 10_000;

export const INSTRUCTIONS = `Episodic tracks TV shows and movies. Titles are identified by a TMDB id plus a type ("tv" or "movie"); the same number can be a show and a movie.
Find ids with episodic_search_titles, then use episodic_get_show, episodic_get_season or episodic_get_movie for status, episodes and air dates.
episodic_search_library and episodic_get_watched_episodes read the signed-in person's own library, which is only in the cloud with Episodic Plus.
Everything is read-only: nothing can be added, changed or marked watched. Answers are Markdown unless response_format is "json".`;

/** TMDB's terms ask for this credit wherever its data is shown. */
const TMDB_CREDIT = 'Data from TMDB (themoviedb.org). Episodic is not endorsed or certified by TMDB.';

/** Characters that mean something in a PostgREST filter or a LIKE pattern. */
const FILTER_SYNTAX = /[*%_\\,()"]/g;

/** A failure the agent can act on; its message says how. Anything else becomes a generic message. */
export class ToolFailure extends Error {}

/**
 * The SDK shows the agent the message of whatever a tool throws. Only ToolFailure messages are
 * written for agents, so anything else is logged and replaced.
 */
function guarded<A extends unknown[]>(run: (...args: A) => Promise<CallToolResult>): (...args: A) => Promise<CallToolResult> {
  return async (...args) => {
    try {
      return await run(...args);
    } catch (error) {
      if (error instanceof ToolFailure) throw error;
      console.log(JSON.stringify({ event: 'mcp_tool_failed', message: error instanceof Error ? error.message : String(error) }));
      throw new ToolFailure('Something went wrong on the Episodic server. Try again in a moment.');
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Output

type Format = 'markdown' | 'json';
type Data = Record<string, unknown>;

/** One answer in both formats; only the requested one is sent. */
interface Rendered {
  data: Data;
  markdown: string;
}

const FORMAT = z
  .enum(['markdown', 'json'])
  .default('markdown')
  .describe("'markdown' (default) for readable text, 'json' for structured data with every field");

function send(format: Format, rendered: Rendered): CallToolResult {
  return format === 'json'
    ? { content: [{ type: 'text', text: JSON.stringify(rendered.data) }], structuredContent: rendered.data }
    : { content: [{ type: 'text', text: rendered.markdown }] };
}

const sizeOf = (format: Format, r: Rendered) => (format === 'json' ? JSON.stringify(r.data).length : r.markdown.length);

/** Renders as many of `items` as fit under CHARACTER_LIMIT, halving until they do. */
export function fit<T>(items: readonly T[], format: Format, render: (items: readonly T[]) => Rendered): Rendered {
  let count = items.length;
  let rendered = render(items);
  while (count > 1 && sizeOf(format, rendered) > CHARACTER_LIMIT) {
    count = Math.ceil(count / 2);
    rendered = render(items.slice(0, count));
  }
  return rendered;
}

/** Where a page sits in the whole list, and where the next one starts. */
export function pageInfo(total: number, offset: number, count: number) {
  const next = offset + count;
  const hasMore = total > next;
  return { total, count, offset, has_more: hasMore, ...(hasMore ? { next_offset: next } : {}) };
}

const more = (info: ReturnType<typeof pageInfo>) =>
  info.has_more ? `\n\nShowing ${info.offset + 1}–${info.offset + info.count} of ${info.total}. More: call again with offset=${info.next_offset}.` : '';

/** "Sep 29, 2013" from an ISO date or timestamp, read in UTC so it matches the stored day. */
export function day(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
}

const year = (date: string | null | undefined) => (date ? Number(date.slice(0, 4)) || null : null);
const clip = (value: string | null | undefined, max = 400) =>
  value && value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value || null;
const code = (season: number, episode: number) => `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;

// ---------------------------------------------------------------------------------------------
// Upstream

interface TmdbEpisode {
  season_number: number;
  episode_number: number;
  name: string;
  air_date: string | null;
  runtime?: number | null;
  overview?: string;
}

const episodeRef = (e: TmdbEpisode | null) => e && { season: e.season_number, episode: e.episode_number, name: e.name, air_date: e.air_date };

/** The upstream calls behind the tools, for one signed-in person. */
export function upstream(env: ToolDeps, auth: AuthInfo) {
  async function call(service: string, url: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
    try {
      return await env.fetch(url, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]) });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new ToolFailure(`${service} didn't answer in time. Try again in a moment.`);
    }
  }

  async function tmdb<T>(path: string, params: Record<string, string | number | undefined>, signal: AbortSignal): Promise<T> {
    const query = new URLSearchParams({ language: 'en-US' });
    for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
    const res = await call('TMDB', `${env.TMDB_BASE_URL}${path}?${query}`, { Authorization: `Bearer ${env.TMDB_READ_TOKEN}`, Accept: 'application/json' }, signal);
    if (res.ok) return (await res.json()) as T;
    if (res.status === 404) {
      throw new ToolFailure('TMDB has nothing with that id. Ids differ between shows and movies: find the right one with episodic_search_titles.');
    }
    if (res.status === 429) throw new ToolFailure('TMDB is rate limiting requests. Wait a few seconds and try again.');
    console.log(JSON.stringify({ event: 'mcp_tmdb_failed', status: res.status, path }));
    throw new ToolFailure('TMDB is unavailable right now. Try again later.');
  }

  /** A Data API read as the signed-in person. With `count`, also the total number of matching rows. */
  async function supabase<T>(path: string, signal: AbortSignal, count = false): Promise<{ rows: T; total: number | null }> {
    const res = await call(
      'Episodic',
      `${env.SUPABASE_URL}/rest/v1/${path}`,
      {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${auth.token}`,
        Accept: 'application/json',
        ...(count ? { Prefer: 'count=exact' } : {}),
      },
      signal,
    );
    if (res.status === 401) throw new ToolFailure('The Episodic sign-in has expired. Reconnect the Episodic connector, then try again.');
    if (!res.ok) {
      console.log(JSON.stringify({ event: 'mcp_supabase_failed', status: res.status, path: path.split('?')[0] }));
      throw new ToolFailure('Episodic is unavailable right now. Try again later.');
    }
    // Content-Range: 0-24/137, or */0 when nothing matched.
    const total = Number(res.headers.get('Content-Range')?.split('/')[1]);
    return { rows: (await res.json()) as T, total: Number.isFinite(total) ? total : null };
  }

  /** Library tables answer with nothing for accounts without Plus, so say why instead. */
  async function requirePlus(signal: AbortSignal) {
    const { rows } = await supabase<boolean>('rpc/is_plus', signal);
    if (!rows) {
      throw new ToolFailure(
        "This account doesn't have Episodic Plus, so its library is only on the person's own devices and can't be read here. Searching shows and movies still works.",
      );
    }
  }

  return { tmdb, supabase, requirePlus };
}

// ---------------------------------------------------------------------------------------------
// Tools

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const OWN_DATA = { ...READ_ONLY, openWorldHint: false } as const;
const tmdbId = (what: string) => z.number().int().positive().describe(`The ${what}'s TMDB id, from episodic_search_titles (for example 1396)`);
const limit = (byDefault: number, max: number) => z.number().int().min(1).max(max).default(byDefault).describe(`Most items to return (1–${max})`);
const offset = z.number().int().min(0).max(100_000).default(0).describe('Items to skip, for the next page: use next_offset from the previous answer');

/** Builds a fresh server for one request, as createMcpHandler requires. */
export function buildServer(env: ToolDeps, auth: AuthInfo): McpServer {
  const api = upstream(env, auth);
  const server = new McpServer({ name: 'episodic-mcp-server', title: 'Episodic', version: '1.1.0' }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'episodic_search_titles',
    {
      title: 'Search shows and movies',
      description:
        "Search TMDB's catalog of TV shows and movies by name; returns each match's TMDB id, type and year, 20 per page. Use it first to find the id the other tools need. Example: {\"query\": \"severance\", \"type\": \"tv\"}.",
      inputSchema: z.strictObject({
        query: z.string().trim().min(1).max(200).describe('The title or part of it, for example "the bear"'),
        type: z.enum(['any', 'tv', 'movie']).default('any').describe('Only shows, only movies, or both (default)'),
        year: z.number().int().min(1870).max(2100).optional().describe('First air year for shows, release year for movies'),
        page: z.number().int().min(1).max(500).default(1).describe('Page of results, from next_page in the previous answer'),
        response_format: FORMAT,
      }),
      annotations: READ_ONLY,
    },
    guarded(async ({ query, type, year: releaseYear, page, response_format }, ctx) => {
      const path = type === 'any' ? '/search/multi' : `/search/${type}`;
      const yearParam = type === 'tv' ? { first_air_date_year: releaseYear } : type === 'movie' ? { year: releaseYear } : {};
      const found = await api.tmdb<{
        page: number;
        total_pages: number;
        total_results: number;
        results: { id: number; media_type?: string; name?: string; title?: string; first_air_date?: string; release_date?: string; overview?: string }[];
      }>(path, { query, include_adult: 'false', page, ...yearParam }, ctx.mcpReq.signal);
      const results = found.results
        .map((r) => ({ ...r, media_type: r.media_type ?? type }))
        // Multi search also finds people; /search/multi has no year filter.
        .filter((r) => r.media_type === 'tv' || r.media_type === 'movie')
        .filter((r) => type !== 'any' || releaseYear === undefined || year(r.first_air_date ?? r.release_date) === releaseYear)
        .map((r) => ({
          type: r.media_type as 'tv' | 'movie',
          tmdb_id: r.id,
          title: r.name ?? r.title ?? '',
          year: year(r.first_air_date ?? r.release_date),
          overview: clip(r.overview, 240),
        }));
      const hasMore = found.page < found.total_pages;
      return send(
        response_format,
        fit(results, response_format, (shown) => ({
          data: {
            query,
            page: found.page,
            total_pages: found.total_pages,
            total_results: found.total_results,
            has_more: hasMore,
            ...(hasMore ? { next_page: found.page + 1 } : {}),
            results: [...shown],
            credit: TMDB_CREDIT,
          },
          markdown: [
            `# "${query}": page ${found.page} of ${Math.max(found.total_pages, 1)}`,
            shown.length === 0 ? 'No shows or movies matched. Try fewer words, or another spelling.' : '',
            ...shown.map(
              (r) => `- **${r.title}**${r.year ? ` (${r.year})` : ''}: ${r.type === 'tv' ? 'TV show' : 'movie'}, tmdb_id ${r.tmdb_id}${r.overview ? `\n  ${r.overview}` : ''}`,
            ),
            hasMore ? `\nMore: call again with page=${found.page + 1}.` : '',
            `\n_${TMDB_CREDIT}_`,
          ]
            .filter(Boolean)
            .join('\n'),
        })),
      );
    }),
  );

  server.registerTool(
    'episodic_get_show',
    {
      title: 'Show details',
      description:
        'One TV show from TMDB: status (Returning Series, Ended, Canceled…), genres, networks, its seasons, and the last episode that aired and the next one scheduled. For the episodes of a season, use episodic_get_season.',
      inputSchema: z.strictObject({ tmdb_id: tmdbId('show'), response_format: FORMAT }),
      annotations: READ_ONLY,
    },
    guarded(async ({ tmdb_id, response_format }, ctx) => {
      const show = await api.tmdb<{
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
        last_episode_to_air: TmdbEpisode | null;
        next_episode_to_air: TmdbEpisode | null;
        external_ids?: { imdb_id: string | null };
      }>(`/tv/${tmdb_id}`, { append_to_response: 'external_ids' }, ctx.mcpReq.signal);
      const data = {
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
        last_episode: episodeRef(show.last_episode_to_air),
        next_episode: episodeRef(show.next_episode_to_air),
        imdb_id: show.external_ids?.imdb_id ?? null,
        credit: TMDB_CREDIT,
      };
      const ep = (e: ReturnType<typeof episodeRef>) => (e ? `${code(e.season, e.episode)} "${e.name}", ${day(e.air_date) ?? 'date not set'}` : 'none');
      return send(response_format, {
        data,
        markdown: [
          `# ${data.title}${data.year ? ` (${data.year})` : ''}`,
          `TV show, tmdb_id ${data.tmdb_id}. Status: ${data.status}.`,
          data.genres.length ? `Genres: ${data.genres.join(', ')}` : '',
          data.networks.length ? `Network: ${data.networks.join(', ')}` : '',
          `${show.number_of_seasons} season${show.number_of_seasons === 1 ? '' : 's'}${data.episodes ? `, ${data.episodes} episodes` : ''}`,
          `Last aired: ${ep(data.last_episode)}`,
          `Next: ${ep(data.next_episode)}`,
          data.overview ? `\n${data.overview}` : '',
          '\n## Seasons',
          ...data.seasons.map((s) => `- Season ${s.season}${s.name !== `Season ${s.season}` ? ` (${s.name})` : ''}: ${s.episodes} episodes${s.air_date ? `, from ${day(s.air_date)}` : ''}`),
          `\n_${TMDB_CREDIT}_`,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }),
  );

  server.registerTool(
    'episodic_get_season',
    {
      title: 'Season episodes',
      description:
        "The episodes of one season of a TV show, with names and air dates. Season 0 holds specials. Find season numbers with episodic_get_show. Example: {\"tmdb_id\": 1396, \"season\": 5}.",
      inputSchema: z.strictObject({
        tmdb_id: tmdbId('show'),
        season: z.number().int().min(0).max(500).describe('Season number'),
        limit: limit(50, 200),
        offset,
        response_format: FORMAT,
      }),
      annotations: READ_ONLY,
    },
    guarded(async ({ tmdb_id, season, limit: max, offset: skip, response_format }, ctx) => {
      const found = await api.tmdb<{ name: string; air_date: string | null; episodes: TmdbEpisode[] }>(`/tv/${tmdb_id}/season/${season}`, {}, ctx.mcpReq.signal);
      const episodes = found.episodes.slice(skip, skip + max).map((e) => ({
        episode: e.episode_number,
        name: e.name,
        air_date: e.air_date,
        runtime: e.runtime ?? null,
        overview: clip(e.overview, 200),
      }));
      return send(
        response_format,
        fit(episodes, response_format, (shown) => {
          const info = pageInfo(found.episodes.length, skip, shown.length);
          return {
            data: { tmdb_id, season, name: found.name, air_date: found.air_date, ...info, episodes: [...shown], credit: TMDB_CREDIT },
            markdown: [
              `# ${found.name} (show ${tmdb_id})`,
              ...shown.map(
                (e) => `- ${code(season, e.episode)} **${e.name}**: ${day(e.air_date) ?? 'date not set'}${e.runtime ? `, ${e.runtime} min` : ''}${e.overview ? `\n  ${e.overview}` : ''}`,
              ),
              shown.length === 0 ? 'No episodes listed yet.' : '',
              more(info),
              `\n_${TMDB_CREDIT}_`,
            ]
              .filter(Boolean)
              .join('\n'),
          };
        }),
      );
    }),
  );

  server.registerTool(
    'episodic_get_movie',
    {
      title: 'Movie details',
      description: 'One movie from TMDB: release date, runtime, status (Released, In Production…), genres and the collection (movie series) it belongs to.',
      inputSchema: z.strictObject({ tmdb_id: tmdbId('movie'), response_format: FORMAT }),
      annotations: READ_ONLY,
    },
    guarded(async ({ tmdb_id, response_format }, ctx) => {
      const movie = await api.tmdb<{
        id: number;
        title: string;
        release_date: string | null;
        runtime: number | null;
        status: string;
        overview: string;
        genres: { name: string }[];
        imdb_id: string | null;
        belongs_to_collection?: { id: number; name: string } | null;
      }>(`/movie/${tmdb_id}`, {}, ctx.mcpReq.signal);
      const data = {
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
      return send(response_format, {
        data,
        markdown: [
          `# ${data.title}${data.year ? ` (${data.year})` : ''}`,
          `Movie, tmdb_id ${data.tmdb_id}. Status: ${data.status}.`,
          `Release date: ${day(data.release_date) ?? 'not set'}${data.runtime ? `. Runtime: ${data.runtime} min` : ''}`,
          data.genres.length ? `Genres: ${data.genres.join(', ')}` : '',
          data.collection ? `Part of: ${data.collection.name} (collection ${data.collection.id})` : '',
          data.overview ? `\n${data.overview}` : '',
          `\n_${TMDB_CREDIT}_`,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }),
  );

  server.registerTool(
    'episodic_search_library',
    {
      title: "Search the person's library",
      description:
        "The shows and movies the signed-in person tracks in Episodic, with state (watching, planned, completed, dropped), rating and dates, most recently changed first. Filter by part of a title, type or state, or leave everything empty to list the whole library. Needs Episodic Plus. Example: {\"state\": \"watching\", \"type\": \"tv\"}.",
      inputSchema: z.strictObject({
        query: z.string().trim().max(200).optional().describe('Part of a title, for example "star"'),
        type: z.enum(['tv', 'movie']).optional().describe('Only shows or only movies'),
        state: z.enum(['watching', 'planned', 'completed', 'dropped']).optional(),
        limit: limit(25, 100),
        offset,
        response_format: FORMAT,
      }),
      annotations: OWN_DATA,
    },
    guarded(async ({ query, type, state, limit: max, offset: skip, response_format }, ctx) => {
      const signal = ctx.mcpReq.signal;
      await api.requirePlus(signal);
      const params = new URLSearchParams({
        select: 'type,tmdb_id,name,year,state,rating,remind,watched_at,added_at,updated_at',
        deleted: 'is.false',
        order: 'updated_at.desc',
        limit: String(max),
        offset: String(skip),
      });
      const words = query?.replace(FILTER_SYNTAX, ' ').trim();
      if (words) params.set('name', `ilike.*${words}*`);
      if (type) params.set('type', `eq.${type}`);
      if (state) params.set('state', `eq.${state}`);
      const { rows, total } = await api.supabase<
        { type: 'tv' | 'movie'; tmdb_id: number; name: string; year: number | null; state: string; rating: number | null; remind: boolean; watched_at: string | null; added_at: string; updated_at: string }[]
      >(`tracked?${params}`, signal, true);
      const titles = rows.map((t) => ({
        type: t.type,
        tmdb_id: t.tmdb_id,
        title: t.name,
        year: t.year,
        state: t.state,
        rating: t.rating,
        reminders: t.remind,
        finished_on: t.watched_at,
        added_at: t.added_at,
        changed_at: t.updated_at,
      }));
      return send(
        response_format,
        fit(titles, response_format, (shown) => {
          const info = pageInfo(total ?? skip + rows.length, skip, shown.length);
          return {
            data: { ...info, titles: [...shown] },
            markdown: [
              `# Library${words || type || state ? ` (${[words && `"${words}"`, type, state].filter(Boolean).join(', ')})` : ''}: ${info.total} title${info.total === 1 ? '' : 's'}`,
              shown.length === 0 ? 'Nothing in the library matches. Try without filters, or search TMDB with episodic_search_titles.' : '',
              ...shown.map(
                (t) =>
                  `- **${t.title}**${t.year ? ` (${t.year})` : ''}: ${t.type === 'tv' ? 'TV show' : 'movie'} ${t.tmdb_id}, ${t.state}${t.rating ? `, rated ${t.rating}/5` : ''}${t.finished_on ? `, finished ${day(t.finished_on)}` : ''}`,
              ),
              more(info),
            ]
              .filter(Boolean)
              .join('\n'),
          };
        }),
      );
    }),
  );

  server.registerTool(
    'episodic_get_watched_episodes',
    {
      title: 'Watched episodes of a show',
      description:
        "Which episodes of one show the signed-in person marked watched in Episodic, and when, in episode order, plus the most recent one. Compare with episodic_get_show or episodic_get_season to see what's left. Needs Episodic Plus. Example: {\"tmdb_id\": 1396, \"season\": 2}.",
      inputSchema: z.strictObject({
        tmdb_id: tmdbId('show'),
        season: z.number().int().min(0).max(500).optional().describe('Only this season'),
        limit: limit(100, 500),
        offset,
        response_format: FORMAT,
      }),
      annotations: OWN_DATA,
    },
    guarded(async ({ tmdb_id, season, limit: max, offset: skip, response_format }, ctx) => {
      const signal = ctx.mcpReq.signal;
      await api.requirePlus(signal);
      const filter = { show_id: `eq.${tmdb_id}`, deleted: 'is.false', ...(season === undefined ? {} : { season: `eq.${season}` }) };
      const pageQuery = new URLSearchParams({ ...filter, select: 'season,episode,watched_at', order: 'season.asc,episode.asc', limit: String(max), offset: String(skip) });
      const latestQuery = new URLSearchParams({ ...filter, select: 'season,episode,watched_at', order: 'watched_at.desc', limit: '1' });
      const titleQuery = new URLSearchParams({ select: 'name', type: 'eq.tv', tmdb_id: `eq.${tmdb_id}`, limit: '1' });
      type Watched = { season: number; episode: number; watched_at: string };
      const [{ rows, total }, latest, title] = await Promise.all([
        api.supabase<Watched[]>(`watched_episodes?${pageQuery}`, signal, true),
        api.supabase<Watched[]>(`watched_episodes?${latestQuery}`, signal),
        api.supabase<{ name: string }[]>(`tracked?${titleQuery}`, signal),
      ]);
      const name = title.rows[0]?.name ?? `Show ${tmdb_id}`;
      const last = latest.rows[0] ?? null;
      return send(
        response_format,
        fit(rows, response_format, (shown) => {
          const info = pageInfo(total ?? skip + rows.length, skip, shown.length);
          return {
            data: { tmdb_id, title: name, ...(season === undefined ? {} : { season }), ...info, last_watched: last, episodes: [...shown] },
            markdown: [
              `# ${name}: ${info.total} episode${info.total === 1 ? '' : 's'} watched${season === undefined ? '' : ` in season ${season}`}`,
              last ? `Most recent: ${code(last.season, last.episode)} on ${day(last.watched_at)}` : 'None marked watched yet.',
              ...shown.map((e) => `- ${code(e.season, e.episode)}: ${day(e.watched_at)}`),
              more(info),
            ]
              .filter(Boolean)
              .join('\n'),
          };
        }),
      );
    }),
  );

  return server;
}
