import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const production = 'https://drift-fluid.pages.dev/';

export async function readArtifacts(directory) {
  const manifestBytes = await readFile(join(directory, 'portfolio.json'));
  const manifest = JSON.parse(manifestBytes);
  if (manifest.schema !== 1 || manifest.slug !== 'drift' || manifest.primary !== production || !Array.isArray(manifest.media)) {
    throw new Error('The built portfolio manifest must describe the Drift production site.');
  }
  const files = new Map([
    ['index.html', await readFile(join(directory, 'index.html'))],
    ['portfolio.json', manifestBytes]
  ]);
  const images = new Set([manifest.image, ...manifest.media.map(item => item.path)]);
  for (const path of images) {
    if (typeof path !== 'string' || /[\\:?#]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error('The portfolio manifest contains an invalid image path.');
    }
    files.set(path, await readFile(join(directory, path)));
  }
  return files;
}

export async function verifyProduction(files, revision, { origin = production, attempts = 10, delayMs = 5000 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const checks = await Promise.allSettled(Array.from(files, async ([path, expected]) => {
      const resource = path === 'index.html' ? '/' : path.split('/').map(encodeURIComponent).join('/');
      const url = new URL(resource, origin);
      url.searchParams.set('portfolio-check', revision + '-' + attempt);
      const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
      if (!response.ok || !expected.equals(Buffer.from(await response.arrayBuffer()))) {
        throw new Error('Production does not yet match ' + path);
      }
    }));
    const failed = checks.find(check => check.status === 'rejected');
    if (!failed) return;
    if (attempt === attempts) throw failed.reason;
    await sleep(delayMs);
  }
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

function checkMain(revision) {
  git('fetch', '--quiet', '--no-tags', 'origin', 'refs/heads/main');
  try {
    git('merge-base', '--is-ancestor', revision, git('rev-parse', 'FETCH_HEAD'));
  } catch {
    throw new Error('Push the release commit to origin/main before publishing.');
  }
}

export function publishTag(revision, gitCommand = git) {
  const ref = 'refs/tags/portfolio-published/' + revision;
  try {
    gitCommand('push', 'origin', revision + ':' + ref);
  } catch {
    // A concurrent push or an existing annotated tag may already identify this commit.
    const rows = gitCommand('ls-remote', 'origin', ref, ref + '^{}').split(/\r?\n/);
    const tags = new Map();
    for (const row of rows) {
      const [hash, name] = row.split('\t');
      tags.set(name, hash);
    }
    if ((tags.get(ref + '^{}') ?? tags.get(ref)) !== revision) {
      throw new Error('Could not publish ' + ref + '. Check the remote tag and Git push access.');
    }
  }
}

async function deploy() {
  const revision = git('rev-parse', '--verify', 'HEAD^{commit}');
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Expected a full 40-character Git commit hash.');
  if (git('status', '--porcelain')) throw new Error('Commit all release files before publishing.');
  checkMain(revision);
  const files = await readArtifacts('dist');
  const wrangler = process.env.WRANGLER_JS;
  const cli = wrangler
    ? [wrangler]
    : [process.env.npm_execpath, 'exec', '--yes', '--package=wrangler@4.168.0', '--', 'wrangler'];
  execFileSync(process.execPath, [...cli, 'pages', 'deploy', 'dist', '--project-name', 'drift-fluid',
    '--branch', 'main', '--commit-hash', revision], { stdio: 'inherit' });
  await verifyProduction(files, revision);
  checkMain(revision);
  publishTag(revision);
  console.log('Verified Drift production and published portfolio-published/' + revision);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  deploy().catch(error => { console.error(error.message); process.exitCode = 1; });
}
