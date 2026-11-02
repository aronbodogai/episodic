import { directLink, wantedProperties } from '../watch-links';

describe('wantedProperties', () => {
  it('asks only for the services in the list, once each', () => {
    expect(wantedProperties('tv', [8, 1796, 1899, 9999])).toEqual(['P1874', 'P8298']);
    expect(wantedProperties('movie', [337])).toEqual(['P7595', 'P13902']);
    expect(wantedProperties('tv', [9999])).toEqual([]);
  });
});

describe('directLink', () => {
  it('builds the title page from the service ID', () => {
    expect(directLink('tv', 8, 'HU', { P1874: '80057281' })).toBe('https://www.netflix.com/title/80057281');
    expect(directLink('tv', 1899, 'HU', { P8298: 'show/93ba22b1' })).toBe('https://play.hbomax.com/show/93ba22b1');
  });

  it('prefers the first ID Wikidata has', () => {
    const ids = { P7596: '3jLIGMDYINqD', P13902: 'entity-422f' };
    expect(directLink('tv', 337, 'US', ids)).toBe('https://www.disneyplus.com/series/wp/3jLIGMDYINqD');
    expect(directLink('tv', 337, 'US', { P13902: 'entity-422f' })).toBe('https://www.disneyplus.com/browse/entity-422f');
  });

  it("uses Amazon's US store IDs only in the US", () => {
    expect(directLink('tv', 9, 'US', { P8055: 'B07QQQ52B3' })).toBe('https://www.amazon.com/gp/video/detail/B07QQQ52B3');
    expect(directLink('tv', 119, 'HU', { P8055: 'B07QQQ52B3' })).toBeNull();
  });

  it('ignores IDs for other services and unknown providers', () => {
    expect(directLink('tv', 350, 'US', { P1874: '80057281' })).toBeNull();
    expect(directLink('tv', 9999, 'US', { P1874: '80057281' })).toBeNull();
  });
});
