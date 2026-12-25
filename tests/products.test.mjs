// v4.13.0 — the product cards follow GitHub by themselves (functions/_lib/products.js):
// the README lead and the version from the repo's raw files, a KV record refreshed at
// most once an hour after the response, the live entries laid over the doc on the
// public render only. scripts/sync-products.mjs applies the same rule to the seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

import {
  plain, readmeLead, parseVersion, versionFrom, productFromFiles, fetchProductFiles,
  reposOf, withLiveProducts, loadLiveProducts, isFresh, refreshProducts, scheduleRefresh, mayRefresh,
  LIVE_KEY, LOCK_KEY, MAX_AGE, LOCK_TTL, PRODUCT_FILES,
} from '../functions/_lib/products.js';
import { renderers } from '../functions/_lib/render.js';
import { renderPageJsonLd } from '../functions/_lib/jsonld.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));
const seed = JSON.parse(read('content.seed.json'));

// --- the README lead ---

test('plain() drops emoji and markdown — the site has neither', () => {
  assert.equal(plain('🛠️ Your **personal** DevOps in `Telegram`'), 'Your personal DevOps in Telegram');
  assert.equal(plain('see [the docs](https://x.y/z) 🇺🇿'), 'see the docs');
  assert.equal(plain('__bold__ and  two   spaces'), 'bold and two spaces');
  assert.equal(plain(null), '');
});

test('readmeLead(): the H1 after «—» leads, then the first paragraph, in either language', () => {
  const ru = '# TofsDevOps — сам себе DevOps в Telegram\n\n> Мониторит сайты, **чинит** что может,\n> и молчит.\n\n## Установка\n\nтекст';
  assert.equal(readmeLead(ru), 'Сам себе DevOps в Telegram. Мониторит сайты, чинит что может, и молчит.');
  const en = '# TofsDevOps — website monitoring for people who have never heard of DNS\n\n> If your site goes down, the bot 🤖 tells you **first**. See [setup](docs/SETUP.md)\n\nmore';
  assert.equal(readmeLead(en), 'Website monitoring for people who have never heard of DNS. If your site goes down, the bot tells you first. See setup.');
  // No «—» in the H1: the paragraph alone; a sentence ends with its stop once.
  assert.equal(readmeLead('# Found You\n\nПоказывает, что выдаёт фото'), 'Показывает, что выдаёт фото.');
  assert.equal(readmeLead('# Found You\n\nA photo check. Really!'), 'A photo check. Really!');
  // Text before the H1 is not the lead.
  assert.equal(readmeLead('<!-- badges -->\n\n# X\n\nThe lead.\n'), 'The lead.');
  // Badges/images only, no H1, or no README at all → nothing to show.
  assert.equal(readmeLead('# X\n\n## Next'), null);
  assert.equal(readmeLead('no heading here'), null);
  assert.equal(readmeLead(null), null);
});

// --- the version ---

test('versionFrom(): the CHANGELOG heading in its usual shapes, pyproject, package.json; the highest wins', () => {
  const cl = (s) => versionFrom({ 'CHANGELOG.md': s });
  assert.equal(cl('# Changelog\n\nIntro 2.0 words.\n\n## 3.14.0 — 2026-12-01\n\n## 3.13.1 — 2026-12-01').version, 'v3.14');
  assert.equal(cl('# Changelog\n\n## [Unreleased]\n\n## [1.25.4] - 2026-12-01\n').version, 'v1.25');
  assert.equal(cl('## v2.1 (2026-01-01)\n').full, '2.1.0');
  assert.equal(cl('### 0.9.3\n').version, 'v0.9');
  assert.equal(cl('# Changelog\n\n## 2026-12-01\n\nno numbered heading'), null);
  assert.equal(versionFrom({ 'pyproject.toml': '[project]\nname = "bot"\nversion = "1.25.4"\n' }).version, 'v1.25');
  assert.equal(versionFrom({ 'package.json': '{"name":"x","version":"1.7.3"}' }).version, 'v1.7');
  assert.equal(versionFrom({ 'package.json': 'not json' }), null);
  assert.equal(versionFrom({}), null);
  assert.equal(versionFrom(null), null);
  // Highest wins — a lagging package.json does not pull the card back; the sources that agree are named.
  const v = versionFrom({ 'package.json': '{"version":"0.0.0"}', 'pyproject.toml': 'version = "3.14.0"', 'CHANGELOG.md': '## 3.14.0 — x' });
  assert.deepEqual(v, { version: 'v3.14', full: '3.14.0', sources: ['pyproject.toml', 'CHANGELOG.md'] });
  assert.equal(versionFrom({ 'CHANGELOG.md': '## 3.9.0' }, [{ src: 'tag', raw: 'v3.10.0' }]).version, 'v3.10', '3.10 > 3.9, not a string compare');
  assert.deepEqual(parseVersion('v12.3'), [12, 3, 0]);
});

