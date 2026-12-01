// v1.6.0 — /privacy: the owner's privacy tools and «Джентльменский набор».
// The page recommends software to strangers, so its promises are checks:
// every app of the kit is open source AND has a published independent audit,
// each proof is a link to a primary source, the button of a row leads to the
// official site and names its address, and nothing on the page is a referral
// link. (The kit was cards with a spec table and a button; it is rows now — an
// app a row, with one small button since v4.11.0.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderers, plainLabel, kitHost } from '../functions/_lib/render.js';
import { renderInline, escapeAttr } from '../functions/_lib/markdown.js';
import { fillFromSeed, SEED_FILL } from '../functions/_lib/migrations.js';
import { renderPageJsonLd } from '../functions/_lib/jsonld.js';
import { PAGE_PATHS } from '../functions/_lib/cache.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const seed = JSON.parse(read('content.seed.json'));
const doc = seed.privacy;
const kitItems = () => doc.sections.kit.groups.flatMap((g) => g.items);
const LANGS = ['ru', 'en'];
// Query parameters that pay someone for a click.
const REFERRAL = /[?&](ref|referral|aff|affiliate|utm_[a-z]+|coupon|promo|via|partner)=/i;

test('/privacy is a managed page like /collaborate: route, KV doc, cache, sitemap, admin, checks', () => {
  // content.js imports the seed without an import attribute (the Functions bundler's form), so read it.
  assert.match(read('functions/_lib/content.js'), /PAGES = new Set\(\[[^\]]*'privacy'/);
  assert.deepEqual(PAGE_PATHS.privacy, ['/privacy', '/en/privacy', '/sitemap.xml']);
  const mw = read('functions/_middleware.js');
  assert.match(mw, /'\/privacy': \{ page: 'privacy', lang: 'ru' \}/);
  assert.match(mw, /'\/en\/privacy': \{ page: 'privacy', lang: 'en' \}/);
  assert.match(read('functions/_lib/render-notes.js'), /loc: '\/en\/privacy'/);
  assert.match(read('functions/admin/api/preview.js'), /privacy: \{ ru: '\/privacy\.html', en: '\/en\/privacy\.html' \}/);
  assert.match(read('functions/admin/index.js'), /<option value="privacy">privacy<\/option>/);
  for (const s of ['scripts/check-sync.py', 'scripts/check-critical.py', 'scripts/render-static.mjs', 'scripts/version-stamp.py']) {
    assert.match(read(s), /en\/privacy\.html/, s);
  }
  assert.match(read('scripts/kv-push.mjs'), /'privacy'/);
});

test('the on-page line points at real sections; the language menu at the twin page', () => {
  for (const [f, lang] of [['privacy.html', 'ru'], ['en/privacy.html', 'en']]) {
    const page = read(f);
    const nav = /<nav class="v4-onpage"[^>]*>([\s\S]*?)<\/nav>/.exec(page)[1];
    for (const [, id] of nav.matchAll(/href="#([a-z]+)"/g)) assert.match(page, new RegExp(`<section id="${id}" class="v4-section">`), `${f} #${id}`);
    assert.match(page, /<a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="(true|false)" href="\/privacy" hreflang="ru"/, f);
    assert.match(page, /href="\/en\/privacy" hreflang="en"/, f);
    assert.match(page, new RegExp(`<link rel="canonical" href="https://s\\.morgunov\\.tech${lang === 'en' ? '/en' : ''}/privacy" />`), f);
    assert.doesNotMatch(page.replace(/<header class="v4-bar"[\s\S]*?<\/header>/, ''), /collaborate/, `${f}: nothing left of the page it was cut from (the site menu aside)`);
  }
});

test('the page goes tools → articles → kit → contact, and the on-page line lists the sections in that order', () => {
  // The articles come before the kit: the kit is the long part of the page, and what stood
  // under it was not found.
  const ORDER = [['tools', 'privacyTools'], ['articles', 'privacyArticles'], ['kit', 'privacyKit'], ['contact', 'collabContact']];
  for (const f of ['privacy.html', 'en/privacy.html']) {
    const page = read(f);
    const sections = [...page.matchAll(/<section id="([a-z]+)" class="v4-section">[\s\S]*?data-cms-list="(\w+)"/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(sections, ORDER, `${f}: the sections, each with its own slot`);
    assert.equal((page.match(/<section id="/g) || []).length, ORDER.length, f);
    const nav = /<nav class="v4-onpage"[^>]*>([\s\S]*?)<\/nav>/.exec(page)[1];
    assert.deepEqual([...nav.matchAll(/href="#([a-z]+)"/g)].map((m) => m[1]), ORDER.map(([id]) => id), `${f}: the on-page line`);
  }
});

test('«Мои инструменты»: the homepage products, in its order, as the same cards — Good Pass left the page (v4.11.0)', () => {
  const tools = doc.sections.tools.items;
  const products = seed.home.sections.products.items;
  // The two bots watch a founder's site and accounts (the page was sent to founders after
  // a wave of attacks on startups); the two web tools show what is visible about you.
  assert.deepEqual(tools.map((it) => it.name), products.map((it) => it.name));
  assert.deepEqual(tools.map((it) => it.name), ['TofsDevOps', 'SocialTracker', 'Found You', 'Fingerprint']);
  for (const [i, it] of tools.entries()) {
    // sync-products.mjs writes both; a hand edit on one page only is a drift.
    assert.equal(it.repo, products[i].repo, it.name);
    assert.equal(it.version, products[i].version, it.name);
    assert.deepEqual(it.desc, products[i].desc, it.name);
    assert.deepEqual(it.cta, products[i].cta, it.name);
    assert.equal(it.soon, undefined, it.name);
    // The flag that asked for a pulsing dot is gone from the seed with the dot.
    assert.equal(it.live, undefined, it.name);
  }
  assert.doesNotMatch(JSON.stringify(doc), /Good Pass|good-pass/i, 'nothing of Good Pass is left');
  assert.doesNotMatch(JSON.stringify(doc.sections.tools), /парол|password/i, 'nor the password question in the lead');
  assert.doesNotMatch(read('functions/_lib/render.js') + read('styles.css'), /soonCard|v4-product--soon/, 'nor its card');
  for (const lang of LANGS) {
    assert.match(doc.sections.tools.prose[lang], lang === 'en' ? /^Two bots .* Two web tools .* All four are open source\.$/ : /^Два бота .* Два сервиса .* У всех четырёх открытый код\.$/, lang);
    const html = renderers.privacyTools(doc, lang);
    // The head of a card (v4.2.0): the name — the way in — then quietly what it is and its version.
    const heads = [...html.matchAll(/<div class="v4-product-head">\s*<h3 class="v4-product-name">(<a href="([^"]+)"[^>]*>)?([^<]+)[\s\S]*?<\/h3>\s*<span class="v4-product-meta">([\s\S]*?)<\/span>\s*<\/div>/g)]
      .map((m) => [m[3], m[2], m[4].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')]);
    const kind = { BOT: lang === 'en' ? 'Telegram bot' : 'Telegram-бот', WEB: lang === 'en' ? 'Web' : 'Веб' };
    assert.deepEqual(heads, tools.map((it) => [it.name, it.cta.href[lang], `${kind[it.tag]} · ${it.version}`]), lang);
    assert.doesNotMatch(html, /v4-btn/, `${lang}: no buttons — the name is the way in`);
    // No card says «running» with a dot.
    assert.doesNotMatch(html, /v4-live-dot|v4-product-tag-row|<span class="sr-only">(Работает|Live)<\/span>/, lang);
  }
  // The bots open their pages on this site, in the page's language.
  assert.deepEqual(tools.slice(0, 2).map((it) => it.cta.href), [
    { ru: '/tofsdevops', en: '/en/tofsdevops' },
    { ru: '/social-tracker', en: '/en/social-tracker' },
  ]);
});

test('«Джентльменский набор»: open source, a published independent audit, the official site — every app', () => {
  const items = kitItems();
  assert.ok(items.length >= 10, `${items.length} apps`);
  const https = (h) => /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(String(h));
  const unaudited = new Set(doc.sections.kit.groups.filter((g) => g.unaudited).flatMap((g) => g.items));
  for (const it of items) {
    const name = it.name;
    // Only an app in the marked group may come without an audit — and it must.
    if (unaudited.has(it)) assert.deepEqual(it.audits, [], `${name}: the unaudited group has no audits`);
    else assert.ok(it.audits && it.audits.length >= 1, `${name}: an audit`);
    for (const a of it.audits) {
      assert.ok(https(a.href), `${name}: audit link ${a.href}`);
      // «Cure53, 2025»: who audited and when, in both languages.
      for (const l of LANGS) assert.match(typeof a.label === 'string' ? a.label : a.label[l], /\b20\d\d\b/, `${name}: the audit says its year`);
    }
    assert.ok(it.source && https(it.source.href), `${name}: source code`);
    assert.ok(it.cta && https(it.cta.href), `${name}: official site`);
    // The button says what to do there — download, or install the one browser extension — and
    // leaves the site, so its label ends with «→» (the CTA convention). The address beside it is
    // the renderer's, read from the link itself: it cannot drift from where the button leads.
    const verb = name === 'uBlock Origin' ? { ru: 'Установить →', en: 'Install →' } : { ru: 'Скачать →', en: 'Download →' };
    assert.deepEqual(it.cta.label, verb, `${name}: the button's label`);
    assert.ok(kitHost(it.cta.href), `${name}: the address of its site`);
    for (const l of LANGS) {
      for (const k of ['tag', 'price', 'desc', 'platforms']) assert.ok(String(it[k] && it[k][l]).trim(), `${name}: ${k}.${l}`);
    }
    for (const alt of it.alternatives || []) assert.ok(https(alt.href), `${name}: alternative ${alt.href}`);
  }
  // One product, one row.
  assert.equal(new Set(items.map((it) => it.name)).size, items.length);
  assert.doesNotMatch(JSON.stringify(doc), REFERRAL, 'no referral links on /privacy');
});

test('the kit is rows — an app a row: its name and kind with one small button to the official site and its address, why this one, and the proof as plain off-site links', () => {
  const TERMS = {
    ru: { audit: 'Аудит', none: 'публичного нет', code: 'Код', os: 'Где работает', alt: 'Ещё' },
    en: { audit: 'Audit', none: 'none published', code: 'Code', os: 'Runs on', alt: 'Also' },
  };
  const NEW_TAB = { ru: ' (откроется в новой вкладке)', en: ' (opens in a new tab)' };
  const items = kitItems();
  for (const lang of LANGS) {
    const t = TERMS[lang];
    // Every link of a row leaves the site: a new tab, and the note that says so to a screen reader.
    const link = (href, label) => `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">${renderInline(label)}<span class="sr-only">${NEW_TAB[lang]}</span></a>`;
    const html = renderers.privacyKit(doc, lang);
    // A group of rows per task, a row per app.
    assert.equal((html.match(/<div class="v4-kit">/g) || []).length, doc.sections.kit.groups.length, lang);
    const rows = html.split('<article class="v4-kit-row">').slice(1).map((r) => r.slice(0, r.indexOf('</article>')));
    assert.equal(rows.length, items.length, lang);
    rows.forEach((row, i) => {
      const it = items[i];
      const where = `${lang}: ${it.name}`;
      // Left: the name, what the app is and what it costs, and the way in.
      assert.match(row, /^\s*<div class="v4-kit-id">\s*<h4 class="v4-kit-name">[^<]+<\/h4>\s*<p class="v4-kit-kind">[^<]*<\/p>\s*<p class="v4-kit-get">[\s\S]*?<\/p>\s*<\/div>\s*<p class="v4-kit-desc">[\s\S]*?<\/p>\s*<dl class="v4-kit-facts">[\s\S]*<\/dl>\s*$/, where);
      assert.ok(row.includes(`<h4 class="v4-kit-name">${renderInline(it.name)}</h4>`), `${where}: the name is a title, not a second way to the same page`);
      assert.ok(row.includes(`<p class="v4-kit-kind">${renderInline(it.tag[lang])} · ${renderInline(it.price[lang])}</p>`), where);
      // The way in: ONE small button to the official site — its label the action, «Скачать →»;
      // a screen reader hears the app's name and the new tab — then the address it leads to, as
      // a reader will see it in the address bar.
      const label = it.cta.label[lang];
      const named = `${plainLabel(label)} ${it.name}${NEW_TAB[lang]}`;
      const host = new URL(it.cta.href).hostname.replace(/^www\./, '');
      assert.ok(row.includes(`<p class="v4-kit-get"><a class="v4-btn v4-btn--sm" href="${escapeAttr(it.cta.href)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeAttr(named)}">${label}</a> <span class="v4-kit-site">${host}</span></p>`), where);
      assert.ok(named.startsWith(plainLabel(label)), `${where}: the visible label starts the name a screen reader hears`);
      assert.equal((row.match(/class="v4-btn/g) || []).length, 1, `${where}: one button in a block`);
      // Middle: why this one.
      assert.ok(row.includes(`<p class="v4-kit-desc">${renderInline(it.desc[lang])}</p>`), where);
      // Right: the proof, a fact a line — the independent audits; the source code; where it
      // runs; what else. The site is the button's, not a fact.
      const facts = [...row.matchAll(/<div><dt>([^<]+)<\/dt> <dd>([\s\S]*?)<\/dd><\/div>/g)].map((m) => [m[1], m[2]]);
      assert.deepEqual(facts, [
        [t.audit, it.audits.length ? it.audits.map((a) => link(a.href, a.label[lang])).join('; ') : t.none],
        [t.code, link(it.source.href, it.source.label[lang])],
        [t.os, renderInline(it.platforms[lang])],
        ...((it.alternatives || []).length ? [[t.alt, it.alternatives.map((a) => link(a.href, a.label[lang])).join(', ')]] : []),
      ], where);
      const dl = row.slice(row.indexOf('<dl class="v4-kit-facts">'));
      assert.match(dl, /^<dl class="v4-kit-facts">(?:<div><dt>[^<]+<\/dt> <dd>[\s\S]*?<\/dd><\/div>)+<\/dl>\s*$/, `${where}: nothing in the list but its facts`);
      // No arrow after a link of the facts: every one of them leaves the site, so an arrow at
      // each said nothing. The button's «→» is its label's.
      assert.doesNotMatch(dl, /v4-btn|v4-ne|[→↗]/, where);
      for (const [a] of dl.matchAll(/<a [^>]*>/g)) assert.match(a, /^<a href="https:\/\/[^"]+" target="_blank" rel="noopener noreferrer">$/, where);
      assert.equal((dl.match(/<a /g) || []).length, (dl.match(/<span class="sr-only">/g) || []).length, `${where}: every link says it opens a new tab`);
    });
    assert.doesNotMatch(html, /v4-product|v4-spec|v4-ne|↗/, `${lang}: rows, not cards with a spec table`);
    assert.match(html, /<p class="v4-terms">/, 'the date the list was checked');
    // The text above the rows points at them in the page's own words: where the report is, and
    // where the official site is — the button of the row, its address beside it.
    const prose = doc.sections.kit.prose[lang];
    assert.match(prose, lang === 'en' ? /The link to the report is in the app’s row\./ : /Ссылка на отчёт — в строке приложения\./, lang);
    assert.ok(prose.includes(lang === 'en' ? 'the button in the app’s row leads there, and its address is written next to it.' : 'туда ведёт кнопка в строке приложения, а его адрес написан рядом с ней.'), lang);
    assert.doesNotMatch(prose, /карточк|«Сайт»|\bcard\b|“Site”/i, `${lang}: no card and no «Сайт» line to point at`);
  }
  // The committed pages are the twins of that render: as many rows, a button each.
  for (const f of ['privacy.html', 'en/privacy.html']) {
    const kit = read(f).split('<section id="kit"')[1].split('</section>')[0];
    assert.equal((kit.match(/<article class="v4-kit-row">/g) || []).length, items.length, f);
    assert.equal((kit.match(/<a class="v4-btn v4-btn--sm" href="https:/g) || []).length, items.length, f);
    assert.doesNotMatch(kit, /v4-product|v4-ne|↗/, f);
  }
});

test('JSON-LD: the page, a breadcrumb and the kit as an ItemList of the official sites', () => {
  for (const lang of LANGS) {
    const g = JSON.parse(renderPageJsonLd(doc, lang, 'privacy'))['@graph'];
    const page = g.find((n) => n['@type'] === 'WebPage');
    assert.equal(page.url, `https://s.morgunov.tech${lang === 'en' ? '/en' : ''}/privacy`);
    assert.ok(g.find((n) => n['@type'] === 'BreadcrumbList'));
    const list = g.find((n) => n['@type'] === 'ItemList');
    assert.equal(page.mainEntity['@id'], list['@id']);
    assert.deepEqual(list.itemListElement.map((e) => e.item.url), kitItems().map((it) => it.cta.href));
  }
  for (const f of ['privacy.html', 'en/privacy.html']) assert.match(read(f), /"@type": "ItemList"/, f);
});

test('the page is in llms.txt and the sitemap, and is indexable', () => {
  const llms = read('llms.txt');
  assert.match(llms, /- Privacy \(RU\): https:\/\/s\.morgunov\.tech\/privacy$/m);
  assert.match(llms, /- Privacy \(EN\): https:\/\/s\.morgunov\.tech\/en\/privacy$/m);
  for (const f of ['privacy.html', 'en/privacy.html']) assert.doesNotMatch(read(f), /name="robots" content="noindex"/, f);
});

test('Sonar counts no copy-paste in the page templates and the chrome.js twin, and its settings are not served', () => {
  // Every page repeats the head, the bar and the footer by design (no build step);
  // check-sync and the composition tests keep those twins, not Sonar. ds/v1/chrome.js
  // is generated from script.js (v4.0.0): build-chrome --check keeps that twin.
  // Nothing else is excluded.
  assert.match(read('.sonarcloud.properties'), /^sonar\.cpd\.exclusions=\*\*\/\*\.html,ds\/v1\/chrome\.js$/m);
  assert.match(read('functions/_middleware.js'), /'\/\.sonarcloud\.properties',/);
});

test('the homepage (v4.2.0): the four products in one grid — no /privacy link inside it, no «Работает»; the GitHub link comes after', () => {
  for (const [f, lang] of [['index.html', 'ru'], ['en/index.html', 'en']]) {
    const projects = read(f).split('id="projects"')[1].split('</section>')[0];
    const at = (x) => projects.indexOf(x);
    assert.equal((projects.match(/<div class="v4-products">/g) || []).length, 1, f);
    assert.doesNotMatch(projects, /href="(\/en)?\/privacy"/, f);
    assert.doesNotMatch(projects, /sections\.projects\.live|>(Работает|Live)</, f);
    assert.ok(at('>TofsDevOps') < at('>SocialTracker') && at('>SocialTracker') < at('>Found You') && at('>Found You') < at('>Fingerprint'), f);
    assert.ok(at('>Fingerprint') < at('sections.products.more.href'), f);
  }
  assert.equal(seed.home.sections.products.privacy, undefined, 'the link left the doc');
  assert.equal(seed.home.sections.projects.live, undefined, 'the caption left the doc');
  for (const f of ['functions/_middleware.js', 'functions/admin/api/preview.js', 'scripts/render-static.mjs', 'functions/_lib/render.js']) {
    assert.doesNotMatch(read(f), /privacyRepos/, f);
  }
});

test('the one exception — an ad blocker without an audit — is marked, last, and says why', () => {
  const groups = doc.sections.kit.groups;
  const marked = groups.filter((g) => g.unaudited);
  assert.equal(marked.length, 1);
  assert.equal(groups.at(-1), marked[0], 'the exception comes after every audited group');
  for (const lang of LANGS) {
    assert.ok(String(marked[0].note[lang]).trim(), `${lang}: the group says why it is there`);
    assert.match(doc.sections.kit.prose[lang], lang === 'en' ? /One exception/ : /Одно исключение/, `${lang}: the intro names the exception`);
    const html = renderers.privacyKit(doc, lang);
    const tail = html.slice(html.lastIndexOf('<h3 class="v4-h3">'));
    // The why is the group's note: a secondary line under the caption — then the rule and the
    // rows, like every group (it was a paragraph of the page's text between the caption and
    // the rule, and the group read as another component).
    assert.match(tail, /^<h3 class="v4-h3">[^<]+<\/h3>\s*<p class="v4-kit-note">[^<]+<\/p>\s*<div class="v4-kit">/, lang);
    // The row says it where every other row links its audit — in the «Аудит» line, in words.
    assert.match(tail, lang === 'en' ? /<div><dt>Audit<\/dt> <dd>none published<\/dd><\/div>/ : /<div><dt>Аудит<\/dt> <dd>публичного нет<\/dd><\/div>/, lang);
    assert.equal((html.match(/публичного нет|none published/g) || []).length, marked[0].items.length, `${lang}: only the marked rows`);
  }
  // DNS made it into the audited part, and Mullvad's public DNS (shut down on 2 Nov 2026) did not.
  const audited = groups.filter((g) => !g.unaudited).flatMap((g) => g.items).map((it) => it.name);
  assert.ok(audited.includes('modDNS'));
  assert.doesNotMatch(JSON.stringify(doc), /dns\.mullvad\.net/);
});

test('/privacy has its own share card: the family template, 1200×630, per language', () => {
  for (const lang of LANGS) {
    const path = `/images/og-card-privacy-${lang}.png`;
    assert.equal(doc.share.image[lang], path);
    // A PNG's IHDR holds the size: the card is the Open Graph 1200×630.
    const png = readFileSync(new URL('..' + path, import.meta.url));
    assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], path);
    const page = read(lang === 'en' ? 'en/privacy.html' : 'privacy.html');
    for (const tag of ['property="og:image"', 'name="twitter:image"']) {
      assert.ok(page.includes(`<meta ${tag} data-cms-abs="share.image" content="https://s.morgunov.tech${path}" />`), `${lang}: ${tag}`);
    }
  }
  // The site's own cards stay on the other pages.
  assert.equal(seed.home.share.image.ru, '/images/og-card-ru.png');
});

test('«Статьи»: the notes the doc names, in its order; English only once translated; a note change refreshes /privacy', async () => {
  const { NOTES_PATHS } = await import('../functions/_lib/cache.js');
  assert.ok(NOTES_PATHS.includes('/privacy') && NOTES_PATHS.includes('/en/privacy'));
  assert.match(read('functions/_middleware.js'), /route\.page === 'privacy' \|\| isCollab \? loadPublishedArticles\(env\) : null/);
  assert.match(read('functions/admin/api/preview.js'), /if \(page === 'privacy'\) doc\._articles = await loadPublishedArticles\(env\);/);
  // v2.2.0: the section follows a topic — every published note tagged with it, newest first.
  assert.equal(doc.sections.articles.topic, 'privacy');
  assert.equal(doc.sections.articles.items, undefined);
  const d = structuredClone(doc);
  d._articles = [
    { slug: 'second', date: '2025-07-15', title: { ru: 'Вторая', en: '' }, status: 'published', tags: ['privacy'] },
    { slug: 'other', date: '2025-07-01', title: { ru: 'Другая', en: 'Other' }, status: 'published', tags: ['management'] },
    { slug: 'first', date: '2025-06-01', title: { ru: 'Первая', en: 'First' }, status: 'published', tags: ['privacy', 'tools'] },
  ];
  const ru = renderers.privacyArticles(d, 'ru');
  assert.deepEqual([...ru.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/notes/second', '/notes/first', '/notes'], 'the topic’s notes, newest first, then the link to all');
  // A doc saved before v2.2.0 still lists its slugs in its own order.
  const old = structuredClone(d);
  delete old.sections.articles.topic;
  old.sections.articles.items = ['first', 'missing', 'second'];
  assert.deepEqual([...renderers.privacyArticles(old, 'ru').matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/notes/first', '/notes/second', '/notes']);
  assert.match(ru, /<span class="v4-feed-meta"><time datetime="2025-07-15">07\.2025<\/time> · Заметка<\/span><a class="v4-feed-title" href="\/notes\/second">Вторая<\/a>/);
  const en = renderers.privacyArticles(d, 'en');
  assert.deepEqual([...en.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/en/notes/first', '/en/notes'], 'an untranslated note stays off the English page');
  // With no notes yet (the static twin) the section is the lead and the link.
  d._articles = [];
  assert.doesNotMatch(renderers.privacyArticles(d, 'ru'), /v4-feed/);
});

test('fillFromSeed: a field the renderer starts reading is filled from the seed, only when missing (v2.2.3; the table is empty since v4.0.1)', () => {
  // The example (v2.2.3 filled sections.products.privacy, gone since v4.2.0): a doc without .more.
  const TABLE = { home: ['sections.products.more'] };
  const kv = { page: 'home', sections: { products: { items: clone(seed.home.sections.products.items) } } };
  fillFromSeed(kv, 'home', seed, TABLE);
  assert.deepEqual(kv.sections.products.more, seed.home.sections.products.more);
  assert.notEqual(kv.sections.products.more, seed.home.sections.products.more, 'a copy, not the seed object');
  // What the owner saved wins; other pages and the seed itself are left alone.
  const own = { sections: { products: { items: [], more: { label: { ru: 'Своё', en: 'Own' }, href: 'https://github.com/morgunovtech' } } } };
  assert.equal(fillFromSeed(own, 'home', seed, TABLE).sections.products.more.label.ru, 'Своё');
  assert.equal(fillFromSeed(seed.home, 'home', seed, TABLE), seed.home);
  assert.equal(fillFromSeed(null, 'home', seed, TABLE), null);
  // The rev 34 Save (2026-11-25) stored the link, the rev 42 push (2026-11-27) Instagram as a
  // channel of the subscribers stat. v4.10.2 fills the career link of «10 лет в IT» until a Save
  // stores it — only where the doc has none, and only on the first stat.
  assert.deepEqual(SEED_FILL, { home: ['stats.0.href'] });
  const kvHome = { stats: clone(seed.home.stats).map(({ href, ...s }) => s) };
  kvHome.stats[3].href = '#projects';
  fillFromSeed(kvHome, 'home', seed);
  assert.equal(kvHome.stats[0].href, '#career');
  assert.equal(kvHome.stats[1].href, undefined);
  const own0 = { stats: [{ href: '#about' }] };
  assert.equal(fillFromSeed(own0, 'home', seed).stats[0].href, '#about', 'what the owner saved wins');
  // No read-time migration is left either, so nothing reads the marker the gated ones wrote:
  // `migration` is gone from every doc of the seed.
  for (const page of ['home', 'uses', 'consulting', 'collaborate', 'privacy', 'notes']) assert.equal(seed[page].migration, undefined, page);
  const bare = { sections: { products: { items: [] } } };
  assert.equal(fillFromSeed(bare, 'home', seed).sections.products.more, undefined);
  assert.match(read('functions/_lib/content.js'), /fixStaleContent\(fillFromSeed\(await loadDocRaw\(env, page\), page, seed\)\)/);
});
