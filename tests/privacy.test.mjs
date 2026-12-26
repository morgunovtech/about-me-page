// v1.6.0 — /privacy: the owner's privacy tools and the kit («Проверенные
// приложения» since v4.13.0, «Джентльменский набор» before). The page recommends
// software to strangers, so its promises are checks: every app of the kit is
// open source AND has a published independent audit (one marked exception),
// each proof is a link to a primary source, the button of a row leads to the
// official site, and nothing on the page is a referral link. (The kit was cards
// with a spec table and a button; it is rows now — an app a row, with one small
// button since v4.11.0.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderers, plainLabel, latestAudit } from '../functions/_lib/render.js';
import { renderInline, escapeAttr } from '../functions/_lib/markdown.js';
import { fillFromSeed, SEED_FILL } from '../functions/_lib/migrations.js';
import { renderPageJsonLd } from '../functions/_lib/jsonld.js';
import { PAGE_PATHS } from '../functions/_lib/cache.js';
import { cardUrl } from '../functions/_lib/share-cards.js';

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
  // kv-push.mjs and kv-drift.mjs take the page list from kv-lib.mjs (v4.13.0).
  assert.match(read('scripts/kv-lib.mjs'), /PAGES = \[[^\]]*'privacy'/);
});

test('the hero is the title and one lead — no caption over it, no on-page line under it (v4.13.0); the language menu at the twin page', () => {
  for (const [f, lang] of [['privacy.html', 'ru'], ['en/privacy.html', 'en']]) {
    const page = read(f);
    const hero = /<section class="v4-hero v4-hero--simple"[^>]*>([\s\S]*?)<\/section>/.exec(page)[1];
    assert.doesNotMatch(hero, /v4-hero-meta|hero\.eyebrow/, `${f}: no caption over the title`);
    assert.ok(hero.includes(`<p class="v4-tagline" data-cms-text="hero.tagline">${doc.hero.tagline[lang]}</p>`), f);
    assert.doesNotMatch(page, /v4-onpage/, `${f}: no on-page line`);
    assert.match(page, /<a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="(true|false)" href="\/privacy" hreflang="ru"/, f);
    assert.match(page, /href="\/en\/privacy" hreflang="en"/, f);
    assert.match(page, new RegExp(`<link rel="canonical" href="https://s\\.morgunov\\.tech${lang === 'en' ? '/en' : ''}/privacy" />`), f);
    assert.doesNotMatch(page.replace(/<header class="v4-bar"[\s\S]*?<\/header>/, ''), /collaborate/, `${f}: nothing left of the page it was cut from (the site menu aside)`);
  }
  assert.equal(doc.hero.eyebrow, undefined);
  // The lead says what is collected here, without imperatives and without «прошли аудит»
  // for every app (v4.15.5, the editorial review; three actions before).
  assert.match(doc.hero.tagline.ru, /^Здесь собраны мои бесплатные инструменты, заметки о цифровой безопасности и приложения с открытым кодом/);
  assert.match(doc.hero.tagline.en, /^A collection of my free tools, notes on digital security and open-source apps/);
});