test('productFromFiles(): a description only when both READMEs give a lead', () => {
  const files = { 'README.md': '# A — the thing\n\nIt works.', 'README.ru.md': '# A — штука\n\nРаботает.', 'CHANGELOG.md': '## 1.2.3' };
  assert.deepEqual(productFromFiles(files), { version: 'v1.2', desc: { ru: 'Штука. Работает.', en: 'The thing. It works.' } });
  assert.deepEqual(productFromFiles({ ...files, 'README.ru.md': null }), { version: 'v1.2' }, 'no README.ru → no description');
  assert.deepEqual(productFromFiles({ ...files, 'README.md': '# A\n\n## Install' }), { version: 'v1.2' }, 'no EN lead → no description');
  assert.deepEqual(productFromFiles({}), {});
});

// --- the overlay ---

const LIVE = {
  fetchedAt: '2026-12-01T10:00:00.000Z',
  items: {
    'morgunovtech/Tofs_DevOps_bot': { version: 'v3.15', desc: { ru: 'Новый текст.', en: 'New text.' } },
    'morgunovtech/social-tracker-bot': { version: 'v1.26', desc: { en: 'English only.' } },
    'morgunovtech/FoundYou': { version: '1.8.0', desc: { ru: '', en: 'Empty RU.' } },
    'morgunovtech/Fingerprint': { version: 'v3.<b>4</b>' },
    'someone/else': { version: 'v9.9', desc: { ru: 'Чужой.', en: 'Not ours.' } },
  },
};

test('withLiveProducts(): version and both languages from the record; everything else from the doc', () => {
  const home = clone(seed.home);
  const before = JSON.stringify(home);
  const out = withLiveProducts(home, LIVE);
  assert.equal(JSON.stringify(home), before, 'the loaded doc is not changed (the seed object is shared)');
  // By repo, not by place: the homepage's order changes.
  const pick = (doc) => ['Tofs_DevOps_bot', 'social-tracker-bot', 'FoundYou', 'Fingerprint'].map((r) => {
    const card = doc.sections.products.items.find((it) => it.repo === `morgunovtech/${r}`);
    assert.ok(card, r);
    return card;
  });
  const [tofs, st, fy, fp] = pick(out);
  const [tofs0, st0, fy0, fp0] = pick(home);
  assert.equal(tofs.version, 'v3.15');
  assert.deepEqual(tofs.desc, { ru: 'Новый текст.', en: 'New text.' });
  for (const k of ['name', 'tag', 'cta', 'repo', 'schema']) assert.deepEqual(tofs[k], tofs0[k], k);
  // One language only: the description stays the doc's; the version still follows.
  assert.equal(st.version, 'v1.26');
  assert.deepEqual(st.desc, st0.desc);
  // An empty side is no side; a version that is not vX.Y is not shown.
  assert.deepEqual(fy.desc, fy0.desc);
  assert.equal(fy.version, fy0.version);
  assert.equal(fp, fp0, 'nothing usable → the very same item');
  // The other sections and the doc's order are untouched.
  assert.equal(out.sections.career, home.sections.career);
  assert.deepEqual(out.sections.products.items.map((it) => it.name), home.sections.products.items.map((it) => it.name));
});

