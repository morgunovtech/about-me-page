// Unit tests for the CMS's pure functions. Run via `node --test` (built-in
// runner, no dependencies). These lock the security-critical behaviour:
// HTML/attribute escaping, JSON-LD validity, localization resolution, and the
// auth crypto round-trip. Fix-specific assertions are added alongside each fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { escapeHtml, renderInline, safeHref } from '../functions/_lib/markdown.js';
import { isLocalized, pick, resolvePath } from '../functions/_lib/i18n.js';
import { renderJsonLd, renderArticleJsonLd } from '../functions/_lib/jsonld.js';
import { noindexOnTechnicalHost, sameOrigin } from '../functions/_lib/http.js';
import { verifyPassword, createSession, verifySession } from '../functions/_lib/auth.js';

test('escapeHtml neutralizes angle brackets and ampersands', () => {
  assert.equal(escapeHtml('<script>&'), '&lt;script&gt;&amp;');
  assert.equal(escapeHtml(null), '');
});

test('renderInline escapes HTML in link labels and text', () => {
  assert.equal(renderInline('a <b> c'), 'a &lt;b&gt; c');
  const out = renderInline('[<x>](https://e.com)');
  assert.match(out, /&lt;x&gt;/);
  assert.match(out, /target="_blank" rel="noopener noreferrer"/);
});

test('renderInline keeps mailto/internal links without target/rel', () => {
  assert.match(renderInline('[m](mailto:a@b.com)'), /href="mailto:a@b.com"/);
  assert.doesNotMatch(renderInline('[m](mailto:a@b.com)'), /target=/);
  assert.match(renderInline('[anchor](#contact)'), /href="#contact"/);
});

test('renderInline blocks javascript: scheme in links', () => {
  const out = renderInline('[click](javascript:alert(1))');
  assert.doesNotMatch(out, /javascript:/i);
});

test('safeHref allowlists safe schemes and rejects the rest', () => {
  for (const ok of ['https://e.com', 'http://e.com', 'mailto:a@b.com', 'tel:+1', '#x', '/path', 'rel/path', '']) {
    assert.equal(safeHref(ok), ok, `should allow: ${ok}`);
  }
  for (const bad of ['javascript:alert(1)', 'JavaScript:x', ' javascript:x', 'data:text/html,x', 'vbscript:x']) {
    assert.equal(safeHref(bad), '#', `should reject: ${bad}`);
  }
  // Browsers ignore tabs/newlines when parsing the scheme — strip them first.
  assert.equal(safeHref('java\tscript:alert(1)'), '#');
});

test('isLocalized / pick / resolvePath', () => {
  assert.equal(isLocalized({ ru: 'a', en: 'b' }), true);
  assert.equal(isLocalized({ ru: 'a', x: 'b' }), false);
  assert.equal(isLocalized('plain'), false);
  assert.equal(pick({ ru: 'a', en: 'b' }, 'en'), 'b');
  assert.equal(pick({ ru: 'a' }, 'en'), 'a'); // fallback
  assert.equal(pick('plain', 'en'), 'plain');
  assert.equal(resolvePath({ a: { b: 1 } }, 'a.b'), 1);
  assert.equal(resolvePath({}, 'a.b'), undefined);
});

// Minimal doc shaped enough for renderJsonLd.
const docFor = (inject) => ({
  dateModified: '2026-05-26',
  hero: { name: { ru: 'Имя', en: 'Name' } },
  meta: { title: { ru: 'T', en: 'T' } },
  seo: {
    alternateName: { ru: 'Alt', en: 'Alt' },
    jobTitle: inject || 'Head',
    personDescription: { ru: 'd', en: 'd' },
    knowsAbout: ['x'],
    sameAs: ['https://e.com'],
    worksFor: { name: 'Org', url: 'https://e.com' },
    occupationStartDate: '2026-04',
    addressLocality: { ru: 'Город', en: 'City' },
  },
  sections: { products: { items: [] } },
});

test('renderJsonLd produces valid JSON', () => {
  const out = renderJsonLd(docFor(), 'ru');
  assert.doesNotThrow(() => JSON.parse(out));
});

test('renderJsonLd escapes </script> so it cannot break out of the tag', () => {
  const out = renderJsonLd(docFor('Head</script><img src=x onerror=alert(1)>'), 'ru');
  assert.doesNotMatch(out, /<\/script>/i);
  assert.doesNotMatch(out, /<img/i);
  // Still parses and round-trips to the original value.
  const parsed = JSON.parse(out);
  const person = parsed['@graph'].find((n) => n['@type'] === 'Person');
  assert.match(person.jobTitle, /<\/script>/);
});

