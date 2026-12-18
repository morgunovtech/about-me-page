// v1.2.7 — the owner's decisions on the web presence audit (2026-11-24):
// one consulting phrase, no calendar booking, e-mail as the second contact,
// no angel / advisor claims in llms.txt and JSON-LD, small copy fixes.
// v1.2.8 — «Да, убери»: no angel investing or advisory on the pages either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

import { renderers } from '../functions/_lib/render.js';
import { renderJsonLd, renderPageJsonLd } from '../functions/_lib/jsonld.js';
import { feedItemHtml } from '../functions/_lib/notes-feed.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const seed = JSON.parse(read('content.seed.json'));
const clone = (v) => JSON.parse(JSON.stringify(v));

const PHRASE = {
  ru: 'Консультирую по продукту и электронной коммерции в Центральной Азии: разовая консультация или работа на несколько месяцев; финтех — вне Узбекистана.',
  en: 'I consult for companies on product and e-commerce in Central Asia: a single consultation or several months of work together; fintech outside Uzbekistan.',
};

// Every served or rendering file: pages, llms.txt, the seed, Functions, scripts.
function files(dir) {
  return readdirSync(new URL('../' + dir, import.meta.url)).flatMap((f) => {
    const p = dir ? `${dir}/${f}` : f;
    if (/^(\.git|\.claude|node_modules|tests|CHANGELOG\.md)$/.test(f)) return [];
    if (statSync(new URL('../' + p, import.meta.url)).isDirectory()) return files(p);
    return /\.(html|txt|json|js|mjs)$/.test(f) ? [p] : [];
  });
}

test('no calendar booking anywhere', () => {
  for (const f of files('')) assert.doesNotMatch(read(f), /book\.morgen\.so|morgen\.so/, f);
});

test('/consulting (v2.2.2): one proof line under the clients, no dates; who signs the contract after the reply time', () => {
  for (const lang of ['ru', 'en']) {
    const about = renderers.collabAbout(seed.consulting, lang);
    const lines = about.match(/<p class="v4-collab-clients">[^]*?<\/p>/g) || [];
    assert.equal(lines.length, 2, lang);
    // The clients line's own shape: a caption, then the names in bold.
    assert.match(lines[1], /^<p class="v4-collab-clients">[^<]+: <strong>INMerge Tashkent · Click Data MeetUp · Managers Conf · President Tech Award · Startup Weekend \(Techstars\) · TechGenius \((ПРООН|UNDP)\)<\/strong><\/p>$/);
    assert.doesNotMatch(lines[1], /\b20\d\d\b|<a /, 'no dates, no links to own posts');
    // v4.15.5: the long biography with its figures lives on the homepage's career, not here.
    assert.doesNotMatch(about, /PCI|×23/);
    const cons = renderers.collabConsulting(seed.consulting, lang);
    assert.match(cons, /<p class="v4-terms">[^<]*MOR TECH[^<]*<a href="https:\/\/www\.it-park\.uz\/(ru|en)\/itpark\/residents\/itpark-residents"/);
    assert.ok(cons.indexOf('MOR TECH') > cons.indexOf(seed.consulting.sections.consulting.note[lang]));
  }
});

test('/consulting: the phrase first, tiers to Telegram, the home page reply time beside them', () => {
  const c = seed.consulting.sections.consulting;
  // v4.15.5: no phrase over the tiers — the hero says it; the Service falls back to PHRASE.
  assert.equal(c.prose, undefined);
  assert.match(seed.consulting.hero.tagline.ru, /По финтеху — только за пределами Узбекистана/);
  // Three tiers (v4.6.0): strategic consulting is a format of its own, not a part of the cycle —
  // the first outside reader took it for one when it stood as a section under the cards.
  assert.deepEqual(c.tiers.map((t) => t.cta.href), ['https://t.me/morgunovtech_bot?start=consulting', 'https://t.me/morgunovtech_bot?start=consulting', 'https://t.me/morgunovtech_bot?start=consulting']);
  // One label for one action, on every page (tests/stage3.test.mjs keeps the rule): a button
  // that opens the Telegram chat reads «Написать в Telegram», with no arrow.
  assert.deepEqual(c.tiers.map((t) => t.cta.label), [0, 1, 2].map(() => ({ ru: 'Написать в Telegram', en: 'Message me on Telegram' })));
  assert.deepEqual(c.note, seed.home.sections.contact.reply);
  // Prices and the 75-minute session stay. (The emphasis of a price is the amount, the unit a
  // plain word after it: «**$300** / сессия».)
  assert.deepEqual(c.tiers.map((t) => t.price.ru), ['**$300** / сессия', '**$2\u00a0000** / месяц', 'по договорённости']);
  // Old links to the section land on its card.
  assert.deepEqual(c.tiers.map((t) => t.id), [undefined, undefined, 'strategy']);
  assert.equal(c.tiers[0].features[0].ru, '75 минут встречи + до 45 минут подготовки');
  for (const lang of ['ru', 'en']) {
    const html = renderers.collabConsulting(seed.consulting, lang);
    const at = (s) => html.indexOf(s);
    assert.ok(at('v4-tagline') < 0 && at('v4-products') >= 0 && at('v4-products') < at('v4-terms'), lang);
  }
  assert.equal(seed.consulting.meta.title.ru, 'Консалтинг по e-com и продукту в Центральной Азии — Семён Моргунов');
  assert.equal(seed.consulting.meta.title.en, 'E-com and product consulting in Central Asia — Semyon Morgunov');
  for (const f of ['consulting.html', 'en/consulting.html']) {
    const lang = f.startsWith('en/') ? 'en' : 'ru';
    assert.ok(read(f).includes(`<title data-cms-text="meta.title">${seed.consulting.meta.title[lang]}</title>`), f);
  }
});

