// Rules the type checker and linter don't know (NFR-MNT-2, NFR-SEC-9, NFR-EXT-2).
import { globSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

const root = join(import.meta.dirname, '..');
const RULES = [
  {
    files: 'src/core/**/*.{ts,tsx}',
    pattern: /\bfetch\(|localStorage|from '(react|react-native|expo[\w-]*|@supabase\/[\w-]+)[/']|from '@\/(services|data|components|state|hooks|tmdb|tvmaze|wikidata)\//,
    problem: 'src/core is pure: no network, storage, React or Expo. Pass the data in.',
  },
  {
    files: 'src/**/*.{ts,tsx}',
    pattern: /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*=|insertAdjacentHTML|document\.write/,
    problem: 'Text from services, files and people is never rendered as HTML.',
  },
  {
    files: 'src/**/*.{ts,tsx}',
    // Reading a picked file, Plex's own timeout, the wrapper itself, and the reload of a missing file.
    except: ['src/services/files.ts', 'src/services/plex.ts', 'src/services/http.ts', 'src/services/reload.web.ts'],
    pattern: /(?<![\w.])fetch\(/,
    problem: 'Use fetchWithTimeout, so a stalled connection ends.',
  },
];

const found = [];
for (const { files, except = [], pattern, problem } of RULES) {
  for (const file of globSync(files, { cwd: root }).map((f) => f.split(sep).join('/'))) {
    if (file.includes('__tests__') || except.includes(file)) continue;
    readFileSync(join(root, file), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (pattern.test(line) && !/^\s*(\/\/|\/?\*)/.test(line)) found.push(`${file}:${i + 1} ${line.trim()}\n    ${problem}`);
      });
  }
}
if (found.length > 0) {
  console.error(found.join('\n'));
  process.exitCode = 1;
}
