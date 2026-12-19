// CLAUDE.md is loaded whole into every agent session of this repo, so it stays
// short: the rules, the release checklist, the commands, the traps. What a task
// needs only sometimes lives in docs/, which the site must not serve — Pages
// serves the repo root, so functions/_middleware.js blocks the folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const middleware = read('functions/_middleware.js');
const list = middleware.match(/const BLOCKED = \[([\s\S]*?)\];/);
const BLOCKED = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
// The same rule as `blocked()` in the middleware: an entry ending with «/» is a prefix.
const blocked = (pathname) =>
  BLOCKED.some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p));

test('the middleware still decides by the rule this test repeats', () => {
  assert.match(
    middleware,
    /BLOCKED\.some\(\(p\) => \(p\.endsWith\('\/'\) \? pathname\.startsWith\(p\) : pathname === p\)\)/,
  );
  assert.match(middleware, /if \(blocked\(pathname\)\) \{\s*return withSecurityHeaders\(new Response\('Not Found', \{ status: 404 \}\)\);/);
});

test('internal files are not served: docs/ and the rest of the blocklist', () => {
  for (const f of readdirSync(new URL('../docs/', import.meta.url))) {
    assert.ok(blocked(`/docs/${f}`), `/docs/${f} is served`);
  }
  for (const p of [
    '/docs/', '/docs/pages.md', '/CLAUDE.md', '/CHANGELOG.md', '/README.md', '/content.seed.json',
    '/wrangler.toml', '/.gitignore', '/.sonarcloud.properties', '/.github/workflows/ci.yml',
    '/scripts/check.sh', '/tests/docs.test.mjs',
  ]) assert.ok(blocked(p), `${p} is served`);
  for (const p of ['/', '/notes', '/privacy', '/LICENSE', '/NOTICE', '/docs', '/documents']) {
    assert.ok(!blocked(p), `${p} is blocked`);
  }
});

// The asset layer decodes a path before the lookup, so the list must be matched against the
// decoded spelling: «/%64ocs/cms.md» and «/CLAUDE%2Emd» were served until v4.25.3.
test('an escaped spelling of a path is the path: one address, one guard', async () => {
  await import('./seed-json.mjs');
  const { canonicalPath, onRequest } = await import('../functions/_middleware.js');
  for (const [raw, plain] of [
    ['/%64ocs/cms.md', '/docs/cms.md'], ['/docs%2Fcms.md', '/docs/cms.md'], ['/docs%2fcms.md', '/docs/cms.md'],
    ['/CLAUDE%2Emd', '/CLAUDE.md'], ['/CLAUD%45.md', '/CLAUDE.md'], ['/content.seed%2Ejson', '/content.seed.json'],
    ['/%2Egithub%2Fworkflows/ci.yml', '/.github/workflows/ci.yml'], ['/scripts%2Fcheck.sh', '/scripts/check.sh'],
    ['/%70rivacy', '/privacy'], ['/%65n/', '/en/'], ['//en//', '/en/'], ['/a%2F%2Fb', '/a/b'],
  ]) {
    assert.equal(canonicalPath(raw), plain);
    assert.ok(blocked(plain) === blocked(canonicalPath(raw)));
  }
  // What needs its escape keeps it, and one pass never decodes twice.
  for (const same of ['/', '/notes/a-b_c~d.1', '/%D0%B0', '/a%20b', '/a%3Fb', '/a%23b', '/%2564ocs/cms.md', '/100%25', '/a%', '/a%zz']) {
    assert.equal(canonicalPath(same), same);
  }

  // Through the handler: the asset layer (`next`) must not be asked for an escaped spelling.
  const ask = async (path) => {
    let served = false;
    const res = await onRequest({
      request: new Request('https://s.morgunov.tech' + path),
      env: {},
      waitUntil() {},
      next: async () => { served = true; return new Response('the file', { status: 200 }); },
    });
    return { res, served };
  };
  for (const [raw, plain] of [
    ['/%64ocs/cms.md', '/docs/cms.md'], ['/CLAUDE%2Emd', '/CLAUDE.md'], ['/content.seed%2Ejson', '/content.seed.json'],
    ['/scripts%2Fcheck.sh', '/scripts/check.sh'], ['/x/..%2Fdocs/cms.md', '/docs/cms.md'], ['/%70rivacy', '/privacy'],
    ['/%75ses?a=1', '/uses?a=1'],
  ]) {
    const { res, served } = await ask(raw);
    assert.equal(res.status, 308, raw);
    assert.equal(res.headers.get('location'), 'https://s.morgunov.tech' + plain, raw);
    assert.ok(!served, `${raw} reached the asset layer`);
  }
  for (const p of ['/docs/cms.md', '/CLAUDE.md', '/content.seed.json', '/scripts/check.sh', '/.github/workflows/ci.yml']) {
    const { res, served } = await ask(p);
    assert.equal(res.status, 404, p);
    assert.ok(!served, `${p} reached the asset layer`);
  }
});

test('a blocked path reaches the middleware: _routes.json does not exclude it', () => {
  const { exclude } = JSON.parse(read('_routes.json'));
  for (const rule of exclude) {
    const prefix = rule.replace(/\*$/, '');
    for (const p of BLOCKED) {
      const hit = rule.endsWith('*') ? p.startsWith(prefix) || prefix.startsWith(p) : blocked(rule);
      assert.ok(!hit, `${rule} takes ${p} past the Functions`);
    }
  }
});

test('CLAUDE.md stays short, and every reference file it names exists', () => {
  const claude = read('CLAUDE.md');
  const size = Buffer.byteLength(claude);
  assert.ok(size <= 25 * 1024, `CLAUDE.md is ${size} bytes: move descriptions into docs/, keep the rule`);
  const named = new Set([...claude.matchAll(/`(docs\/[a-z-]+\.md)`/g)].map((m) => m[1]));
  assert.ok(named.size >= 5, 'the index of reference files is gone');
  for (const f of named) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), `${f} is named in CLAUDE.md and missing`);
  for (const f of readdirSync(new URL('../docs/', import.meta.url))) {
    assert.ok(named.has(`docs/${f}`), `docs/${f} is not in the index of CLAUDE.md`);
  }
});

test('a reference from one file to a section of another names a heading that exists', () => {
  const files = ['CLAUDE.md', ...readdirSync(new URL('../docs/', import.meta.url)).map((f) => `docs/${f}`)];
  const headings = Object.fromEntries(files.map((f) => [f, read(f).split('\n').filter((l) => /^#{1,3} /.test(l)).join('\n')]));
  for (const f of files) {
    // «Section» in `docs/x.md` — the form every cross-reference uses.
    for (const m of read(f).matchAll(/«([^»]+)» in `((?:docs\/[a-z-]+|CLAUDE)\.md)`/g)) {
      assert.ok(headings[m[2]].includes(m[1]), `${f}: «${m[1]}» is not a heading of ${m[2]}`);
    }
  }
});

test('/ds/* is the services\' layer, not a search result: noindex in _headers (v4.25.3)', () => {
  const headers = readFileSync(new URL('../_headers', import.meta.url), 'utf8');
  const block = headers.split(/\n(?=\S)/).find((b) => b.startsWith('/ds/*'));
  assert.ok(block, 'the /ds/* block');
  // The value of /* is detached first: a path inherits every rule that matches it.
  assert.match(block, /\n {2}! X-Robots-Tag\n {2}X-Robots-Tag: noindex(\n|$)/);
});
