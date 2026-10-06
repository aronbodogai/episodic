// Starts the Expo dev server for a local end-to-end run on the web, with feedback pointed
// at the local Worker (cd worker && npm run dev) and accounts at the mock Supabase Auth
// (node scripts/mock-supabase.mjs). Values already set in the environment win.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = process.argv[2] ?? '8081';
const child = spawn('npx', ['expo', 'start', '--port', port], {
  cwd: root,
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8787',
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321',
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? 'local-publishable-key',
  },
});
child.on('exit', (code) => process.exit(code ?? 0));
