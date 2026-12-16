// Exercise the Pages handlers against isolated records. All requests stay local.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import './seed-json.mjs';
const { onRequestPost: save } = await import('../functions/admin/api/save.js');
const { onRequestGet: read } = await import('../functions/admin/api/content.js');
const { onRequestPost: manage } = await import('../functions/admin/api/articles.js');
const { onRequestPost: importTme } = await import('../functions/admin/api/import.js');
const { onRequestPost: archive } = await import('../functions/admin/api/tg-archive-import.js');
const { onRequest } = await import('../functions/_middleware.js');
const { INDEX_KEY, articleKey } = await import('../functions/_lib/articles.js');
const { loadDoc } = await import('../functions/_lib/content.js');
const { cached } = await import('../functions/_lib/cache.js');
const { updateIndex } = await import('../functions/_lib/edit-index.js');

const origin = 'https://editor.example.test';
const article = { slug: 'two', title: { ru: 'Two' }, body: {}, status: 'draft', rev: 5 };
const entry = { slug: 'one', status: 'published' };
const data = { page: 'article:two', doc: article, baseRev: 5 };

function fixture() {
  const records = new Map([[INDEX_KEY, [entry, { slug: 'two' }]], [articleKey('two'), article]]);
  const kv = {
    async get(key) {
      if (this.failRead === key) throw Error('simulated read failure');
      return structuredClone(records.get(key) ?? null);
    },
    async put(key, value) {
      if (this.failWrite === key) throw Error('simulated write failure');
      records.set(key, JSON.parse(value));
    },
    async list({ prefix }) {
      return { keys: [...records.keys()].filter(k => k.startsWith(prefix)) };
    },
    async delete(key) { records.delete(key); },
  };
  const env = { CONTENT: kv };
  const post = (handler, body) => handler({ env, request: new Request(origin + '/admin/api/test', {
    method: 'POST', headers: { origin }, body: JSON.stringify(body),
  }) });
  const load = (page) => read({ env, request: new Request(origin + '/admin/api/content?page=' + page) });
  return { env, records, kv, post, load };
}

test('failed index read stops save, create, delete and both imports before the first write', async () => {
  const { records, kv, post } = fixture();
  kv.failRead = INDEX_KEY;
  const before = structuredClone(records);
  for (const [handler, input] of [
    [save, data], [manage, { op: 'create', slug: 'three' }],
    [manage, { op: 'delete', slug: 'two' }], [archive, { messages: [] }],
    [importTme, { url: 'https://t.me/example/1' }],
  ]) {
    assert.equal((await post(handler, input)).status, 503);
    assert.deepEqual(records, before);
  }
});

test('missing or malformed index cannot replace existing articles, empty install can start', async () => {
  const { records, post } = fixture();
  const create = () => post(manage, { op: 'create', slug: 'first' });
  records.set(INDEX_KEY, {});
  assert.equal((await create()).status, 503);
  records.delete(INDEX_KEY);
  assert.equal((await create()).status, 503);
  records.clear();
  assert.equal((await create()).status, 200);
  assert.equal(records.get(INDEX_KEY)[0].slug, 'first');
});

test('reader fallback stays public, a failed editor read or version check blocks writes', async () => {
  const { env, kv, load, post, records } = fixture();
  kv.failRead = 's.morgunov.tech:home';
  assert.ok((await loadDoc(env, 'home')).hero);
  assert.equal((await load('home')).status, 503);
  kv.failRead = articleKey('two');
  assert.equal((await post(save, data)).status, 503);
  assert.equal(records.get(articleKey('two')).rev, 5);
});

test('first save from seed uses a distinct base, stale tabs cannot overwrite it', async () => {
  const { load, post, records } = fixture();
  const response = await load('home');
  assert.equal(response.headers.get('X-Editor-Revision'), '-1');
  const body = { page: 'home', doc: await response.json(), baseRev: -1 };
  assert.equal((await post(save, body)).status, 200);
  const stored = records.get('s.morgunov.tech:home');
  assert.equal((await post(save, body)).status, 409);
  assert.equal(records.get('s.morgunov.tech:home'), stored);
});

