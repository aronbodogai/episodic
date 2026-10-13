import { getLocales } from 'expo-localization';
import { kv } from './kv';

import type { ReminderPrefs } from '@/core/digest';
import type { TitleLanguage } from '@/core/title-language';
import { setTitleLanguage } from '@/tmdb/client';

/** Preferences stay on the device, like the library. */
export interface Settings {
  onboarded: boolean;
  /** ISO 3166-1 country code for release dates and streaming services. */
  region: string;
  /** The language titles are shown in: the device's, or always English. */
  titleLanguage: TitleLanguage;
  digestHour: number;
  digestMinute: number;
  reminders: ReminderPrefs;
}

const KEY = 'settings';

export function defaultSettings(): Settings {
  return {
    onboarded: false,
    region: getLocales()[0]?.regionCode ?? 'US',
    titleLanguage: 'device',
    digestHour: 9,
    digestMinute: 0,
    reminders: { episodes: true, premieresFinales: true, movieDigital: true },
  };
}

export function loadSettings(): Settings {
  const defaults = defaultSettings();
  try {
    const raw = kv.get(KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw) as Partial<Settings>;
    const settings = { ...defaults, ...saved, reminders: { ...defaults.reminders, ...saved.reminders } };
    setTitleLanguage(settings.titleLanguage);
    return settings;
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: Settings): void {
  setTitleLanguage(settings.titleLanguage);
  kv.set(KEY, JSON.stringify(settings));
}

/** Countries offered in the picker. TMDB has data for many more; these cover most people. */
export const REGIONS: { code: string; name: string }[] = [
  { code: 'AR', name: 'Argentina' },
  { code: 'AT', name: 'Austria' },
  { code: 'AU', name: 'Australia' },
  { code: 'BE', name: 'Belgium' },
  { code: 'BR', name: 'Brazil' },
  { code: 'CA', name: 'Canada' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'CZ', name: 'Czechia' },
  { code: 'DE', name: 'Germany' },
  { code: 'DK', name: 'Denmark' },
  { code: 'ES', name: 'Spain' },
  { code: 'FI', name: 'Finland' },
  { code: 'FR', name: 'France' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'HU', name: 'Hungary' },
  { code: 'IE', name: 'Ireland' },
  { code: 'IN', name: 'India' },
  { code: 'IT', name: 'Italy' },
  { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' },
  { code: 'MX', name: 'Mexico' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'NO', name: 'Norway' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'PL', name: 'Poland' },
  { code: 'PT', name: 'Portugal' },
  { code: 'RO', name: 'Romania' },
  { code: 'SE', name: 'Sweden' },
  { code: 'TR', name: 'Türkiye' },
  { code: 'US', name: 'United States' },
];

export function regionName(code: string): string {
  return REGIONS.find((r) => r.code === code)?.name ?? code;
}
