// Publishes the production build to the `gh-pages` branch, which GitHub Pages
// serves at https://<user>.github.io/<repo>/.
//
//   npm run deploy:pages
//
// The branch holds only the built files as a single commit, replaced on every
// deploy, so the 35-40 MB DuckDB WebAssembly binaries never pile up in history.
// `base: './'` in vite.config.ts is what lets the same build run under the
// /<repo>/ sub-path.

import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const run = (cmd, args, cwd = ROOT, quiet = false) =>
  execFileSync(cmd, args, { cwd, stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8' });
const git = (args, cwd, quiet) => run('git', args, cwd, quiet);
const read = (args) => git(args, ROOT, true).trim();

const remote = read(['remote', 'get-url', 'origin']);
const sha = read(['rev-parse', '--short', 'HEAD']);
const dirty = read(['status', '--porcelain']) !== '';
const name = read(['config', 'user.name']);
const email = read(['config', 'user.email']);

console.log('Building...');
run(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '--noEmit']);
run(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build']);
if (!existsSync(join(DIST, 'index.html'))) throw new Error('build did not produce dist/index.html');

// Pages runs Jekyll by default; this file turns that off so files are served as-is.
writeFileSync(join(DIST, '.nojekyll'), '');

rmSync(join(DIST, '.git'), { recursive: true, force: true });
try {
  git(['init', '-q', '-b', 'gh-pages'], DIST);
  git(['add', '-A'], DIST, true);
  git(['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '-q', '-m', `Deploy ${sha}${dirty ? ' (with uncommitted changes)' : ''}`], DIST);
  console.log(`Pushing dist/ to ${remote} (gh-pages)...`);
  git(['push', '--force', remote, 'gh-pages:gh-pages'], DIST);
} finally {
  rmSync(join(DIST, '.git'), { recursive: true, force: true });
}
console.log('Published. GitHub Pages usually updates within a minute or two.');
