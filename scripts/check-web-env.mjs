// Stops a release build of the web app that is missing a value it needs, so a broken app never goes
// live. Cloudflare's build provides them as build variables; on your own machine they come from the
// same .env files Expo reads, nearest first.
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
