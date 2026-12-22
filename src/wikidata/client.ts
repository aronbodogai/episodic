import type { MediaType } from '@/core/types';
import { fetchWithTimeout } from '@/services/http';

/**
 * Wikidata, for streaming services' own title IDs, which TMDB doesn't share. Called straight from the
 * device: no key, and the query service allows cross-origin requests. The data is CC0, free to use without credit.
 * https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service
 */

const ENDPOINT = 'https://query.wikidata.org/sparql';
const PROPERTY_PREFIX = 'http://www.wikidata.org/prop/direct/';

/** Wikidata's properties for TMDB's IDs. */
const TMDB_PROPERTY: Record<MediaType, string> = { tv: 'P4983', movie: 'P4947' };

/** One lookup per title while the app is open; IDs on Wikidata rarely change. */
const cache = new Map<string, Promise<Record<string, string>>>();

async function lookup(type: MediaType, tmdbId: number, properties: readonly string[]): Promise<Record<string, string>> {
  const query = `SELECT ?prop ?value WHERE {
    ?item wdt:${TMDB_PROPERTY[type]} "${tmdbId}" .
    VALUES ?prop { ${properties.map((p) => `wdt:${p}`).join(' ')} }
    ?item ?prop ?value .
  }`;
  // Browsers won't send a custom User-Agent, so Wikimedia asks apps to name themselves in Api-User-Agent.
  const res = await fetchWithTimeout(`${ENDPOINT}?format=json&query=${encodeURIComponent(query)}`, {
    headers: { Accept: 'application/sparql-results+json', 'Api-User-Agent': 'Episodic (https://github.com/aronbodogai/episodic)' },
  });
  if (!res.ok) throw new Error(`Wikidata returned an error (${res.status}).`);
  const json = (await res.json()) as { results: { bindings: { prop: { value: string }; value: { value: string } }[] } };
  const ids: Record<string, string> = {};
  for (const b of json.results.bindings) {
    const property = b.prop.value.replace(PROPERTY_PREFIX, '');
    ids[property] ??= b.value.value;
  }
  return ids;
}

export const wikidata = {
  /** The title's IDs for the given properties, keyed by property. Empty when Wikidata can't be reached. */
  streamingIds(type: MediaType, tmdbId: number, properties: readonly string[]): Promise<Record<string, string>> {
    const key = `${type}:${tmdbId}:${[...properties].sort().join(',')}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = lookup(type, tmdbId, properties).catch(() => {
        cache.delete(key);
        return {};
      });
      cache.set(key, pending);
    }
    return pending;
  },
};