test('renderArticleJsonLd builds an Article linked to the Person', () => {
  const doc = {
    _url: 'https://s.morgunov.tech/notes/hello',
    date: '2026-05-26', dateModified: '2026-05-26',
    title: { ru: 'Привет', en: 'Hi' },
    excerpt: { ru: 'кратко', en: 'short' },
    cover: { src: { ru: '/assets/x.webp' } },
  };
  const out = renderArticleJsonLd(doc, 'en');
  assert.doesNotMatch(out, /<\/script>/i);
  const g = JSON.parse(out)['@graph'];
  const art = g.find((n) => n['@type'] === 'Article');
  assert.equal(art.headline, 'Hi');
  assert.equal(art.datePublished, '2026-05-26');
  assert.equal(art.author['@id'], 'https://s.morgunov.tech/#person');
  assert.ok(g.find((n) => n['@type'] === 'Person' && n['@id'] === 'https://s.morgunov.tech/#person'));
});

test('sameOrigin: this origin only; a request that names no origin at all is refused', () => {
  const req = (headers, url = 'https://s.morgunov.tech/admin/api/save') => ({
    headers: { get: (h) => headers[h.toLowerCase()] ?? null },
    url,
  });
  assert.equal(sameOrigin(req({ origin: 'https://s.morgunov.tech' })), true);
  assert.equal(sameOrigin(req({ origin: 'https://evil.com' })), false);
  // No Sec-Fetch-Site and no Origin (an older browser's same-origin GET): the Referer decides.
  assert.equal(sameOrigin(req({ referer: 'https://s.morgunov.tech/admin' })), true);
  assert.equal(sameOrigin(req({ referer: 'https://evil.com/admin' })), false);
  // Nothing at all — a script, not a page of the admin (it passed until v4.19.0).
  assert.equal(sameOrigin(req({})), false);
  // Sec-Fetch-Site gate: only same-origin passes. 'none' (direct navigation /
  // non-browser client) is rejected — a mutation API should never be hit that way.
  assert.equal(sameOrigin(req({ 'sec-fetch-site': 'same-origin' })), true);
  assert.equal(sameOrigin(req({ 'sec-fetch-site': 'none' })), false);
  assert.equal(sameOrigin(req({ 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(sameOrigin(req({ 'sec-fetch-site': 'same-site' })), false);
  // The header wins over an Origin that would pass.
  assert.equal(sameOrigin(req({ 'sec-fetch-site': 'cross-site', origin: 'https://s.morgunov.tech' })), false);
});

test('auth: password verify + session round-trip', async () => {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const km = await crypto.subtle.importKey('raw', enc.encode('secret'), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000 }, km, 256);
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const stored = `pbkdf2$sha256$1000$${hex(salt)}$${hex(bits)}`;
  assert.equal(await verifyPassword('secret', stored), true);
  assert.equal(await verifyPassword('wrong', stored), false);
  // A trailing newline (a hash piped into `wrangler secret put`) still verifies.
  assert.equal(await verifyPassword('secret', stored + '\n'), true);
  // Above the Workers ceiling, or malformed: a failed login, never an exception (2026-11-25: a
  // 600 000-iteration hash threw «Pbkdf2 failed …» and the owner saw Error 1101).
  const [, , , s, h] = stored.split('$');
  assert.equal(await verifyPassword('secret', `pbkdf2$sha256$600000$${s}$${h}`), false);
  assert.equal(await verifyPassword('secret', `pbkdf2$sha256$1000$${s}$${h}x`), false);
  assert.equal(await verifyPassword('secret', 'pbkdf2$sha256$abc$00$00'), false);

  const secret = 'test-secret';
  const token = await createSession(secret);
  assert.ok(await verifySession(secret, token));
  assert.equal(await verifySession('other-secret', token), null);
  assert.equal(await verifySession(secret, 'garbage'), null);
  // Malformed cookie must fail closed, not throw (b64 decode of '@@@' would throw).
  assert.equal(await verifySession(secret, 'a.@@@'), null);
  assert.equal(await verifySession(secret, '@@@.@@@'), null);
});

// --- Subscriber counters: one source for the stats strip AND the channel panel ---
import { counters, renderers, channelItem } from '../functions/_lib/render.js';

const homeDocFor = (live) => ({
  _live: live ? { subscribers: live } : undefined,
  stats: [
    { value: { ru: '10', en: '10' }, unit: { ru: 'лет', en: 'yrs' }, aside: { ru: 'a', en: 'a' } },
    {
      kind: 'subscribers', auto: true,
      value: { ru: '6 069', en: '6,069' },
      unit: { ru: 'подписчика', en: 'followers' },
      channels: { telegram: { ru: '1 141', en: '1,141' }, linkedin: { ru: '4 800', en: '4,800' }, youtube: { ru: '128', en: '128' } },
    },
  ],
  sections: {},
});

test('counters: live SocialBot numbers win and are formatted per language', () => {
  const doc = homeDocFor({ telegram: 1200, linkedin: 5000, youtube: 130 });
  assert.deepEqual(counters(doc, 'ru'), { telegram: '1 200', linkedin: '5 000', youtube: '130', total: '6 330' });
  assert.deepEqual(counters(doc, 'en'), { telegram: '1,200', linkedin: '5,000', youtube: '130', total: '6,330' });
});

test('counters: falls back to the doc channels when no live data (or auto=false)', () => {
  assert.equal(counters(homeDocFor(null), 'en').telegram, '1,141');
  const off = homeDocFor({ telegram: 9, linkedin: 9, youtube: 9 });
  off.stats[1].auto = false;
  assert.equal(counters(off, 'ru').total, '6 069');
});

// The channel panel on /notes (seed: notes.channel) goes through channelItem: what the channel
// is, how many read it — the same counter as the stats strip — and one small button.
const CHANNEL = {
  title: { ru: 'Канал', en: 'Channel' },
  prose: { ru: 'О чём канал.', en: 'What it is about.' },
  since: { ru: 'пишу с 2022 года', en: 'writing since 2022' },
  cta: { label: { ru: 'Подписаться', en: 'Subscribe' }, href: 'https://t.me/raschet7' },
  more: { label: { ru: 'Избранные посты', en: 'Selected posts' }, href: 'https://t.me/raschet7/261' },
};
// The first fact of the panel's meta line: how many read the channel.
const readers = (doc, lang = 'ru') => /<p class="v4-channel-meta">([^·<]*)/.exec(channelItem(CHANNEL, lang, doc))[1].trim();

test('channel panel and stats strip render the same Telegram number', () => {
  const doc = homeDocFor({ telegram: 1200, linkedin: 5000, youtube: 130 });
  const panel = channelItem(CHANNEL, 'ru', doc);
  const stats = renderers.stats(doc, 'ru', false);
  const tg = counters(doc, 'ru').telegram;
  assert.equal(tg, '1\u00a0200');
  assert.ok(panel.includes(`<p class="v4-channel-meta">${tg}&nbsp;подписчиков · `), panel);
  assert.ok(stats.includes(`Telegram:</span>&nbsp;${tg}`), stats);
  // Channels are abbreviations, never icons.
  assert.match(stats, /<span aria-hidden="true">TG<\/span>/);
  assert.doesNotMatch(stats, /<svg/);
  // No placeholder is left for a reader: the number is rendered, not substituted into a template.
  assert.doesNotMatch(panel + stats, /\{(telegram|linkedin|youtube|total)\}/);
  // With the stat off auto both show the doc's own number.
  const off = homeDocFor({ telegram: 9, linkedin: 9, youtube: 9 });
  off.stats[1].auto = false;
  assert.equal(readers(off), '1\u00a0141&nbsp;подписчик');
  assert.ok(renderers.stats(off, 'ru', false).includes('Telegram:</span>&nbsp;1\u00a0141'));
});

test('channel panel declines «подписчик» by the number it shows; no number — no count', () => {
  const live = (telegram) => homeDocFor({ telegram, linkedin: 0, youtube: 0 });
  // The number is live, so the noun has to agree with whatever arrives.
  for (const [n, text] of [[1, '1&nbsp;подписчик'], [2, '2&nbsp;подписчика'], [5, '5&nbsp;подписчиков'], [11, '11&nbsp;подписчиков'], [21, '21&nbsp;подписчик'], [1157, '1\u00a0157&nbsp;подписчиков'], [1234, '1\u00a0234&nbsp;подписчика']]) {
    assert.equal(readers(live(n)), text);
  }
  assert.equal(readers(live(1), 'en'), '1&nbsp;subscriber');
  assert.equal(readers(live(1234), 'en'), '1,234&nbsp;subscribers');
  // Nothing to count: the line starts with the next fact, never «0 подписчиков» or a bare noun.
  assert.equal(readers(live(0)), 'пишу с 2022 года');
  assert.equal(readers({ stats: [], sections: {} }), 'пишу с 2022 года');
  assert.equal(readers({ stats: [], sections: {} }, 'en'), 'writing since 2022');
});

test('renderJsonLd: product schema overrides (type/category/license)', () => {
  const doc = docFor();
  doc.sections.products.items = [
    { name: 'Web', desc: { ru: 'd', en: 'd' }, cta: { href: 'https://a.example' } },
    { name: 'Bot', desc: { ru: 'd', en: 'd' }, cta: { href: 'https://b.example' },
      schema: { type: 'SoftwareApplication', category: 'DeveloperApplication', os: 'Linux, Docker', license: 'https://opensource.org/licenses/MIT' } },
  ];
  const list = JSON.parse(renderJsonLd(doc, 'en'))['@graph'].find((n) => n['@type'] === 'ItemList');
  const [web, bot] = list.itemListElement.map((e) => e.item);
  assert.equal(web['@type'], 'WebApplication');
  assert.equal(web.applicationCategory, 'PrivacyApplication');
  assert.equal(web.license, undefined);
  assert.equal(bot['@type'], 'SoftwareApplication');
  assert.equal(bot.applicationCategory, 'DeveloperApplication');
  assert.equal(bot.operatingSystem, 'Linux, Docker');
  assert.equal(bot.license, 'https://opensource.org/licenses/MIT');
  assert.equal(bot.isAccessibleForFree, true);
});

// --- v0.29: RU plural of the live total, KV migrations, sub-page JSON-LD ---
import { pluralRu, unitFor } from '../functions/_lib/render.js';
import { renderPageJsonLd } from '../functions/_lib/jsonld.js';

test('pluralRu / unitFor decline «подписчик» by the live total', () => {
  assert.equal(pluralRu(1, ['подписчик', 'подписчика', 'подписчиков']), 'подписчик');
  assert.equal(pluralRu(5772, ['подписчик', 'подписчика', 'подписчиков']), 'подписчика');
  assert.equal(pluralRu(6069, ['подписчик', 'подписчика', 'подписчиков']), 'подписчиков');
  assert.equal(pluralRu(111, ['подписчик', 'подписчика', 'подписчиков']), 'подписчиков');
  assert.equal(unitFor('подписчика', 'ru', '6 069'), 'подписчиков');
  assert.equal(unitFor('followers', 'en', '6,069'), 'followers');
  assert.equal(unitFor('лет в IT', 'ru', '10'), 'лет в IT'); // unknown noun passes through
});

test('stats strip declines the unit for the live number (not in edit mode)', () => {
  const doc = homeDocFor({ telegram: 1000, linkedin: 4644, youtube: 128 }); // 5 772 → «подписчика»
  assert.match(renderers.stats(doc, 'ru', false), /5\u00a0772<\/div>\s*<div class="v4-stat-unit">подписчика</);
  assert.match(renderers.stats(doc, 'ru', true), />подписчика</); // editor sees the stored unit
});

test('renderPageJsonLd: consulting offers follow the doc, about gets a breadcrumb', () => {
  const collab = {
    dateModified: '2026-09-03',
    meta: { title: { ru: 'Сотрудничество — Семён Моргунов | morgunov.tech', en: 'Collaborate — Semyon Morgunov | morgunov.tech' } },
    hero: { name: { ru: 'Сотрудничество', en: 'Collaborate' } },
    sections: { consulting: { tiers: [
      { name: { ru: 'Разовая консультация', en: 'Single consultation' }, price: { ru: '$250 / <strong>SESSION</strong>', en: '$250 / <strong>SESSION</strong>' }, features: [{ ru: '75 минут', en: '75 minutes' }] },
      { name: { ru: 'Цикл', en: 'Cycle' }, price: { ru: '$2&nbsp;000 / <strong>MONTH</strong>', en: '$2,000 / <strong>MONTH</strong>' }, features: [{ ru: '5 сессий', en: '5 sessions' }] },
    ] } },
  };
  const g = JSON.parse(renderPageJsonLd(collab, 'en', 'consulting'))['@graph'];
  const page = g.find((n) => n['@type'] === 'WebPage');
  assert.equal(page.name, 'Collaborate — Semyon Morgunov');
  assert.equal(page.url, 'https://s.morgunov.tech/en/consulting');
  assert.equal(page.dateModified, '2026-09-03');
  const offers = g.find((n) => n['@type'] === 'Service').hasOfferCatalog.itemListElement;
  assert.deepEqual(offers.map((o) => [o.name, o.price, o.description]), [['Single consultation', '250', '75 minutes'], ['Cycle', '2000', '5 sessions']]);
  const uses = { dateModified: '2026-11-25', meta: { title: { ru: 'Стек и принципы — Семён Моргунов', en: 'Uses and principles — Semyon Morgunov' } }, hero: { name: { ru: 'Стек и принципы', en: 'Uses and principles' } }, sections: {} };
  const ga = JSON.parse(renderPageJsonLd(uses, 'ru', 'uses'))['@graph'];
  const bc = ga.find((n) => n['@type'] === 'BreadcrumbList');
  assert.deepEqual(bc.itemListElement.map((i) => i.name), ['Главная', 'Стек и принципы']);
  assert.equal(ga.find((n) => n['@type'] === 'WebPage').breadcrumb['@id'], 'https://s.morgunov.tech/uses#breadcrumb');
});

test('home JSON-LD: ProfilePage + mainEntity, Person url stable across languages, product free/version', () => {
  const doc = docFor();
  doc.sections.products.items = [{ name: 'X', version: 'v2.5', desc: { ru: 'd', en: 'd' }, cta: { href: 'https://x.example' } }];
  for (const lang of ['ru', 'en']) {
    const g = JSON.parse(renderJsonLd(doc, lang))['@graph'];
    const page = g.find((n) => Array.isArray(n['@type']) && n['@type'].includes('ProfilePage'));
    assert.equal(page.mainEntity['@id'], 'https://s.morgunov.tech/#person');
    // Search Console rejects a bare date here: both must be full date-times with an offset.
    const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
    assert.match(page.dateCreated, dateTime);
    assert.equal(page.dateModified, '2026-05-26T00:00:00Z');
    assert.equal(JSON.parse(renderJsonLd({ ...doc, updatedAt: '2026-11-25T09:30:00.000Z' }, lang))['@graph'][1].dateModified, '2026-11-25T09:30:00.000Z');
    assert.equal(g.find((n) => n['@type'] === 'Person').url, 'https://s.morgunov.tech/');
    const item = g.find((n) => n['@type'] === 'ItemList').itemListElement[0].item;
    assert.equal(item.softwareVersion, '2.5');
    assert.equal(item.isAccessibleForFree, true);
  }
});

// --- v0.29 round 2: protocol-relative links, migration marker ---
test('safeHref / isExternal treat protocol-relative //host as an external https link', () => {
  assert.equal(safeHref('//evil.example/x'), 'https://evil.example/x');
  assert.match(renderInline('[l](//evil.example/x)'), /target="_blank" rel="noopener noreferrer"/);
});


/* --- v0.30.1 / v0.30.4: dead content is rewritten at read time --- */
import { fixStaleContent } from '../functions/_lib/migrations.js';

test('fixStaleContent: a doc without stale text comes back untouched', () => {
  const doc = { a: { b: 'Belissimo' }, list: ['x', { y: 'https://korzinka.uz/go' }] };
  const before = JSON.stringify(doc);
  assert.equal(fixStaleContent(doc), doc);
  assert.equal(JSON.stringify(doc), before);
  assert.equal(fixStaleContent(null), null);
  assert.equal(fixStaleContent('text'), 'text');
});

test('fixStaleContent v4.13.0: the home doc in KV gets the placeholders of the counted figures — plain or no-break spaces, once, and on home only', async () => {
  const nb = String.fromCharCode(0xa0);
  const kv = () => ({
    seo: { personDescription: { ru: 'параллельно. 10 лет в' + nb + 'IT (EdTech)', en: 'in parallel. 10 years in tech (EdTech)' } },
    stats: [{ value: { ru: '10' } }, { aside: { ru: 'с 2009 · 1 продан · 4 работают', en: 'since 2009 · 1 sold · 4 live' } }],
    untouched: ['110 лет в IT', 'с 2009 · 1 продан · 5 работают', '10 years in technology'],
  });
  const doc = fixStaleContent(kv(), 'home');
  assert.equal(doc.seo.personDescription.ru, 'параллельно. {years} в' + nb + 'IT (EdTech)');
  assert.equal(doc.seo.personDescription.en, 'in parallel. {years} in tech (EdTech)');
  assert.deepEqual(doc.stats[1].aside, { ru: 'с {since} · 1 продан · {live} работают', en: 'since {since} · 1 sold · {live} live' });
  assert.deepEqual(doc.stats[0], { value: { ru: '10' } }, 'a typed number is not text to swap: the kind makes it counted');
  assert.deepEqual(doc.untouched, ['110 лет в IT', 'с 2009 · 1 продан · 5 работают', '10 years in technology']);
  const once = JSON.stringify(doc);
  fixStaleContent(doc, 'home');
  assert.equal(JSON.stringify(doc), once, 'a second pass changes nothing');
  // A note is loaded through loadDoc too (the /admin editor): its own «10 лет в IT» is the
  // author's text, and no other page is touched either.
  for (const page of ['article:yubikey', 'consulting', undefined]) assert.deepEqual(fixStaleContent(kv(), page), kv(), String(page));
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../functions/_lib/migrations.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /[ ‑⁠]/, 'escapes, never the characters (docs/design.md, «Typography pass»)');
});

test('fixStaleContent: the seed already holds every swap — the table changes nothing in it', async () => {
  const { readFileSync } = await import('node:fs');
  const seed = JSON.parse(readFileSync(new URL('../content.seed.json', import.meta.url), 'utf8'));
  const before = JSON.stringify(seed);
  for (const page of Object.keys(seed)) fixStaleContent(seed[page], page);
  assert.equal(JSON.stringify(seed), before);
});

test('noindexOnTechnicalHost marks pages.dev hosts only, replacing any earlier value', () => {
  const res = () => new Response('x', { headers: { 'X-Robots-Tag': 'index, follow' } });
  for (const host of ['about-me-page-cr2.pages.dev', 'abc123.about-me-page-cr2.pages.dev']) {
    assert.equal(noindexOnTechnicalHost(res(), `https://${host}/notes`).headers.get('x-robots-tag'), 'noindex');
  }
  const own = res();
  assert.equal(noindexOnTechnicalHost(own, 'https://s.morgunov.tech/notes'), own);
  assert.equal(own.headers.get('x-robots-tag'), 'index, follow');
  const moved = noindexOnTechnicalHost(Response.redirect('https://about-me-page-cr2.pages.dev/x', 308), 'https://about-me-page-cr2.pages.dev//x');
  assert.equal(moved.status, 308);
  assert.equal(moved.headers.get('x-robots-tag'), 'noindex');
});

test('scripts/hash-password.mjs makes hashes the site can verify (Workers: at most 100 000 PBKDF2 iterations)', async () => {
  const { execFileSync } = await import('node:child_process');
  const { MAX_PBKDF2_ITERATIONS } = await import('../functions/_lib/auth.js');
  const script = new URL('../scripts/hash-password.mjs', import.meta.url).pathname;
  const out = execFileSync(process.execPath, [script, 'pw'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.doesNotMatch(out, /\n$/, 'no newline when piped');
  const iterations = Number(out.split('$')[2]);
  assert.ok(iterations <= MAX_PBKDF2_ITERATIONS, `${iterations} iterations`);
  assert.equal(await verifyPassword('pw', out), true);
});

// v4.10.4: a page may be served stale for 10 minutes, not a day. With a day, the first visit after
// a release or an /admin Save showed yesterday's page — with yesterday's stylesheet (the owner saw
// the v4.10.3 links still blue). The sitemap, the feeds and llms.txt are for crawlers and keep theirs.
test('HTML is never served stale for more than 10 minutes', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const html = ['functions/_middleware.js', 'functions/_lib/cache.js', 'functions/_lib/render-article.js', '_headers'];
  for (const f of html) {
    for (const [, s] of read(f).matchAll(/stale-while-revalidate=(\d+)/g)) assert.ok(Number(s) <= 600, `${f}: ${s}`);
  }
  const notes = read('functions/_lib/render-notes.js').split('\n').filter((l) => /stale-while-revalidate/.test(l));
  for (const l of notes.filter((x) => !/xml/.test(x))) assert.match(l, /stale-while-revalidate=600\b/, l.trim());
});
