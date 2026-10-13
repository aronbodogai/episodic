/** Which language TMDB titles are shown in. */
export type TitleLanguage = 'device' | 'english';

export const ENGLISH = 'en-US';

/** The language code before any region: "hu-HU" is "hu". */
export function baseLanguage(tag: string): string {
  return tag.split('-')[0].toLowerCase();
}

/** The language to ask TMDB for. */
export function requestLanguage(preference: TitleLanguage, deviceTag: string): string {
  return preference === 'english' ? ENGLISH : deviceTag;
}

/**
 * TMDB answers with the original title when it has no translation for the language asked for,
 * so an anime shows in Japanese on a device with no translation. That is the case when the title
 * came back unchanged, the original language isn't the one asked for, and English isn't asked already.
 */
export function needsEnglishFallback(
  item: { name?: string; originalName?: string; originalLanguage?: string },
  language: string,
): boolean {
  const asked = baseLanguage(language);
  if (asked === 'en') return false;
  if (!item.name || !item.originalName || !item.originalLanguage) return false;
  return item.name === item.originalName && item.originalLanguage.toLowerCase() !== asked;
}
