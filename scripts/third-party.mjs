// Lists the packages the app is built with and their licences in docs/THIRD_PARTY.md (NFR-LIC-4).
//
//   node scripts/third-party.mjs           write the list
//   node scripts/third-party.mjs --check   fail if it's out of date or a licence isn't allowed
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// MPL-2.0 is lightningcss and CC-BY-4.0 is caniuse-lite: build tools that don't ship in the app.
const ALLOWED = /^\(?(MIT|MIT-0|ISC|BSD-2-Clause|BSD-3-Clause|0BSD|Apache-2\.0|BlueOak-1\.0\.0|Unlicense|CC0-1\.0|Python-2\.0|Zlib|WTFPL|MPL-2\.0|CC-BY-4\.0)( (OR|AND) [\w.-]+)*\)?$/;

const root = join(import.meta.dirname, '..');
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const packages = new Map();
const refused = [];
for (const [path, pkg] of Object.entries(lock.packages)) {
  const name = path.split('node_modules/').at(-1);
  if (!name || pkg.dev) continue;
  packages.set(`${name} ${pkg.version}`, pkg.license ?? 'unknown');
  if (!ALLOWED.test(pkg.license ?? '')) refused.push(`${name}@${pkg.version}: ${pkg.license ?? 'no licence given'}`);
}
if (refused.length > 0) {
  console.error(`Check these licences, then allow them in scripts/third-party.mjs:\n${refused.join('\n')}`);
  process.exit(1);
}
const rows = [...packages]
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([name, license]) => `| ${name} | ${license} |`)
  .join('\n');
const output = `# Third-party licences\n\nEvery npm package the app is built with, from \`package-lock.json\`. Some are build tools that don't end up in the app. Written by \`node scripts/third-party.mjs\`.\n\n| Package | Licence |\n| --- | --- |\n${rows}\n`;
const file = join(root, 'docs', 'THIRD_PARTY.md');
if (!process.argv.includes('--check')) writeFileSync(file, output);
else if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== output) {
  console.error('docs/THIRD_PARTY.md is out of date. Run: node scripts/third-party.mjs');
  process.exitCode = 1;
}
