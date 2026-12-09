// kit/v1/edge.js — what the family's Functions and Workers do the same way. The services take
// the file from here, so its tests live here; what this site does with it (the admin's guard, the
// redirect of about-me-page-cr2.pages.dev) is in lib.test.mjs and breadcrumbs.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildOf, clientIp, fetchWithTimeout, getOrHead, json, rateLimit, sameOrigin, technicalHostRedirect, withBuild } from '../kit/v1/edge.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('the file has no dependency and names no service', () => {
  const src = read('kit/v1/edge.js');
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(src, /\brequire\(/);
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /morgunov|foundyou|fprint|good-pass|pages\.dev/i);
});

test('technicalHostRedirect: the exact host, GET and HEAD, the path and the query; skip keeps a prefix', () => {
  const to = { site: 'https://tool.example', host: 'tool-abc.pages.dev', skip: ['/api/'] };
  const req = (url, method = 'GET') => new Request(url, { method });
  const moved = technicalHostRedirect(req('https://tool-abc.pages.dev/en/?a=1&b=2'), to);
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get('location'), 'https://tool.example/en/?a=1&b=2');
  assert.equal(moved.headers.get('x-robots-tag'), 'noindex');
  assert.equal(moved.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal(technicalHostRedirect(req('https://tool-abc.pages.dev/', 'HEAD'), to).status, 301);
  assert.equal(technicalHostRedirect(req('https://tool-abc.pages.dev/', 'POST'), to), null);
  assert.equal(technicalHostRedirect(req('https://tool-abc.pages.dev/api/geo?lat=1'), to), null);
  assert.equal(technicalHostRedirect(req('https://tool-abc.pages.dev/api/geo'), { ...to, skip: undefined }).status, 301);
  for (const host of ['preview.tool-abc.pages.dev', 'tool-xyz.pages.dev', 'tool.example', 'tool-abc.pages.dev.evil.example', 'localhost:8788']) {
    assert.equal(technicalHostRedirect(req(`https://${host}/`), to), null, host);
  }
});

test('buildOf: seven hex digits of the deployed commit, else the fallback; withBuild sets X-Build', async () => {
  assert.equal(buildOf({ CF_PAGES_COMMIT_SHA: 'ABCDEF0123456789abcdef0123456789abcdef01' }), 'abcdef0');
  assert.equal(buildOf({ CF_PAGES_COMMIT_SHA: 'abc1234' }, 'fallbak'), 'abc1234');
  for (const env of [undefined, null, {}, { CF_PAGES_COMMIT_SHA: '' }, { CF_PAGES_COMMIT_SHA: 'main' }, { CF_PAGES_COMMIT_SHA: 'abc12' }, { CF_PAGES_COMMIT_SHA: 1234567 }, { CF_PAGES_COMMIT_SHA: 'abc1234\r\nX-Evil: 1' }]) {
    assert.equal(buildOf(env, '73d1288'), '73d1288');
    assert.equal(buildOf(env), '');
  }
  const res = new Response('page', { status: 203, headers: { 'content-type': 'text/html', 'x-build': 'old' } });
  const marked = withBuild(res, 'abc1234');
  assert.equal(marked.headers.get('x-build'), 'abc1234');
  assert.equal(marked.headers.get('content-type'), 'text/html');
  assert.equal(marked.status, 203);
  assert.equal(await marked.text(), 'page');
  const bare = new Response('x');
  assert.equal(withBuild(bare, ''), bare);
});