test('withLiveProducts(): a card list in `tools` too; items without a repo and other pages untouched', () => {
  // /privacy names its cards by repo and shows the home doc's (v4.13.0), so the
  // seed's privacy doc has nothing to overlay; a `tools` list of cards still works.
  assert.equal(withLiveProducts(clone(seed.privacy), LIVE).sections.tools.repos.length, seed.privacy.sections.tools.repos.length);
  const tools = withLiveProducts({ sections: { tools: { items: clone(seed.home.sections.products.items) } } }, LIVE);
  assert.equal(tools.sections.tools.items[0].version, 'v3.15');
  assert.equal(tools.sections.tools.items[0].desc.en, 'New text.');
  const doc = { sections: { products: { items: [{ name: 'X', version: 'v1.0', desc: { ru: 'а', en: 'a' } }] } } };
  assert.equal(withLiveProducts(doc, LIVE), doc, 'no repo → nothing to follow');
  const uses = clone(seed.uses);
  assert.equal(withLiveProducts(uses, LIVE), uses);
  for (const live of [null, undefined, {}, { items: null }, { items: 'x' }]) assert.equal(withLiveProducts(seed.home, live), seed.home);
  assert.equal(withLiveProducts(null, LIVE), null);
  // A record can't reach a prototype: «__proto__» is not a repo of the doc.
  const odd = { sections: { products: { items: [{ name: 'Y', repo: '__proto__', version: 'v1.0', desc: { ru: 'б', en: 'b' } }] } } };
  assert.equal(withLiveProducts(odd, { items: {} }), odd);
});

test('the live entry reaches the card, its CHANGELOG label and the JSON-LD; the text is escaped', () => {
  const live = { items: { 'morgunovtech/Tofs_DevOps_bot': { version: 'v3.15', desc: { ru: 'Текст <script>x</script>.', en: 'Text <b>x</b>.' } } } };
  const home = withLiveProducts(clone(seed.home), live);
  for (const lang of ['ru', 'en']) {
    const html = renderers.products(home, lang, false);
    assert.match(html, />v3\.15<\/a>/, lang);
    assert.match(html, lang === 'en' ? /What’s new in TofsDevOps v3\.15/ : /Что нового в TofsDevOps v3\.15/, lang);
    assert.doesNotMatch(html, /<script>|<b>x/, 'README text is text');
    const ld = JSON.parse(renderPageJsonLd({ ...home, _build: 'abc1234' }, lang, 'home'));
    const list = ld['@graph'].find((n) => n['@type'] === 'ItemList');
    assert.equal(list.itemListElement[0].item.softwareVersion, '3.15', lang);
    assert.match(list.itemListElement[0].item.description, /^Text|^Текст/, lang);
  }
  // /privacy shows the homepage's cards (v4.13.0): _middleware.js attaches the
  // live-overlaid home doc as `_home`.
  const privacy = { ...clone(seed.privacy), _home: home };
  assert.match(renderers.privacyTools(privacy, 'en'), />v3\.15<\/a>/);
});

test('reposOf(): every repo a card of home or /privacy names, once', () => {
  assert.deepEqual(reposOf(seed.home, seed.privacy), [
    'morgunovtech/Tofs_DevOps_bot', 'morgunovtech/social-tracker-bot', 'morgunovtech/tg-inbox', 'morgunovtech/inreach-telegram',
    'morgunovtech/FoundYou', 'morgunovtech/Fingerprint', 'morgunovtech/review-kit',
  ]);
  assert.deepEqual(reposOf(null, {}, { sections: { tools: { items: [{ repo: 'a/b' }, { repo: '../x' }, { repo: 'o/..' }, { repo: 'no-slash' }, {}] } } }), ['a/b']);
});

