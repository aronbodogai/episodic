import { appUrl, itemKey, parseEntries, parseSections, parseServers, playUrl, unavailableReason } from '../plex';

describe('parseServers', () => {
  it('keeps servers only, with the secure direct address first and the relay last', () => {
    const servers = parseServers([
      { name: 'Phone', provides: 'player', clientIdentifier: 'p', accessToken: 't', connections: [{ uri: 'https://x' }] },
      {
        name: 'Home',
        provides: 'server,client',
        clientIdentifier: 'abc',
        accessToken: 'tok',
        connections: [
          { uri: 'https://relay.plex.direct:8443/', protocol: 'https', relay: true },
          { uri: 'http://192.168.1.2:32400', protocol: 'http', local: true },
          { uri: 'https://remote.plex.direct:32400', protocol: 'https' },
          { uri: 'https://local.plex.direct:32400', protocol: 'https', local: true },
        ],
      },
    ]);
    expect(servers).toHaveLength(1);
    expect(servers[0].connections).toEqual([
      'https://local.plex.direct:32400',
      'https://remote.plex.direct:32400',
      'http://192.168.1.2:32400',
      'https://relay.plex.direct:8443',
    ]);
  });

  it('tolerates junk', () => {
    expect(parseServers(null)).toEqual([]);
    expect(parseServers([{ provides: 'server' }])).toEqual([]);
  });
});

describe('parseSections', () => {
  it('keeps movie and show libraries', () => {
    const json = { MediaContainer: { Directory: [{ key: '1', type: 'movie' }, { key: '2', type: 'show' }, { key: '3', type: 'artist' }] } };
    expect(parseSections(json)).toEqual([
      { key: '1', kind: 'movie' },
      { key: '2', kind: 'tv' },
    ]);
  });
});

describe('parseEntries', () => {
  it('reads the TMDB id from the guids and skips items without one', () => {
    const json = {
      MediaContainer: {
        totalSize: 3,
        Metadata: [
          { ratingKey: '10', Guid: [{ id: 'imdb://tt1' }, { id: 'tmdb://550' }] },
          { ratingKey: '11', Guid: [{ id: 'imdb://tt2' }] },
          { ratingKey: '12' },
        ],
      },
    };
    expect(parseEntries(json, 'movie')).toEqual({ entries: [{ kind: 'movie', tmdbId: 550, ratingKey: '10' }], total: 3 });
  });
});

describe('links', () => {
  it('builds a Plex link', () => {
    expect(playUrl({ machineId: 'abc', ratingKey: '10' })).toBe(
      'https://app.plex.tv/desktop/#!/server/abc/details?key=%2Flibrary%2Fmetadata%2F10',
    );
    expect(appUrl({ machineId: 'abc', ratingKey: '10' })).toBe('plex://preplay/?metadataKey=%2Flibrary%2Fmetadata%2F10&server=abc');
    expect(itemKey('tv', 5)).toBe('tv:5');
    expect(unavailableReason('disconnected')).toMatch(/isn't connected/);
    expect(unavailableReason('unavailable')).toMatch(/Not on any/);
  });
});
