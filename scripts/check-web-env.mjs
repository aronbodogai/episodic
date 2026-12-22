// Stops a release build of the web app that is missing a value it needs, or whose TMDB token TMDB
// rejects, so a broken app never goes live. Cloudflare's build provides the values as build variables;
// on your own machine they come from the same .env files Expo reads, nearest first.
//
//   node scripts/check-web-env.mjs   (run by `npm run build:web:release`)

import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

const REQUIRED = [
  'EXPO_PUBLIC_TMDB_READ_TOKEN',
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'EXPO_PUBLIC_PUSH_URL',
  'EXPO_PUBLIC_CALENDAR_URL',
  'EXPO_PUBLIC_PRIVACY_URL',
  'EXPO_PUBLIC_SUPPORT_URL',
];

// The app works without these, minus a feature.
const OPTIONAL = { EXPO_PUBLIC_API_URL: 'Send feedback stays hidden' };

// Values already in the environment win, then the first file that sets them, like Expo.
for (const file of ['.env.production.local', '.env.local', '.env.production', '.env']) {
  const path = join(root, file);
  if (existsSync(path)) process.loadEnvFile(path);
}

const missing = REQUIRED.filter((name) => !process.env[name]?.trim());
if (missing.length > 0) {
  console.error(`The web app can't be built for release without: ${missing.join(', ')}.`);
  console.error('Add them to .env, or to the build variables of the episodic-web Worker in Cloudflare.');
  process.exit(1);
}

for (const [name, effect] of Object.entries(OPTIONAL)) {
  if (!process.env[name]?.trim()) console.warn(`${name} isn't set: ${effect}.`);
}

// Every screen loads from TMDB, so a bad token ships an app that shows nothing. The API Read Access
// Token is three dot-separated parts; anything else was cut short or picked up extra characters.
const token = process.env.EXPO_PUBLIC_TMDB_READ_TOKEN;
const fix = "Paste the whole API Read Access Token from themoviedb.org/settings/api; it's about 240 characters.";
if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
  console.error(`EXPO_PUBLIC_TMDB_READ_TOKEN isn't a complete API Read Access Token (${token.length} characters). ${fix}`);
  process.exit(1);
}
const tmdb = await fetch('https://api.themoviedb.org/3/authentication', {
  headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  signal: AbortSignal.timeout(10_000),
}).catch(() => null);
await tmdb?.body?.cancel();
// exitCode rather than exit(): exiting right after a fetch can crash Node on Windows.
if (tmdb?.status === 401) {
  console.error(`TMDB rejects EXPO_PUBLIC_TMDB_READ_TOKEN. ${fix}`);
  process.exitCode = 1;
} else if (!tmdb?.ok) {
  console.warn(`Couldn't ask TMDB about EXPO_PUBLIC_TMDB_READ_TOKEN (${tmdb ? `HTTP ${tmdb.status}` : 'no answer'}), so building anyway.`);
}