test('only the public render lays the live cards over the doc — /admin shows and stores the doc as it is', () => {
  const mw = read('functions/_middleware.js');
  assert.match(mw, /import \{[^}]*withLiveProducts[^}]*\} from '\.\/_lib\/products\.js'/);
  assert.match(mw, /hasCards = isHome \|\| route\.page === 'privacy'/);
  assert.match(mw, /const doc = live \? withLiveProducts\(loaded, live\.record\) : loaded;/);
  assert.match(mw, /const homeDoc = live && homeLoaded \? withLiveProducts\(homeLoaded, live\.record\) : homeLoaded;/);
  assert.match(mw, /scheduleRefresh\(context, live,/);
  // loadDoc (used by /admin's content API, the sitemap, llms.txt) stays the doc.
  assert.doesNotMatch(read('functions/_lib/content.js'), /products\.js|withLiveProducts/);
  const walk = (dir) => readdirSync(new URL('../' + dir, import.meta.url)).flatMap((f) =>
    statSync(new URL(`../${dir}/${f}`, import.meta.url)).isDirectory() ? walk(`${dir}/${f}`) : [`${dir}/${f}`]);
  for (const f of walk('functions/admin')) assert.doesNotMatch(read(f), /products\.js|withLiveProducts|stats:products/, f);
  assert.doesNotMatch(read('admin-app.js'), /stats:products/);
});

