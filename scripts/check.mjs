// The quality gate (NFR-DONE-4): everything that has to pass before a merge, all at once.
//
//   npm run check
//
// Lines starting with "Note:" in a check's output are shown even when it passes.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const node = process.execPath;
const tsc = join(root, 'node_modules/typescript/bin/tsc');

const checks = {
  'App types': [root, tsc, '--noEmit'],
  'App lint': [root, 'node_modules/expo/bin/cli', 'lint'],
  'App tests': [root, 'node_modules/jest/bin/jest.js'],
  'Worker types': [join(root, 'worker'), 'node_modules/typescript/bin/tsc', '--noEmit'],
  'Worker tests': [join(root, 'worker'), '--test', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'test/*.test.ts'],
  'Website tests': [join(root, 'site'), '--test'],
  'Web build and size': [root, 'scripts/web-size.mjs'],
  'Code rules': [root, 'scripts/code-rules.mjs'],
  'Licence list': [root, 'scripts/third-party.mjs', '--check'],
  'Secret scan': [root, 'scripts/secret-scan.mjs'],
};

const failed = [];
await Promise.all(
  Object.entries(checks).map(
    ([name, [cwd, ...args]]) =>
      new Promise((done) => {
        const start = Date.now();
        let output = '';
        const child = spawn(node, args, { cwd });
        child.stdout.on('data', (data) => (output += data));
        child.stderr.on('data', (data) => (output += data));
        child.on('close', (code) => {
          console.log(`${code === 0 ? 'ok    ' : 'FAILED'} ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
          for (const note of output.match(/^Note: .*$/gm) ?? []) console.log(`       ${note}`);
          if (code !== 0) failed.push(`\n--- ${name} ---\n${output}`);
          done();
        });
      }),
  ),
);
console.log(failed.join('\n'));
if (failed.length > 0) process.exitCode = 1;