test('a /consulting doc saved before v1.2.7 still renders: tiers only, the Service falls back', () => {
  const old = clone(seed.consulting);
  delete old.sections.consulting.prose;
  delete old.sections.consulting.note;
  delete old.sections.consulting.legal;
  const html = renderers.collabConsulting(old, 'ru');
  assert.match(html, /^<div class="v4-products">/);
  assert.doesNotMatch(html, /v4-tagline|v4-terms/);
  const svc = JSON.parse(renderPageJsonLd(old, 'en', 'consulting'))['@graph'].find((n) => n['@type'] === 'Service');
  assert.equal(svc.description, PHRASE.en);
});

test('JSON-LD: consulting Service in the phrase, no angel or advisor claims', () => {
  for (const lang of ['ru', 'en']) {
    const ld = renderPageJsonLd(seed.consulting, lang, 'consulting');
    const svc = JSON.parse(ld)['@graph'].find((n) => n['@type'] === 'Service');
    assert.equal(svc.description, PHRASE[lang]);
    assert.deepEqual(svc.areaServed, ['Uzbekistan', 'Kyrgyzstan', 'Russia']);
    assert.deepEqual(svc.serviceType, ['Product consulting', 'Strategic consulting']);
    assert.doesNotMatch(ld, /angel|ангел|advis|эдвайз/i, lang);
    const home = renderJsonLd(seed.home, lang);
    assert.doesNotMatch(home, /angel|ангел|advis|эдвайз/i, lang);
    const person = JSON.parse(home)['@graph'].find((n) => n['@type'] === 'Person');
    for (const k of ['E-grocery', 'Dark stores', 'BNPL']) assert.ok(person.knowsAbout.includes(k), k);
  }
});