test('no twins: sync-products.mjs takes the rule from functions/_lib/products.js', () => {
  const script = read('scripts/sync-products.mjs');
  assert.match(script, /from '\.\.\/functions\/_lib\/products\.js'/);
  assert.doesNotMatch(script, /const (EMOJI|SEMVER|plain|sentence)\b|function (ruFromReadme|readmeLead|versionFrom)\b/);
  assert.doesNotMatch(script, /kv-push\.mjs (home|privacy)`|\bgh api\b|execFileSync/, 'the live cards need no kv-push; the files come without gh');
});

// --- the refresh ---

const fakeKv = () => {
  const m = new Map();
  const writes = [];
  return {
    m, writes,
    get: async (k, type) => (m.has(k) ? (type === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null),
    put: async (k, v, opts) => { writes.push({ k, v: String(v), opts }); m.set(k, String(v)); },
  };
};

// raw.githubusercontent.com as a map of «repo/file» → text (a missing key is a 404).
function fakeGitHub(files, { fail = [] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, range: init.headers && init.headers.range });
    const m = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/main\/(.+)$/.exec(url);
    if (!m) throw new Error('unexpected ' + url);
    if (fail.includes(m[1])) throw new Error('network');
    const body = files[`${m[1]}/${m[2]}`];
    if (body == null) return new Response('404: Not Found', { status: 404 });
    if (init.headers && init.headers.range) {
      const end = +/bytes=0-(\d+)/.exec(init.headers.range)[1];
      return new Response(Buffer.from(body).subarray(0, end + 1), { status: 206 });
    }
    return new Response(body, { status: 200 });
  };
  return { fetchImpl, calls };
}

const repoFiles = (repo, { en, ru, cl }) => ({
  [`${repo}/README.md`]: `# Name — ${en}\n\nThe paragraph.\n`,
  [`${repo}/README.ru.md`]: `# Name — ${ru}\n\nАбзац.\n`,
  [`${repo}/CHANGELOG.md`]: `# Changelog\n\n## ${cl} — 2026-12-01\n`,
});

const NOW = Date.parse('2026-12-01T12:00:00Z');
const ctxFor = (kv, host = 's.morgunov.tech') => {
  const waited = [];
  return { waited, ctx: { env: { CONTENT: kv }, request: new Request(`https://${host}/`), waitUntil: (p) => waited.push(p) } };
};

test('fetchProductFiles(): the raw files of main, CHANGELOG.md by its head, a cut line dropped', async () => {
  const long = '# Changelog\n\n## 2.0.0 — x\n\n' + 'line of history\n'.repeat(3000);
  const gh = fakeGitHub({ 'a/b/README.md': '# B\n\nLead.', 'a/b/CHANGELOG.md': long });
  const files = await fetchProductFiles('a/b', gh.fetchImpl);
  assert.deepEqual(Object.keys(files), PRODUCT_FILES);
  assert.equal(files['README.md'], '# B\n\nLead.');
  assert.equal(files['README.ru.md'], null, 'a 404 is no file');
  assert.ok(files['CHANGELOG.md'].length <= 16384 && files['CHANGELOG.md'].endsWith('\n'), 'the head, whole lines only');
  assert.equal(gh.calls.find((c) => c.url.endsWith('/CHANGELOG.md')).range, 'bytes=0-16383');
  assert.equal(gh.calls.find((c) => c.url.endsWith('/README.md')).range, undefined, 'a README is read whole');
  // A repo name that is not owner/name never reaches a URL.
  const none = fakeGitHub({});
  assert.deepEqual(Object.values(await fetchProductFiles('../../etc', none.fetchImpl)), PRODUCT_FILES.map(() => null));
  assert.equal(none.calls.length, 0);
});

test('a missing record schedules a refresh after the response: lock, fetch, one record', async () => {
  const kv = fakeKv();
  const gh = fakeGitHub({ ...repoFiles('o/one', { en: 'first', ru: 'первый', cl: '1.2.3' }), ...repoFiles('o/two', { en: 'second', ru: 'второй', cl: '2.0.0' }) });
  const { ctx, waited } = ctxFor(kv);
  const live = await loadLiveProducts(ctx.env);
  assert.deepEqual(live, { record: null, ok: true });
  let asked = 0;
  const job = scheduleRefresh(ctx, live, async () => { asked++; return ['o/one', 'o/two']; }, { fetchImpl: gh.fetchImpl, now: NOW });
  assert.equal(waited.length, 1, 'handed to waitUntil, not awaited by the render');
  assert.equal(waited[0], job);
  const record = await job;
  assert.equal(asked, 1);
  assert.deepEqual(record, {
    fetchedAt: '2026-12-01T12:00:00.000Z',
    items: {
      'o/one': { version: 'v1.2', desc: { ru: 'Первый. Абзац.', en: 'First. The paragraph.' } },
      'o/two': { version: 'v2.0', desc: { ru: 'Второй. Абзац.', en: 'Second. The paragraph.' } },
    },
  });
  assert.deepEqual(kv.writes.map((w) => [w.k, w.opts && w.opts.expirationTtl]), [[LOCK_KEY, LOCK_TTL], [LIVE_KEY, undefined]]);
  assert.deepEqual(JSON.parse(kv.m.get(LIVE_KEY)), record);
  assert.equal(gh.calls.length, 2 * PRODUCT_FILES.length);
});

test('a fresh record schedules nothing; an hour-old one does', async () => {
  const kv = fakeKv();
  const fresh = { fetchedAt: new Date(NOW - (MAX_AGE - 60) * 1000).toISOString(), items: {} };
  const stale = { fetchedAt: new Date(NOW - (MAX_AGE + 1) * 1000).toISOString(), items: {} };
  assert.equal(isFresh(fresh, NOW), true);
  assert.equal(isFresh(stale, NOW), false);
  assert.equal(isFresh({ fetchedAt: 'yesterday' }, NOW), false);
  assert.equal(isFresh(null, NOW), false);
  const gh = fakeGitHub({});
  const { ctx, waited } = ctxFor(kv);
  assert.equal(scheduleRefresh(ctx, { record: fresh, ok: true }, () => assert.fail('no repos asked'), { fetchImpl: gh.fetchImpl, now: NOW }), null);
  assert.equal(waited.length, 0);
  assert.ok(scheduleRefresh(ctx, { record: stale, ok: true }, async () => [], { fetchImpl: gh.fetchImpl, now: NOW }));
  assert.equal(waited.length, 1);
  await waited[0];
});

test('the lock holds: a refresh already running means no second fetch', async () => {
  const kv = fakeKv();
  await kv.put(LOCK_KEY, '1', { expirationTtl: LOCK_TTL });
  kv.writes.length = 0;
  const gh = fakeGitHub(repoFiles('o/one', { en: 'a', ru: 'б', cl: '1.0.0' }));
  const { ctx } = ctxFor(kv);
  const job = scheduleRefresh(ctx, { record: null, ok: true }, async () => ['o/one'], { fetchImpl: gh.fetchImpl, now: NOW });
  assert.equal(await job, null);
  assert.equal(gh.calls.length, 0);
  assert.equal(kv.writes.length, 0);
});

test('a repo that fails keeps its entry; a missing field keeps the old one; the rest follows GitHub', async () => {
  const kv = fakeKv();
  const prev = {
    fetchedAt: '2026-12-01T09:00:00.000Z',
    items: {
      'o/down': { version: 'v1.0', desc: { ru: 'Старый.', en: 'Old.' } },
      'o/half': { version: 'v2.0', desc: { ru: 'Было.', en: 'Was.' } },
      'o/gone': { version: 'v0.1' },
    },
  };
  await kv.put(LIVE_KEY, JSON.stringify(prev));
  const files = { ...repoFiles('o/half', { en: 'new', ru: 'новый', cl: '2.1.0' }), ...repoFiles('o/up', { en: 'up', ru: 'вверх', cl: '0.3.0' }) };
  delete files['o/half/README.ru.md']; // the RU lead went missing: the description stays as it was
  const gh = fakeGitHub(files, { fail: ['o/down'] });
  const { ctx } = ctxFor(kv);
  const record = await scheduleRefresh(ctx, await loadLiveProducts(ctx.env), async () => ['o/down', 'o/half', 'o/up'], { fetchImpl: gh.fetchImpl, now: NOW });
  assert.deepEqual(record.items, {
    'o/down': prev.items['o/down'],
    'o/half': { version: 'v2.1', desc: prev.items['o/half'].desc },
    'o/up': { version: 'v0.3', desc: { ru: 'Вверх. Абзац.', en: 'Up. The paragraph.' } },
  }, 'a repo no card names any more (o/gone) leaves the record');
  assert.equal(record.fetchedAt, '2026-12-01T12:00:00.000Z');
  // GitHub down altogether: the record keeps everything and only its time moves — the next try is in an hour.
  const all = await refreshProducts(ctx.env, ['o/down'], { fetchImpl: fakeGitHub({}, { fail: ['o/down'] }).fetchImpl, now: NOW + 1000, prev: record });
  assert.deepEqual(all.items, { 'o/down': prev.items['o/down'] });
  assert.equal(all.fetchedAt, new Date(NOW + 1000).toISOString());
});

test('only production and local dev write the record; previews share the KV and read it only', async () => {
  assert.equal(mayRefresh('https://s.morgunov.tech/'), true);
  assert.equal(mayRefresh('http://localhost:8788/en/'), true);
  assert.equal(mayRefresh('http://127.0.0.1:8788/privacy'), true);
  assert.equal(mayRefresh('http://site.localhost:8788/'), true);
  assert.equal(mayRefresh('https://feat-live-product-cards.about-me-page-cr2.pages.dev/'), false);
  assert.equal(mayRefresh('https://about-me-page-cr2.pages.dev/'), false);
  assert.equal(mayRefresh('not a url'), false);
  const kv = fakeKv();
  const { ctx, waited } = ctxFor(kv, '1a2b3c4d.about-me-page-cr2.pages.dev');
  assert.equal(scheduleRefresh(ctx, { record: null, ok: true }, async () => ['o/one'], { fetchImpl: () => assert.fail('no fetch'), now: NOW }), null);
  assert.equal(waited.length, 0);
});

test('no KV, a KV that fails or no waitUntil: the page renders from the doc and nothing is refreshed', async () => {
  assert.deepEqual(await loadLiveProducts({}), { record: null, ok: false });
  assert.deepEqual(await loadLiveProducts(null), { record: null, ok: false });
  const broken = { get: async () => { throw new Error('KV down'); }, put: async () => assert.fail('no write') };
  const live = await loadLiveProducts({ CONTENT: broken });
  assert.deepEqual(live, { record: null, ok: false });
  const { ctx, waited } = ctxFor(broken);
  assert.equal(scheduleRefresh(ctx, live, async () => assert.fail('no repos'), { now: NOW }), null);
  assert.equal(waited.length, 0);
  const kv = fakeKv();
  const noWait = { env: { CONTENT: kv }, request: new Request('https://s.morgunov.tech/') };
  assert.equal(scheduleRefresh(noWait, { record: null, ok: true }, async () => [], { now: NOW }), null);
  // A refresh that throws (a write refused) never reaches the page.
  const refuses = { ...fakeKv(), put: async () => { throw new Error('write limit'); } };
  const r = ctxFor(refuses);
  assert.equal(await scheduleRefresh(r.ctx, { record: null, ok: true }, async () => [], { fetchImpl: fakeGitHub({}).fetchImpl, now: NOW }), null);
  assert.equal(withLiveProducts(seed.home, live.record), seed.home);
});
