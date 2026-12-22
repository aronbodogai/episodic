// Looks for secrets in the project's files with TruffleHog (NFR-SEC-5). Nothing leaves this computer:
// matches aren't tried against the services they belong to.
//
// Finds TruffleHog at TRUFFLEHOG_PATH, in .tools/trufflehog, or on the PATH.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const name = process.platform === 'win32' ? 'trufflehog.exe' : 'trufflehog';
const local = join(root, '.tools', 'trufflehog', name);
const scanner = process.env.TRUFFLEHOG_PATH ?? (existsSync(local) ? local : name);
const scan = spawnSync(
  scanner,
  ['filesystem', '--no-update', '--no-verification', '--fail', '--fail-on-scan-errors', '--exclude-paths', 'scripts/secret-scan-excludes.txt', '.'],
  // The findings themselves aren't printed: they'd put the secret in the build log.
  { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] },
);
if (scan.error?.code === 'ENOENT' && !process.env.CI) {
  console.log('Note: skipped, TruffleHog is not installed here. The pull request check runs it.');
} else if (scan.error || scan.status !== 0) {
  console.error(scan.error?.message ?? 'TruffleHog found a match or could not finish. Look at the results on your own machine before pushing.');
  process.exitCode = 1;
}
