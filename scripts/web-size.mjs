// Builds the web app into .expo/web-size and measures the JavaScript the first page downloads
// (NFR-PERF-3). The size is a guide: going over it prints a note and never fails the build.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const GUIDE_KB = 400;
const root = join(import.meta.dirname, '..');
const out = join('.expo', 'web-size');

const build = spawnSync(process.execPath, ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--output-dir', out], {
  cwd: root,
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(build.status ?? 1);

const html = readFileSync(join(root, out, 'index.html'), 'utf8');
const dir = join(root, out, '_expo/static/js/web');
let first = 0;
let all = 0;
for (const name of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
  const size = gzipSync(readFileSync(join(dir, name))).length / 1000;
  all += size;
  if (html.includes(name)) first += size;
}
if (first === 0) throw new Error('index.html loads no JavaScript from the build.');
console.log(
  `Note: the first page loads ${first.toFixed(0)} KB of JavaScript (gzip) plus its own screen, ${first > GUIDE_KB ? 'over' : 'within'} the ${GUIDE_KB} KB guide. All screens: ${all.toFixed(0)} KB.`,
);
