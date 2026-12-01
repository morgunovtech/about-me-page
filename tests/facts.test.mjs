// v4.13.0 — the figures the site counts instead of storing (functions/_lib/facts.js),
// the whole product card as a link, and the subscriber ingest that holds a misreading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { facts, factsOf, fillFacts, yearsPhrase, firstYear, HOME_PAGES } from '../functions/_lib/facts.js';
import { renderers, unitFor } from '../functions/_lib/render.js';
import { renderJsonLd } from '../functions/_lib/jsonld.js';
import { holdDrops } from '../functions/_lib/ingest.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const seed = JSON.parse(read('content.seed.json'));
const clone = (o) => JSON.parse(JSON.stringify(o));

test('the years in tech: this year minus the first job (Skyeng, 2017), whole years (owner, 2026-12-01)', () => {
  assert.equal(firstYear(seed.home.sections.career.items, 'period'), 2017);
  assert.equal(facts(seed.home, '2026-12-01').years, 9);
  assert.equal(facts(seed.home, '2026-12-31T23:59:59Z').years, 9);
  assert.equal(facts(seed.home, '2027-01-01').years, 10, 'a new year counts itself');
  // An earlier job, added to the career, moves the start: nothing else to edit.
  const h = clone(seed.home);
  h.sections.career.items.push({ period: { ru: '2015 — 2017', en: '2015 — 2017' } });
  assert.equal(facts(h, '2026-06-01').years, 11);
  assert.equal(facts(null).years, null);
});

test('the projects: the rows of «Ранние проекты» plus the cards of «Свои проекты»', () => {
  const S = seed.home.sections;
  const f = facts(seed.home, '2026-12-01');
  assert.equal(f.projects, S.ventures.items.length + S.products.items.length);
  assert.equal(f.projects, 8);
  assert.equal(f.live, S.products.items.length);
  assert.equal(f.since, 2009);
  const h = clone(seed.home);
  h.sections.products.items.push({ name: 'New' });
  assert.equal(facts(h).projects, 9);
  assert.equal(facts(h).live, 5);
});

test('the stats strip shows the counted figures; the editor has no leaf for them', () => {
  const h = clone(seed.home);
  h._now = '2026-12-01';
  for (const lang of ['ru', 'en']) {
    const html = renderers.stats(h, lang, false);
    const values = [...html.matchAll(/<div class="v4-stat-value"[^>]*>([^<]*)<\/div>/g)].map((m) => m[1]);
    assert.deepEqual([values[0], values[3]], ['9', '8'], lang);
    assert.match(html, lang === 'en' ? /since 2009 · 1 sold · 4 live/ : /с 2009 · 1 продан · 4 работают/, lang);
    assert.doesNotMatch(html, /\{(years|projects|since|live)\}/, `${lang}: no placeholder reaches the page`);
  }
  const edit = renderers.stats(h, 'ru', true);
  assert.doesNotMatch(edit, /data-cms-text="stats\.(0|3)\.value"/, 'a counted number is not typed');
  assert.match(edit, /data-cms-text="stats\.3\.aside">с \{since\} · 1 продан · \{live\} работают</, 'the editor shows the placeholders');
  // A doc without a kind (a stat the owner adds) keeps its typed value.
  const plain = { stats: [{ value: { ru: '3' }, unit: { ru: 'рынка' }, aside: { ru: 'RU' } }] };
  assert.match(renderers.stats(plain, 'ru', true), /data-cms-text="stats\.0\.value">3</);
});

test('the counted units decline in Russian; English passes through', () => {
  const cases = [[1, 'год в IT', 'свой проект'], [3, 'года в IT', 'своих проекта'], [9, 'лет в IT', 'своих проектов'], [21, 'год в IT', 'свой проект'], [11, 'лет в IT', 'своих проектов']];
  for (const [n, years, projects] of cases) {
    assert.equal(unitFor('лет в IT', 'ru', n), years, `${n}`);
    assert.equal(unitFor('своих проектов', 'ru', n), projects, `${n}`);
  }
  assert.equal(unitFor('лет в' + String.fromCharCode(0xa0) + 'IT', 'ru', 22), 'года в' + String.fromCharCode(0xa0) + 'IT', 'a no-break space survives');
  assert.equal(unitFor('years in tech', 'en', 1), 'years in tech');
  assert.equal(unitFor('рынка', 'ru', 5), 'рынка', 'a word it does not know stays');
});

