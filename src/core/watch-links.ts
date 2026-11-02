import type { MediaType } from './types';

/**
 * Links from a streaming service's logo straight to the title on that service. TMDB's watch providers
 * name the services but carry none of their title IDs, so the IDs come from Wikidata, keyed by TMDB ID.
 * On phones these addresses open the service's app when it's installed.
 */

interface IdFormat {
  /** Wikidata property holding the service's ID. */
  property: string;
  url: (id: string) => string;
  /** Only for these regions, when the ID belongs to one country's store. */
  regions?: readonly string[];
}

interface StreamingService {
  /** TMDB provider IDs, including the service's ad and kids tiers. */
  providerIds: readonly number[];
  /** Tried in order; the first one Wikidata has wins. */
  tv: readonly IdFormat[];
  movie: readonly IdFormat[];
}

const netflix: IdFormat = { property: 'P1874', url: (id) => `https://www.netflix.com/title/${id}` };
// The ID already says whether it's a show or a movie: "show/…" or "feature/…".
const hboMax: IdFormat = { property: 'P8298', url: (id) => `https://play.hbomax.com/${id}` };
const disneyBrowse: IdFormat = { property: 'P13902', url: (id) => `https://www.disneyplus.com/browse/${id}` };
const primeVideo: IdFormat = { property: 'P14440', url: (id) => `https://www.primevideo.com/detail/${id}` };
const primeVideoGti: IdFormat = { property: 'P14462', url: (id) => `https://www.primevideo.com/detail/${id}` };
// Amazon's ASINs are for the US store and lead nowhere on primevideo.com elsewhere.
const amazonAsin: IdFormat = { property: 'P8055', url: (id) => `https://www.amazon.com/gp/video/detail/${id}`, regions: ['US'] };
const peacock: IdFormat = { property: 'P11815', url: (id) => `https://www.peacocktv.com/stream-${id}` };

const SERVICES: readonly StreamingService[] = [
  { providerIds: [8, 175, 1796], tv: [netflix], movie: [netflix] },
  { providerIds: [384, 1899], tv: [hboMax], movie: [hboMax] },
  { providerIds: [9, 119, 2100], tv: [primeVideo, primeVideoGti, amazonAsin], movie: [primeVideo, primeVideoGti, amazonAsin] },
  {
    providerIds: [337],
    tv: [{ property: 'P7596', url: (id) => `https://www.disneyplus.com/series/wp/${id}` }, disneyBrowse],
    movie: [{ property: 'P7595', url: (id) => `https://www.disneyplus.com/movies/wd/${id}` }, disneyBrowse],
  },
  // Apple lists nearly every title in its TV app, so its IDs are only used for Apple's own service.
  {
    providerIds: [350],
    tv: [{ property: 'P9751', url: (id) => `https://tv.apple.com/show/${id}` }],
    movie: [{ property: 'P9586', url: (id) => `https://tv.apple.com/movie/${id}` }],
  },
  {
    providerIds: [15],
    tv: [{ property: 'P6467', url: (id) => `https://www.hulu.com/series/${id}` }],
    movie: [{ property: 'P6466', url: (id) => `https://www.hulu.com/movie/${id}` }],
  },
  { providerIds: [386, 387], tv: [peacock], movie: [peacock] },
];

function service(providerId: number): StreamingService | undefined {
  return SERVICES.find((s) => s.providerIds.includes(providerId));
}

/** Wikidata properties worth asking for, given the services in the list. Empty when none of them link directly. */
export function wantedProperties(type: MediaType, providerIds: readonly number[]): string[] {
  const properties = providerIds.flatMap((id) => service(id)?.[type].map((f) => f.property) ?? []);
  return [...new Set(properties)];
}

/** The title's page on the service, or null when it isn't known and the logo should fall back to TMDB's page. */
export function directLink(
  type: MediaType,
  providerId: number,
  region: string,
  ids: Readonly<Record<string, string>>,
): string | null {
  for (const format of service(providerId)?.[type] ?? []) {
    const id = ids[format.property];
    if (id && (!format.regions || format.regions.includes(region))) return format.url(id);
  }
  return null;
}