test('restore uses the latest loaded base even when historical doc.rev is older', async () => {
  const { load, post, records } = fixture();
  const old = { ...article, rev: 1 };
  assert.equal((await load('article:two')).headers.get('X-Editor-Revision'), '5');
  assert.equal((await post(save, { page: data.page, doc: old })).status, 428);
  assert.equal((await post(save, { ...data, doc: old })).status, 200);
  assert.equal(records.get(articleKey('two')).rev, 6);
  assert.equal((await post(save, data)).status, 409);
  records.delete(articleKey('two'));
  assert.equal((await post(save, data)).status, 409);
});

test('partial article save reports the stored revision and a retry repairs the list', async () => {
  const { kv, post, records } = fixture();
  kv.failWrite = INDEX_KEY;
  const partial = await post(save, data);
  assert.equal(partial.status, 503);
  const { savedRev } = await partial.json();
  assert.equal(savedRev, 6);
  kv.failWrite = null;
  assert.equal((await post(save, { ...data, baseRev: savedRev })).status, 200);
  assert.deepEqual(records.get(INDEX_KEY).map(r => r.slug), ['one', 'two']);
  assert.deepEqual(records.get(INDEX_KEY)[1].title, article.title);
});

test('failure on the second index read leaves the original list intact', async () => {
  const { env, kv, records } = fixture();
  const before = records.get(INDEX_KEY);
  kv.failRead = INDEX_KEY;
  assert.equal(await updateIndex(env, before, [{ slug: 'late' }]), false);
  assert.equal(records.get(INDEX_KEY), before);
});

test('another article added during an import survives its final update', async () => {
  const { env, records } = fixture();
  const before = records.get(INDEX_KEY);
  records.set(INDEX_KEY, [{ slug: 'parallel' }, ...before]);
  assert.equal(await updateIndex(env, before, [{ slug: 'late' }]), true);
  assert.deepEqual(records.get(INDEX_KEY).map(r => r.slug), ['late', 'parallel', 'one', 'two']);
});