test('{years} and the other placeholders: the number with its noun, everywhere the site names them', () => {
  const f = facts(seed.home, '2026-12-01');
  assert.equal(yearsPhrase(9, 'ru'), '9 лет');
  assert.equal(yearsPhrase(22, 'ru'), '22 года');
  assert.equal(yearsPhrase(1, 'en'), '1 year');
  assert.equal(fillFacts('{years} в IT · {projects} · с {since} · {live}', f, 'ru'), '9 лет в IT · 8 · с 2009 · 4');
  assert.equal(fillFacts('{unknown} {years}', { years: null }, 'en'), '{unknown} {years}', 'no figure → the text stays');
  // The Person JSON-LD, /consulting's lead and llms.txt carry the placeholder, never a typed number.
  assert.match(seed.home.seo.personDescription.ru, /\{years\} в IT/);
  assert.match(seed.consulting.sections.about.prose.en, /^\{years\} in product/);
  assert.match(read('llms.txt'), /\{years\} in tech/);
  const h = clone(seed.home);
  h._now = '2026-12-01';
  const person = JSON.parse(renderJsonLd(h, 'ru'))['@graph'].find((n) => n['@type'] === 'Person');
  assert.match(person.description, /9 лет в IT/);
  const c = clone(seed.consulting);
  c._home = seed.home;
  c._now = '2026-12-01';
  assert.match(renderers.collabAbout(c, 'en'), /<p>9 years in product/);
  assert.match(renderers.collabAbout(c, 'en', true), /<p>\{years\} in product/, 'the editor keeps the placeholder');
  assert.deepEqual([...HOME_PAGES], ['consulting', 'privacy']);
  assert.match(read('functions/llms.txt.js'), /fillFacts\(text, facts\(doc\), 'en'\)/);
});

test('the static twins are counted on the date of their release, not on the day CI runs', () => {
  const src = read('scripts/render-static.mjs');
  assert.match(src, /doc\._now = RELEASED;/);
  const top = read('CHANGELOG.md').split('\n').find((l) => /^- v\d+\.\d+\.\d+/.test(l));
  const year = Number(/\((\d{4})-\d{2}-\d{2}\)/.exec(top)[1]);
  for (const f of ['index.html', 'en/index.html']) {
    assert.match(read(f), new RegExp(`<a class="v4-stat-link" href="#career"><div class="v4-stat-value">${year - 2017}</div>`), f);
  }
  assert.match(read('consulting.html'), new RegExp(`<p>${year - 2017} (лет|года|год) в продукте`));
});

test('a product card is one link: the name reaches over the card, the version stays its own link', () => {
  for (const lang of ['ru', 'en']) {
    const html = renderers.products(seed.home, lang, false);
    const cards = html.split('<article ').slice(1);
    assert.equal(cards.length, seed.home.sections.products.items.length);
    for (const c of cards) {
      assert.match(c, /^class="v4-product v4-product--link"/, lang);
      assert.equal((c.match(/<h3 class="v4-product-name"><a /g) || []).length, 1, lang);
    }
  }
  assert.doesNotMatch(renderers.products(seed.home, 'ru', true), /v4-product--link/, 'the editor keeps a plain card');
  const css = read('styles.css');
  assert.match(css, /\.v4-product--link \.v4-product-name a::after \{\s*content: '';\s*position: absolute;\s*inset: 0;/);
  assert.match(css, /\.v4-product--link \.v4-product-meta a \{\s*position: relative;\s*z-index: 1;/);
  assert.match(css, /\.v4-product--link \.v4-product-name a:focus-visible::after \{\s*outline: 2px solid var\(--v4-orange\);/);
  assert.doesNotMatch(css, /\.v4-product(--link)?:hover/, 'the card itself answers nothing');
});

test('the subscriber ingest holds a channel that lost half its audience until the next push confirms it', () => {
  const prev = { telegram: 1153, youtube: 126, linkedin: 5033, instagram: 181 };
  // A misreading: LinkedIn 0, the others as before → the page keeps 5033.
  let rec = { telegram: 1155, youtube: 126, linkedin: 0, instagram: 181 };
  assert.deepEqual(holdDrops(rec, prev), { linkedin: 0 });
  assert.equal(rec.linkedin, 5033);
  // The next push brings 0 again → a real drop, in it goes.
  const stored = { ...rec, held: { linkedin: 0 } };
  rec = { telegram: 1156, youtube: 126, linkedin: 0, instagram: 181 };
  assert.equal(holdDrops(rec, stored), null);
  assert.equal(rec.linkedin, 0);
  // A different low number does not confirm the held one.
  rec = { telegram: 1156, youtube: 126, linkedin: 2000, instagram: 181 };
  assert.deepEqual(holdDrops(rec, { ...prev, held: { linkedin: 0 } }), { linkedin: 2000 });
  // Ordinary moves, a first push, a channel the record lacks: nothing held.
  rec = { telegram: 1000, youtube: 70, linkedin: 4000 };
  assert.equal(holdDrops(rec, prev), null);
  assert.equal(holdDrops({ telegram: 1 }, null), null);
  assert.match(read('functions/api/ingest/subscribers.js'), /const held = holdDrops\(record, prev\);/);
});

test('factsOf: a page that shows the homepage reads the home doc; the homepage reads itself', () => {
  assert.equal(factsOf({ _home: seed.home, _now: '2026-12-01' }).years, 9);
  assert.equal(factsOf({ ...clone(seed.home), _now: '2030-01-01' }).years, 13);
  assert.equal(factsOf(clone(seed.consulting)).years, null, 'no home doc, no figure — the placeholder stays');
});