test('llms.txt: the phrase, e-mail second, no angel or advisor claims, one Publications, talks and press', () => {
  const t = read('llms.txt');
  assert.ok(t.includes('“I consult for companies on product and e-commerce in Central Asia.'));
  assert.doesNotMatch(t, /angel|advis/i);
  assert.equal((t.match(/^## Publications$/gm) || []).length, 1);
  const talks = t.split('## Talks and press\n')[1].split('\n## ')[0];
  assert.match(talks, /\(https:\/\/youtu\.be\/BthlUR9eO1M\) — talk at Click Data MeetUp/);
  for (const url of ['inmerge.az/inmerge-tashkent-2026', 'spot.uz/ru/2025/12/10/fuckup-talks', 'spot.uz/ru/2026/02/06/semyon-books', 'spot.uz/ru/2026/03/02/wolt-opinion', 'it-park.uz/ru/itpark/news/itogi-hakatona-president-tech-award-2024', 't.me/raschet7/318', 't.me/raschet7/123']) {
    assert.ok(talks.includes(url), url);
  }
  assert.ok(t.includes('writing since 2022') && !t.includes('1–2 posts'));
  // Geography as the pages say it — he worked in Russia and Uzbekistan and consults mostly in
  // Central Asia (v4.15.5; «in any market» before) — in the summary and in «About» alike.
  assert.equal((t.match(/worked in Russia and Uzbekistan; occasionally consults for companies on product and e-commerce, mostly in Central Asia/g) || []).length, 2);
  assert.doesNotMatch(t, /consults companies|works in Russia/);
  // The feed names every place its external materials come from.
  assert.ok(t.includes('published elsewhere (vc.ru, YouTube, spot.uz, Telegram)'));
  // An English file links the English pages: both consulting links.
  assert.ok(t.includes('[Consulting](https://s.morgunov.tech/en/consulting)'));
  assert.ok(t.includes('[Strategic consulting](https://s.morgunov.tech/en/consulting#strategy)'));
  assert.doesNotMatch(t, /\]\(https:\/\/s\.morgunov\.tech\/consulting/);
});

test('copy: no «two tools», the channel since 2022, the Korzinka Go video is a Click Data MeetUp talk', () => {
  // «Обо мне» names no count since v1.2.6 (the stats strip carries it).
  const about = seed.home.sections.about.prose;
  assert.doesNotMatch(about.ru + about.en, /два инструмента|two tools/);
  // English as it is written: one consults FOR a company, and what is one's own is «my».
  assert.ok(about.en.includes('I occasionally [consult](/en/consulting) for companies on product and e-commerce, mostly in Central Asia.'));
  // v4.15.5 (the editorial review): no «любые рынки» — the region, and the clients on /consulting.
  assert.ok(about.ru.includes('Иногда [консультирую](/consulting) компании по продукту и электронной коммерции, преимущественно в Центральной Азии.'));
  assert.equal(seed.home.sections.projects.title.en, 'My projects');
  assert.equal(seed.home.stats[3].unit.en, 'projects of my own');
  for (const f of ['index.html', 'en/index.html']) assert.doesNotMatch(read(f), /два инструмента|two tools/, f);
  // «Since 2022» is a fact of the channel panel's meta line now — after the counter — and no
  // longer the tail of its prose; the prose promises no number of posts a week.
  const ch = seed.notes.channel;
  assert.deepEqual(ch.since, { ru: 'пишу с 2022 года', en: 'writing since 2022' });
  assert.doesNotMatch(ch.prose.ru + ch.prose.en, /2022|1–2/);
  const talk = seed.notes.external.find((x) => x.href === 'https://youtu.be/BthlUR9eO1M');
  assert.equal(talk.tag, undefined);
  assert.match(feedItemHtml({ kind: 'external', item: talk }, 'ru'), /<p class="v4-note-meta">Click Data MeetUp \/ Product Edition · YouTube · 3 600\+ просмотров<\/p>/);
});

// What a visitor reads as an offer of angel money or advisory. «crowd-investing
// platform brainbox.vc» (a video title in the feed) is a subject, not an offer.
const PROMISE = /angel|ангел|advis|эдвайз|инвестор|investor|вкладыва|invest capital|#angel/i;

test('pages promise no angel investing or advisory (v1.2.8)', () => {
  for (const f of ['collaborate.html', 'en/collaborate.html', 'consulting.html', 'en/consulting.html', 'index.html', 'en/index.html', 'uses.html', 'en/uses.html', 'llms.txt']) {
    // «CHANGELOG» (the build mark's address) holds the letters «angel».
    assert.doesNotMatch(read(f).replace(/crowd-invest\w*|крауд-инвест\w*|CHANGELOG/gi, ''), PROMISE, f);
  }
  assert.doesNotMatch(JSON.stringify(seed.consulting), PROMISE);
  assert.doesNotMatch(JSON.stringify(seed.home), PROMISE);
});

test('/consulting without #angel: sections in page order and unnumbered, menu points at real sections', () => {
  assert.deepEqual(Object.keys(seed.consulting.sections), ['about', 'consulting', 'work', 'contact']);
  for (const f of ['consulting.html', 'en/consulting.html']) {
    const page = read(f);
    const ids = [...page.matchAll(/<section id="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids, ['about', 'consulting', 'work', 'contact'], f);
    // #strategy (llms.txt, old links) is the third tier's card since v4.6.0.
    assert.match(page, /<article id="strategy" class="v4-product">/, f);
    for (const [, id] of page.matchAll(/<a href="#([^"]+)"/g)) assert.ok(id === 'main' || ids.includes(id), `${f}: #${id}`);
    assert.doesNotMatch(page, /v4-section-num/, f);
  }
});

test('/consulting meta and share card: the phrase without the FinTech tail, the share title is the page title', () => {
  const c = seed.consulting;
  for (const lang of ['ru', 'en']) {
    const desc = PHRASE[lang].replace(/; (финтех — вне Узбекистана|fintech outside Uzbekistan)\.$/, lang === 'en' ? '. Formats and pricing.' : '. Форматы и цены.');
    assert.equal(c.meta.description[lang], desc);
    assert.equal(c.share.description[lang], desc);
    assert.equal(c.share.title[lang], c.meta.title[lang]);
    assert.doesNotMatch(desc, /fintech|финтех/i);
  }
  assert.equal(c.hero.eyebrow.ru, 'Консалтинг · Стратегия');
  assert.equal(c.hero.eyebrow.en, 'Consulting · Strategy');
  for (const f of ['consulting.html', 'en/consulting.html']) {
    const lang = f.startsWith('en/') ? 'en' : 'ru';
    const page = read(f);
    for (const [k, v] of [['meta.description', c.meta.description], ['share.title', c.share.title], ['share.description', c.share.description]]) {
      for (const m of page.matchAll(new RegExp(`data-cms-content="${k.replace('.', '\\.')}" content="([^"]*)"`, 'g'))) assert.equal(m[1], v[lang], `${f} ${k}`);
    }
  }
});

// v4.10.4: TofsDevOps checks every address in llms.txt — Markdown links and bare ones alike — and
// reported «1 ссылка не открывается»: «https://s.morgunov.tech/notes/topics/<topic>», a pattern
// written as an address. An address in the file is one a reader (or an assistant) can open.
test('llms.txt: every address is a real one — no pattern, no placeholder inside a URL', () => {
  const text = read('llms.txt');
  const urls = text.match(/https?:\/\/[^\s<>()[\]"'`]+/g) || [];
  assert.ok(urls.length > 50, 'the file is full of links');
  for (const u of urls) assert.doesNotMatch(u, /[{}]/, u);
  assert.doesNotMatch(text, /https?:\/\/[^\s)]*</, 'no «<placeholder>» inside an address');
});
