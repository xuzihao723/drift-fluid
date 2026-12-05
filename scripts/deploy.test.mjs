import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('the publication tag can be retried and cannot replace a different commit', async () => {
  const { publishTag } = await import('./deploy.mjs');
  assert.equal(typeof publishTag, 'function');
  const revision = 'a'.repeat(40);
  const ref = 'refs/tags/portfolio-published/' + revision;
  const other = 'b'.repeat(40);
  const pushes = [];
  publishTag(revision, (...args) => { pushes.push(args); });
  assert.deepEqual(pushes, [['push', 'origin', revision + ':' + ref]]);

  function alreadyPushed(peeled) {
    return (...args) => {
      if (args[0] === 'push') throw new Error('Existing remote ref');
      assert.deepEqual(args, ['ls-remote', 'origin', ref, ref + '^{}']);
      return other + '\t' + ref + '\n' + peeled + '\t' + ref + '^{}';
    };
  }
  publishTag(revision, alreadyPushed(revision));
  assert.throws(() => publishTag(revision, alreadyPushed(other)), /Could not publish/);
});

test('release verification waits for the last image and checks the canonical root', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'drift-release-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const manifest = {
    schema: 1, slug: 'drift', primary: 'https://drift-fluid.pages.dev/',
    image: 'shots/cover.jpg', media: [{ path: 'shots/phone.jpg' }]
  };
  const files = new Map([
    ['index.html', '<title>Drift</title>'], ['portfolio.json', JSON.stringify(manifest)],
    ['shots/cover.jpg', 'cover bytes'], ['shots/phone.jpg', 'phone bytes']
  ]);
  await mkdir(join(dir, 'shots'));
  for (const [file, body] of files) await writeFile(join(dir, file), body);

  const requests = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    requests.push(path);
    const file = path === '/' ? 'index.html' : path.slice(1);
    const firstPhone = path === '/shots/phone.jpg' && requests.filter(p => p === path).length === 1;
    res.end(firstPhone ? 'old image' : files.get(file));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const options = { origin: 'http://127.0.0.1:' + server.address().port, attempts: 2, delayMs: 0 };
  const { readArtifacts, verifyProduction } = await import('./deploy.mjs');
  const artifacts = await readArtifacts(dir);
  await verifyProduction(artifacts, 'a'.repeat(40), options);
  assert.deepEqual(new Set(requests), new Set(['/', '/portfolio.json', '/shots/cover.jpg', '/shots/phone.jpg']));
  assert.equal(requests.filter(path => path === '/shots/phone.jpg').length, 2);

  files.set('portfolio.json', '<html>SPA fallback</html>');
  await assert.rejects(verifyProduction(artifacts, 'a'.repeat(40), { ...options, attempts: 1 }), /portfolio\.json/);
  manifest.image = '../outside.jpg';
  await writeFile(join(dir, 'portfolio.json'), JSON.stringify(manifest));
  await assert.rejects(readArtifacts(dir), /image path/i);
});