for (const stalled of ['stats:subscribers', 's.morgunov.tech:home']) {
  test('a stalled read hides automatic seed numbers and bypasses cache: ' + stalled, async t => {
    globalThis.HTMLRewriter = class {
      on(selector, handler) {
        if (selector === '[data-cms-list]') this.list = handler;
        return this;
      }
      transform(response) {
        let html = '';
        this.list.element({ getAttribute: () => 'stats', setInnerContent(value) { html = value; } });
        if (stalled !== 'stats:subscribers') {
          for (const slot of ['notesFeed', 'collabExamples']) {
            let preserved = true;
            this.list.element({ getAttribute: () => slot, setInnerContent() { preserved = false; } });
            assert.ok(preserved, slot);
          }
        }
        return new Response(html, response);
      }
    };
    t.after(() => { delete globalThis.HTMLRewriter; });
    const { env, kv } = fixture();
    const get = kv.get.bind(kv);
    kv.get = (key) => key === stalled ? new Promise(() => {}) : get(key);
    const response = await onRequest({ env, request: new Request(origin + '/'),
      next: async () => new Response('static', { headers: { 'content-type': 'text/html' } }) });
    const html = await response.text();
    assert.match(html, /временно.недоступны/u);
    assert.doesNotMatch(html, /v4-stat-channel/);
    assert.match(html, /v4-stat-value/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
}

// Use the actual editor logic without booting the browser UI.
function editor(subscribers) {
  const script = readFileSync(new URL('../admin-app.js', import.meta.url), 'utf8');
  const start = script.indexOf('  if (document.readyState');
  assert.ok(start > 0);
  let ack, sent;
  const buttons = {};
  const context = {
    document: { querySelector(q) { return buttons[q] ??= {}; } },
    setTimeout, clearTimeout, confirm: () => true,
    fetch: async (url, opts) => {
      if (url === '/admin/api/subscribers') return Response.json({ subscribers });
      sent = JSON.parse(opts.body);
      return new Promise(resolve => {
        ack = (body = { ok: true, rev: 2, updatedAt: 'test' }) => resolve(Response.json(body, { status: body.ok ? 200 : 503 }));
      });
    },
  };
  runInNewContext(script.slice(0, start) + `
    renderSettings = renderPreview = () => {};
    doc = { rev: 1, heading: 'first' };
    baseRev = 1;
    dirty = true;
    globalThis.trace = {
      save, revertToSaved, undo, loadSyncNote,
      edit() { setLeaf('heading', 'second'); markDirty(); },
      navigate() { loadId++; doc = { rev: 8 }; baseRev = 8; },
      read() { clearTimeout(histTimer); return { doc, dirty, savedSnapshot, baseRev }; }
    };
  })();`, context);
  return { buttons, trace: context.trace, ack: (body) => ack(body), sent: () => sent };
}

test('edits while saving remain dirty, only the posted version becomes the saved snapshot', async () => {
  const { trace, ack, sent } = editor();
  const saving = trace.save();
  await new Promise(resolve => setImmediate(resolve));
  trace.edit();
  ack();
  await saving;
  assert.equal(sent().doc.heading, 'first');
  assert.equal(trace.read().savedSnapshot.heading, 'first');
  assert.equal(trace.read().doc.heading, 'second');
  assert.equal(trace.read().dirty, true);
  assert.equal(trace.read().baseRev, 2);
});

test('late save response cannot change the revision of another page', async () => {
  const { trace, ack } = editor();
  const saving = trace.save();
  await new Promise(resolve => setImmediate(resolve));
  trace.navigate();
  ack();
  await saving;
  assert.equal(trace.read().doc.rev, 8);
  assert.equal(trace.read().baseRev, 8);
});

test('a partial write keeps the saved text and index retry through revert and undo', async () => {
  const { trace, ack, sent } = editor();
  const saving = trace.save();
  await new Promise(resolve => setImmediate(resolve));
  trace.edit();
  ack({ savedRev: 2, updatedAt: 'test', error: 'retry' });
  await saving;
  assert.equal(trace.read().doc.heading, 'second');
  trace.revertToSaved();
  assert.equal(trace.read().doc.heading, 'first');
  assert.equal(trace.read().doc.rev, 2);
  assert.equal(trace.read().dirty, true);
  trace.edit();
  trace.undo();
  assert.equal(trace.read().dirty, true);
  const retry = trace.save();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent().baseRev, 2);
  ack({ ok: true, rev: 3, updatedAt: 'retry' });
  await retry;
  assert.equal(trace.read().dirty, false);
  assert.equal(trace.read().baseRev, 3);
});

test('a malformed article locale is rejected before the document is written', async () => {
  const { post, records } = fixture();
  const before = structuredClone(records);
  const bad = { ...article, body: { ru: { text: 'invalid shape' } } };
  assert.equal((await post(save, { ...data, doc: bad })).status, 400);
  assert.deepEqual(records, before);
});

test('a version timeout bypasses edge lookup and storage', async (t) => {
  const previous = globalThis.caches;
  t.after(() => {
    if (previous === undefined) delete globalThis.caches;
    else globalThis.caches = previous;
  });
  const calls = [];
  globalThis.caches = { default: {
    async match() { calls.push('match'); return new Response('stale'); },
    async put() { calls.push('put'); },
  } };
  const env = { CONTENT: { get: () => new Promise(() => {}) } };
  const response = await cached({ request: new Request(origin), env }, async () => new Response('fresh'));
  assert.equal(await response.text(), 'fresh');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(calls, []);
});

test('the editor separates delivery time from a known or unknown measurement date', async () => {
  const legacy = { telegram: 10, updatedAt: '2026-10-03T07:18:04.831171Z' };
  for (const samples of [undefined, { telegram: { collectedAt: '2026-10-01T00:00:00Z' } }]) {
    const { trace, buttons } = editor({ ...legacy, samples });
    await trace.loadSyncNote();
    const note = buttons['#sync-note'].textContent;
    assert.match(note, /доставка 2026-10-03 07:18 UTC/);
    assert.ok(note.includes(samples ? 'TG 10 (2026-10-01)' : 'TG 10 (дата неизвестна)'));
  }
});
