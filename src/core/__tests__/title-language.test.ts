import { needsEnglishFallback, requestLanguage } from '../title-language';

const anime = { name: '進撃の巨人', originalName: '進撃の巨人', originalLanguage: 'ja' };

describe('needsEnglishFallback', () => {
  it('falls back for an untranslated title', () => {
    expect(needsEnglishFallback(anime, 'hu-HU')).toBe(true);
  });
  it('keeps a translated title', () => {
    expect(needsEnglishFallback({ ...anime, name: 'Attack on Titan' }, 'hu-HU')).toBe(false);
  });
  it('keeps a title whose original language is the one asked for', () => {
    expect(needsEnglishFallback({ name: 'Dark', originalName: 'Dark', originalLanguage: 'de' }, 'de-DE')).toBe(false);
  });
  it('does nothing when English is asked for', () => {
    expect(needsEnglishFallback(anime, 'en-GB')).toBe(false);
  });
  it('does nothing without the original language', () => {
    expect(needsEnglishFallback({ name: 'x', originalName: 'x' }, 'hu-HU')).toBe(false);
  });
});

describe('requestLanguage', () => {
  it('uses the device or English', () => {
    expect(requestLanguage('device', 'hu-HU')).toBe('hu-HU');
    expect(requestLanguage('english', 'hu-HU')).toBe('en-US');
  });
});