test('the page goes tools → articles → kit → contact', () => {
  // The articles come before the kit: the kit is the long part of the page, and what stood
  // under it was not found.
  const ORDER = [['tools', 'privacyTools'], ['articles', 'privacyArticles'], ['kit', 'privacyKit'], ['contact', 'collabContact']];
  for (const f of ['privacy.html', 'en/privacy.html']) {
    const page = read(f);
    const sections = [...page.matchAll(/<section id="([a-z]+)" class="v4-section">[\s\S]*?data-cms-list="(\w+)"/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(sections, ORDER, `${f}: the sections, each with its own slot`);
    assert.equal((page.match(/<section id="/g) || []).length, ORDER.length, f);
  }
});

test('«Мои инструменты» are the homepage cards themselves (v4.13.0): named by repo, no copies, no lead — the same HTML as on the homepage', () => {
  const tools = doc.sections.tools;
  // The privacy page shows its own four, picked by repo; tg-inbox, inReach → Telegram
  // (v4.26.0) and Review Kit (v4.27.0) are homepage cards only: the page is about protecting yourself.
  const HOME_ONLY = ['morgunovtech/tg-inbox', 'morgunovtech/inreach-telegram', 'morgunovtech/review-kit'];
  const all = seed.home.sections.products.items;
  const products = all.filter((it) => !HOME_ONLY.includes(it.repo));
  assert.equal(all.length, products.length + HOME_ONLY.length);
  // The two bots watch a founder's site and accounts (the page was sent to founders after
  // a wave of attacks on startups); the two web tools show what is visible about you.
  assert.deepEqual(tools.repos, products.map((it) => it.repo));
  assert.deepEqual(products.map((it) => it.name), ['TofsDevOps', 'SocialTracker', 'Found You', 'Fingerprint']);
  // One card, one entity: the doc holds no copy of a card to keep in step, and no lead that
  // retold the cards (owner, 2026-12-01).
  assert.deepEqual(Object.keys(tools).sort(), ['repos', 'title']);
  assert.doesNotMatch(JSON.stringify(doc), /Good Pass|good-pass/i, 'nothing of Good Pass is left');
  assert.doesNotMatch(read('functions/_lib/render.js') + read('styles.css'), /soonCard|v4-product--soon/, 'nor its card');
  const cards = (html) => html.split('<article class="v4-product').slice(1).map((c) => '<article class="v4-product' + c.slice(0, c.indexOf('</article>')));
  for (const lang of LANGS) {
    const d = clone(doc);
    d._home = seed.home;
    const html = renderers.privacyTools(d, lang);
    assert.doesNotMatch(html, /v4-tagline/, `${lang}: no lead`);
    assert.deepEqual(cards(html), cards(renderers.products(seed.home, lang, false)).filter((c) => !HOME_ONLY.some((r) => c.includes(`github.com/${r}`))), `${lang}: the homepage's cards, byte for byte`);
    assert.doesNotMatch(html, /v4-btn/, `${lang}: no buttons — the card is the way in`);
    assert.doesNotMatch(html, /v4-live-dot|v4-product-tag-row|<span class="sr-only">(Работает|Live)<\/span>/, lang);
    // A repo the homepage does not show is skipped, not invented.
    d.sections.tools.repos = ['morgunovtech/nope', products[0].repo];
    assert.equal(cards(renderers.privacyTools(d, lang)).length, 1, lang);
    // Without the home doc (nothing attached) the section is empty, never a copy.
    delete d._home;
    assert.equal(cards(renderers.privacyTools(d, lang)).length, 0, lang);
  }
  // The home doc reaches /privacy wherever it renders, and a home write refreshes it.
  assert.match(read('functions/_lib/facts.js'), /HOME_PAGES = new Set\(\['consulting', 'privacy'\]\)/);
  assert.match(read('functions/_middleware.js'), /if \(homeDoc\) doc\._home = homeDoc;/);
  assert.match(read('functions/admin/api/preview.js'), /if \(HOME_PAGES\.has\(page\)\) doc\._home = await loadDoc\(env, 'home'\);/);
  assert.match(read('scripts/render-static.mjs'), /if \(HOME_PAGES\.has\(page\)\) doc\._home = seed\.home;/);
  assert.ok(PAGE_PATHS.home.includes('/privacy') && PAGE_PATHS.home.includes('/en/privacy'));
  // The bots open their pages on this site, in the page's language.
  assert.deepEqual(products.slice(0, 2).map((it) => it.cta.href), [
    { ru: '/tofsdevops', en: '/en/tofsdevops' },
    { ru: '/social-tracker', en: '/en/social-tracker' },
  ]);
});

test('«Проверенные приложения»: open source, a published independent audit, the official site — every app', () => {
  const items = kitItems();
  assert.ok(items.length >= 10, `${items.length} apps`);
  const https = (h) => /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(String(h));
  for (const it of items) {
    const name = it.name;
    // Only an app marked `unaudited` may come without an audit — and it must.
    if (it.unaudited) assert.deepEqual(it.audits, [], `${name}: marked, so no audits`);
    else assert.ok(it.audits && it.audits.length >= 1, `${name}: an audit`);
    for (const a of it.audits) {
      assert.ok(https(a.href), `${name}: audit link ${a.href}`);
      // «Cure53, 2025»: who audited and when, in both languages.
      for (const l of LANGS) assert.match(typeof a.label === 'string' ? a.label : a.label[l], /\b20\d\d\b/, `${name}: the audit says its year`);
    }
    assert.ok(it.source && https(it.source.href), `${name}: source code`);
    assert.ok(it.cta && https(it.cta.href), `${name}: official site`);
    // The button says what to do there — download, or install the one browser extension — and
    // leaves the site, so its label ends with «→» (the CTA convention).
    const verb = name === 'uBlock Origin' ? { ru: 'Установить →', en: 'Install →' } : { ru: 'Скачать →', en: 'Download →' };
    assert.deepEqual(it.cta.label, verb, `${name}: the button's label`);
    for (const l of LANGS) {
      for (const k of ['tag', 'price', 'desc', 'platforms']) assert.ok(String(it[k] && it[k][l]).trim(), `${name}: ${k}.${l}`);
    }
    for (const alt of it.alternatives || []) assert.ok(https(alt.href), `${name}: alternative ${alt.href}`);
  }
  // One product, one row.
  assert.equal(new Set(items.map((it) => it.name)).size, items.length);
  assert.doesNotMatch(JSON.stringify(doc), REFERRAL, 'no referral links on /privacy');
});

test('the kit is rows — an app a row: its name and kind with one small button to the official site, why this one, and the proof as plain off-site links', () => {
  // v4.13.0 (owner): «Платформа», «Аналоги»; the latest audit only; no address beside the button.
  const TERMS = {
    ru: { audit: 'Аудит', none: 'публичного нет', code: 'Код', os: 'Платформа', alt: 'Аналоги' },
    en: { audit: 'Audit', none: 'none published', code: 'Code', os: 'Platform', alt: 'Alternatives' },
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
      // a screen reader hears the app's name and the new tab. The section's lead says the
      // buttons lead to the official sites: no address beside each (owner, 2026-12-01).
      const label = it.cta.label[lang];
      const named = `${plainLabel(label)} ${it.name}${NEW_TAB[lang]}`;
      assert.ok(row.includes(`<p class="v4-kit-get"><a class="v4-btn v4-btn--sm" href="${escapeAttr(it.cta.href)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeAttr(named)}">${label}</a></p>`), where);
      assert.doesNotMatch(row, /v4-kit-site/, where);
      assert.ok(named.startsWith(plainLabel(label)), `${where}: the visible label starts the name a screen reader hears`);
      assert.equal((row.match(/class="v4-btn/g) || []).length, 1, `${where}: one button in a block`);
      // Middle: why this one.
      assert.ok(row.includes(`<p class="v4-kit-desc">${renderInline(it.desc[lang])}</p>`), where);
      // Right: the proof, a fact a line — the latest independent audit; the source code; the
      // platforms; the alternatives. The site is the button's, not a fact.
      const facts = [...row.matchAll(/<div><dt>([^<]+)<\/dt> <dd>([\s\S]*?)<\/dd><\/div>/g)].map((m) => [m[1], m[2]]);
      const audit = latestAudit(it.audits);
      assert.deepEqual(facts, [
        [t.audit, audit ? link(audit.href, audit.label[lang]) : t.none],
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
    // The text above the rows says what the list is, how it is made and where the buttons lead —
    // concretely, in three sentences (owner, 2026-12-01).
    const prose = doc.sections.kit.prose[lang];
    assert.match(prose, lang === 'en' ? /^Apps for messages, mail, passwords, network and files\. / : /^Приложения для переписки, почты, паролей, сети и файлов\. /, lang);
    assert.match(prose, lang === 'en' ? /The buttons lead to the official sites\.$/ : /Кнопки ведут на официальные сайты\.$/, lang);
    assert.doesNotMatch(prose, /карточк|«Сайт»|\bcard\b|“Site”|\n/i, `${lang}: one paragraph, no card and no «Сайт» line to point at`);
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

test('the homepage (v4.2.0; seven since v4.27.0): the products in one grid — no /privacy link inside it, no «Работает»; the GitHub link comes after', () => {
  for (const [f, lang] of [['index.html', 'ru'], ['en/index.html', 'en']]) {
    const projects = read(f).split('id="projects"')[1].split('</section>')[0];
    const at = (x) => projects.indexOf(x);
    assert.equal((projects.match(/<div class="v4-products">/g) || []).length, 1, f);
    assert.doesNotMatch(projects, /href="(\/en)?\/privacy"/, f);
    assert.doesNotMatch(projects, /sections\.projects\.live|>(Работает|Live)</, f);
    assert.ok(at('>TofsDevOps') < at('>SocialTracker') && at('>SocialTracker') < at('>tg-inbox') && at('>tg-inbox') < at('>inReach → Telegram') && at('>inReach → Telegram') < at('>Found You') && at('>Found You') < at('>Fingerprint') && at('>Fingerprint') < at('>Review Kit'), f);
    assert.ok(at('>Review Kit') < at('sections.products.more.href'), f);
  }
  assert.equal(seed.home.sections.products.privacy, undefined, 'the link left the doc');
  assert.equal(seed.home.sections.projects.live, undefined, 'the caption left the doc');
  for (const f of ['functions/_middleware.js', 'functions/admin/api/preview.js', 'scripts/render-static.mjs', 'functions/_lib/render.js']) {
    assert.doesNotMatch(read(f), /privacyRepos/, f);
  }
});

test('the one exception — an ad blocker without an audit — is marked in its own row, not a group of its own (v4.13.0)', () => {
  const groups = doc.sections.kit.groups;
  assert.deepEqual(groups.map((g) => g.heading.ru), ['Общение', 'Пароли и входы', 'Сеть', 'Файлы и заметки']);
  assert.ok(groups.every((g) => !g.unaudited && !g.note), 'no group is an exception, none carries a note');
  const marked = groups.flatMap((g) => g.items).filter((it) => it.unaudited);
  assert.deepEqual(marked.map((it) => it.name), ['uBlock Origin']);
  assert.ok(groups.find((g) => g.heading.ru === 'Сеть').items.includes(marked[0]), 'with the network tools');
  for (const lang of LANGS) {
    // The lead names the exception; the row says why in its own words.
    assert.match(doc.sections.kit.prose[lang], lang === 'en' ? /if I couldn't find an audit, that's noted separately/ : /если аудит не найден, это отмечено отдельно/, lang);
    assert.match(marked[0].desc[lang], lang === 'en' ? /I couldn't find a public independent audit/ : /Публичный независимый аудит мне найти не удалось/, lang);
    const html = renderers.privacyKit(doc, lang);
    assert.doesNotMatch(html, /v4-kit-note/, lang);
    // The row says it where every other row links its audit — in the «Аудит» line, in words.
    assert.match(html, lang === 'en' ? /<div><dt>Audit<\/dt> <dd>none published<\/dd><\/div>/ : /<div><dt>Аудит<\/dt> <dd>публичного нет<\/dd><\/div>/, lang);
    assert.equal((html.match(/публичного нет|none published/g) || []).length, marked.length, `${lang}: only the marked row`);
  }
  // DNS made it into the audited part, and Mullvad's public DNS (shut down on 2 Nov 2026) did not.
  assert.ok(groups.flatMap((g) => g.items).some((it) => it.name === 'modDNS' && !it.unaudited));
  assert.doesNotMatch(JSON.stringify(doc), /dns\.mullvad\.net/);
});

test('latestAudit: the newest year wins, the first of a year; the doc keeps every audit', () => {
  const a = (y, n) => ({ label: { ru: `${n}, ${y}`, en: `${n}, ${y}` }, href: `https://x.test/${n}` });
  assert.equal(latestAudit([a(2024, 'A'), a(2025, 'B')]).href, 'https://x.test/B');
  assert.equal(latestAudit([a(2024, 'apps'), a(2024, 'servers')]).href, 'https://x.test/apps');
  assert.equal(latestAudit([{ label: { ru: 'Cure53, 2022 и Trail of Bits, 2020', en: 'x' }, href: 'h' }]).href, 'h');
  assert.equal(latestAudit([]), null);
  assert.equal(latestAudit(undefined), null);
  // Signal keeps both protocol audits in the doc; the page shows the 2025 one.
  const signal = doc.sections.kit.groups[0].items.find((it) => it.name === 'Signal');
  assert.equal(signal.audits.length, 2);
  assert.match(latestAudit(signal.audits).label.en, /2025/);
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
      // The address carries the card's hash (v4.15.3); the doc keeps the plain name.
      assert.ok(page.includes(`<meta ${tag} data-cms-abs="share.image" content="${cardUrl('https://s.morgunov.tech' + path)}" />`), `${lang}: ${tag}`);
    }
  }
  // The site's own cards stay on the other pages.
  assert.equal(seed.home.share.image.ru, '/images/og-card-ru.png');
});

test('«Статьи»: the notes the doc names, in its order; English only once translated; a note change refreshes /privacy', async () => {
  const { NOTES_PATHS } = await import('../functions/_lib/cache.js');
  assert.ok(NOTES_PATHS.includes('/privacy') && NOTES_PATHS.includes('/en/privacy'));
  assert.match(read('functions/_middleware.js'), /route\.page === 'privacy' \|\| isCollab \? loadPublishedArticles\(env\) : null/);
  assert.match(read('functions/admin/api/preview.js'), /if \(page === 'privacy'\) \{\n {4}doc\._articles = await loadPublishedArticles\(env\);/);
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
  assert.deepEqual([...ru.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/notes/second', '/notes/first', '/notes/topics/privacy'], 'the topic’s notes, newest first, then the link to the topic’s page');
  // A doc saved before v2.2.0 still lists its slugs in its own order.
  const old = structuredClone(d);
  delete old.sections.articles.topic;
  old.sections.articles.items = ['first', 'missing', 'second'];
  assert.deepEqual([...renderers.privacyArticles(old, 'ru').matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/notes/first', '/notes/second', '/notes/topics/privacy']);
  assert.match(ru, /<span class="v4-feed-meta"><time datetime="2025-07-15">07\.2025<\/time> · Заметка<\/span><a class="v4-feed-title" href="\/notes\/second">Вторая<\/a>/);
  const en = renderers.privacyArticles(d, 'en');
  assert.deepEqual([...en.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/en/notes/first', '/en/notes/topics/privacy'], 'an untranslated note stays off the English page');
  // With no notes yet (the static twin) the section is the link alone: no lead since v4.13.0,
  // the title says what the notes are about (owner, 2026-12-01).
  d._articles = [];
  assert.doesNotMatch(renderers.privacyArticles(d, 'ru'), /v4-feed|v4-tagline/);
  assert.equal(doc.sections.articles.prose, undefined);
  assert.deepEqual(doc.sections.articles.title, { ru: 'Статьи о цифровой безопасности', en: 'Articles on digital security' });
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
  // channel of the subscribers stat, the rev 44 push (2026-12-01) the career link of the years.
  // v4.13.0 fills the `kind` of the two counted figures until a push stores it — only where the
  // doc has none, and only on those two stats.
  assert.deepEqual(SEED_FILL, { home: ['stats.0.kind', 'stats.3.kind'] });
  const kvHome = { stats: clone(seed.home.stats).map(({ kind, ...s }) => (kind === 'subscribers' ? { kind, ...s } : s)) };
  fillFromSeed(kvHome, 'home', seed);
  assert.deepEqual(kvHome.stats.map((s) => s.kind), ['years', undefined, 'subscribers', 'projects']);
  const own0 = { stats: [{ kind: 'mine' }] };
  assert.equal(fillFromSeed(own0, 'home', seed).stats[0].kind, 'mine', 'what the owner saved wins');
  // No read-time migration is left either, so nothing reads the marker the gated ones wrote:
  // `migration` is gone from every doc of the seed.
  for (const page of ['home', 'uses', 'consulting', 'collaborate', 'privacy', 'notes']) assert.equal(seed[page].migration, undefined, page);
  const bare = { sections: { products: { items: [] } } };
  assert.equal(fillFromSeed(bare, 'home', seed).sections.products.more, undefined);
  assert.match(read('functions/_lib/content.js'), /fixStaleContent\(fillFromSeed\(await loadDocRaw\(env, page\), page, seed\), page\)/);
});
