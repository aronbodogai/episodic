/** Pure parts of the Plex integration: reading Plex's responses and building links. No network here. */

export type PlexKind = 'movie' | 'tv';

export interface PlexServer {
  name: string;
  machineId: string;
  /** The token for this server. Plex gives each shared server its own. */
  token: string;
  /** Addresses to try, best first. */
  connections: string[];
}

export interface PlexSection {
  key: string;
  kind: PlexKind;
}

export interface PlexEntry {
  kind: PlexKind;
  tmdbId: number;
  ratingKey: string;
}

/** Where a title lives: one server and the item's key on it. */
export interface PlexItem {
  machineId: string;
  ratingKey: string;
}

export const itemKey = (kind: PlexKind, tmdbId: number) => `${kind}:${tmdbId}`;

interface RawConnection {
  uri?: string;
  protocol?: string;
  local?: boolean;
  relay?: boolean;
}

interface RawResource {
  name?: string;
  provides?: string;
  clientIdentifier?: string;
  accessToken?: string;
  connections?: RawConnection[];
}

/** Secure direct addresses first (local before remote), the relay last. Plain http can't be reached from an https page. */
function connectionRank(c: RawConnection): number {
  const secure = c.protocol === 'https' || c.uri?.startsWith('https:');
  return (c.relay ? 4 : 0) + (secure ? 0 : 2) + (c.local ? 0 : 1);
}

/** The media servers in a plex.tv resources response. Players and other devices are left out. */
export function parseServers(json: unknown): PlexServer[] {
  if (!Array.isArray(json)) return [];
  const servers: PlexServer[] = [];
  for (const r of json as RawResource[]) {
    if (!r?.provides?.split(',').includes('server') || !r.clientIdentifier || !r.accessToken) continue;
    const connections = [...(r.connections ?? [])]
      .filter((c): c is RawConnection & { uri: string } => !!c.uri)
      .sort((a, b) => connectionRank(a) - connectionRank(b))
      .map((c) => c.uri.replace(/\/+$/, ''));
    if (connections.length === 0) continue;
    servers.push({ name: r.name ?? 'Plex server', machineId: r.clientIdentifier, token: r.accessToken, connections });
  }
  return servers;
}

/** The movie and show libraries of a server. Music and photo libraries are skipped. */
export function parseSections(json: unknown): PlexSection[] {
  const dirs = (json as { MediaContainer?: { Directory?: { key?: string; type?: string }[] } })?.MediaContainer?.Directory ?? [];
  const sections: PlexSection[] = [];
  for (const d of dirs) {
    if (!d.key) continue;
    if (d.type === 'movie') sections.push({ key: d.key, kind: 'movie' });
    else if (d.type === 'show') sections.push({ key: d.key, kind: 'tv' });
  }
  return sections;
}

/** The TMDB id of every item in a library listing that carries one. */
export function parseEntries(json: unknown, kind: PlexKind): { entries: PlexEntry[]; total: number } {
  const container = (json as { MediaContainer?: { totalSize?: number; size?: number; Metadata?: { ratingKey?: string; Guid?: { id?: string }[] }[] } })
    ?.MediaContainer;
  const entries: PlexEntry[] = [];
  for (const m of container?.Metadata ?? []) {
    if (!m.ratingKey) continue;
    for (const g of m.Guid ?? []) {
      const match = /^tmdb:\/\/(\d+)$/.exec(g.id ?? '');
      if (match) {
        entries.push({ kind, tmdbId: Number(match[1]), ratingKey: String(m.ratingKey) });
        break;
      }
    }
  }
  return { entries, total: container?.totalSize ?? container?.size ?? 0 };
}

/** Opens the title in the Plex app on iPhone. The same link Seerr uses. */
export function appUrl(item: PlexItem): string {
  return `plex://preplay/?metadataKey=${encodeURIComponent(`/library/metadata/${item.ratingKey}`)}&server=${item.machineId}`;
}

/** Opens the title in Plex on the web. */
export function playUrl(item: PlexItem): string {
  const key = encodeURIComponent(`/library/metadata/${item.ratingKey}`);
  return `https://app.plex.tv/desktop/#!/server/${item.machineId}/details?key=${key}`;
}

export type PlexAvailability =
  | { status: 'disconnected' }
  | { status: 'unavailable' }
  | { status: 'available'; item: PlexItem };

/** Why the button is greyed out. */
export function unavailableReason(status: 'disconnected' | 'unavailable'): string {
  return status === 'disconnected'
    ? "Plex isn't connected. Connect it in Settings."
    : "Not on any of your Plex servers.";
}