test('sameOrigin: Sec-Fetch-Site same-origin, else the host of Origin, else of Referer, else no', () => {
  const req = (headers, url = 'https://tool.example/api/x') => new Request(url, { headers });
  assert.equal(sameOrigin(req({ 'Sec-Fetch-Site': 'same-origin' })), true);
  for (const value of ['same-site', 'cross-site', 'none']) assert.equal(sameOrigin(req({ 'Sec-Fetch-Site': value })), false, value);
  assert.equal(sameOrigin(req({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://tool.example' })), false);
  assert.equal(sameOrigin(req({ Origin: 'https://tool.example' })), true);
  assert.equal(sameOrigin(req({ Origin: 'https://tool.example:8443' })), false);
  assert.equal(sameOrigin(req({ Origin: 'https://evil.example', Referer: 'https://tool.example/' })), false);
  assert.equal(sameOrigin(req({ Origin: 'null', Referer: 'https://tool.example/' })), true); // an unparsable Origin says nothing
  assert.equal(sameOrigin(req({ Referer: 'https://tool.example/en/?q=1' })), true);
  assert.equal(sameOrigin(req({ Referer: 'https://tool.example.evil.example/' })), false);
  assert.equal(sameOrigin(req({ Referer: 'not a url' })), false);
  assert.equal(sameOrigin(req({})), false);
  // A preview or the dev server calls its own API.
  assert.equal(sameOrigin(req({ Origin: 'http://localhost:5173' }, 'http://localhost:5173/api/x')), true);
});

test('json: no-store by default, the caller\'s headers win; getOrHead answers HEAD and refuses the rest', async () => {
  const res = json({ ok: true }, 201);
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(json([]).status, 200);
  const own = json({}, 200, { 'Cache-Control': 'public, max-age=60', 'X-Robots-Tag': 'noindex' });
  assert.equal(own.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(own.headers.get('x-robots-tag'), 'noindex');
  assert.equal(own.headers.get('content-type'), 'application/json; charset=utf-8');

  let calls = 0;
  const route = getOrHead(async ({ request, tag }) => {
    calls += 1;
    return new Response(`${tag} ${new URL(request.url).pathname}`, { status: 200, headers: { 'x-a': '1' } });
  });
  const ctx = (method) => ({ request: new Request('https://tool.example/feed', { method }), tag: 'got' });
  assert.equal(await (await route(ctx('GET'))).text(), 'got /feed');
  const head = await route(ctx('HEAD'));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('x-a'), '1');
  assert.equal(await head.text(), '');
  const post = await route(ctx('POST'));
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
  assert.equal(calls, 2);
});

test('fetchWithTimeout: the text, or a reason — never a throw, never the upstream\'s words', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response('{"a":1}', { status: 200, headers: { 'x-up': 'yes' } }); };
  const ok = await fetchWithTimeout('https://up.example/x', { headers: { 'User-Agent': 'tool/1' }, signal: 'replaced' });
  assert.deepEqual({ ok: ok.ok, status: ok.status, text: ok.text }, { ok: true, status: 200, text: '{"a":1}' });
  assert.equal(ok.headers.get('x-up'), 'yes');
  assert.equal(seen.init.headers['User-Agent'], 'tool/1');
  assert.ok(seen.init.signal instanceof AbortSignal);

  for (const status of [404, 429, 500]) {
    globalThis.fetch = async () => new Response('secret upstream text', { status });
    assert.deepEqual(await fetchWithTimeout('https://up.example/x'), { ok: false, reason: 'status', status });
  }
  globalThis.fetch = async () => { throw new TypeError('getaddrinfo ENOTFOUND up.example'); };
  assert.deepEqual(await fetchWithTimeout('https://up.example/x'), { ok: false, reason: 'network', status: null });

  // An upstream that never answers.
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  assert.deepEqual(await fetchWithTimeout('https://up.example/x', {}, 20), { ok: false, reason: 'timeout', status: null });
  // An upstream that sends its headers and then stalls: the body has the same deadline.
  globalThis.fetch = async () => new Response(new ReadableStream({ start() {} }), { status: 200 });
  const started = Date.now();
  assert.deepEqual(await fetchWithTimeout('https://up.example/x', {}, 30), { ok: false, reason: 'timeout', status: null });
  assert.ok(Date.now() - started < 2000);
});

test('rateLimit: a counter per key that stops at max; no KV — every call passes; clientIp is the edge\'s word', async () => {
  const store = new Map();
  const puts = [];
  const kv = {
    get: async (key) => store.get(key) ?? null,
    put: async (key, value, options) => { store.set(key, value); puts.push([key, value, options]); },
  };
  const results = [];
  for (let i = 0; i < 5; i += 1) results.push(await rateLimit(kv, 'rl:login:1.2.3.4', 3, 600));
  assert.deepEqual(results, [true, true, true, false, false]);
  assert.deepEqual(puts.at(-1), ['rl:login:1.2.3.4', '3', { expirationTtl: 600 }]);
  assert.equal(puts.length, 3); // a refused call does not extend the window
  assert.equal(await rateLimit(kv, 'rl:login:5.6.7.8', 3, 600), true); // another key, another counter
  store.set('rl:x', 'garbage');
  assert.equal(await rateLimit(kv, 'rl:x', 1, 60), true);
  assert.equal(store.get('rl:x'), '1');
  assert.equal(await rateLimit(undefined, 'k', 1, 60), true);
  assert.equal(await rateLimit(null, 'k', 0, 60), true);

  // With waitUntil the write does not hold the answer, and its failure does not throw.
  const waited = [];
  const slow = { get: async () => null, put: () => Promise.reject(new Error('KV down')) };
  assert.equal(await rateLimit(slow, 'k', 1, 60, (p) => waited.push(p)), true);
  assert.equal(waited.length, 1);
  await waited[0];

  assert.equal(clientIp(new Request('https://tool.example/', { headers: { 'CF-Connecting-IP': '203.0.113.7', 'X-Forwarded-For': '10.0.0.1' } })), '203.0.113.7');
  assert.equal(clientIp(new Request('https://tool.example/', { headers: { 'X-Forwarded-For': '10.0.0.1' } })), 'local');
});
