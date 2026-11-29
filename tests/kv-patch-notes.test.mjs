// scripts/kv-patch-notes.mjs — corrections to notes that live only in KV. The
// script writes production, so its rule is: a correction lands exactly where
// the patch names it, or the note is not written at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPatch, indexRow } from '../scripts/kv-patch-notes.mjs';
import { indexEntry } from '../functions/_lib/articles.js';

const note = () => ({
  slug: 'casio-f91w',
  status: 'published',
  date: '2023-06-06',
  rev: 4,
  title: { ru: 'Casio F91 — как создать продукт вне времени', en: 'Casio F91: how to make a timeless product' },
  excerpt: { ru: 'Часы Casio F91W: что в них такого.', en: 'The Casio F91W watch.' },
  body: { ru: '<p>Выросла до 20 000 точек. И ещё раз до 20 000 точек.</p><p>Опечатка тут: превет.</p>', en: '<p>Hello.</p>' },
  meta: { title: { ru: 'Casio F91 — как создать продукт вне времени', en: '' }, description: { ru: 'Своё описание', en: '' } },
  share: { title: { ru: 'Другой заголовок для карточки', en: '' }, description: { ru: '', en: '' }, image: { ru: '', en: '' } },
  tags: ['tech-history', 'Tech-History', 'not a slug'],
  cover: { src: '/assets/articles/x.jpg', alt: { ru: '', en: '' } },
  updatedAt: '2026-11-01T00:00:00.000Z',
});

test('a correction lands in the named field; a title is repeated in the copies that still hold it', () => {
  const src = note();
  const { doc, log, ok } = applyPatch(src, [
    { field: 'title.ru', from: 'Casio F91 —', to: 'Casio F91W —' },
    { field: 'body.ru', from: 'превет', to: 'привет' },
  ]);
  assert.ok(ok);
  assert.deepEqual(log.map((x) => x.status), ['applied', 'applied']);
  assert.equal(doc.title.ru, 'Casio F91W — как создать продукт вне времени');
  assert.equal(doc.meta.title.ru, 'Casio F91W — как создать продукт вне времени', 'meta.title held the old title');
  assert.equal(doc.share.title.ru, 'Другой заголовок для карточки', 'a share title of its own is left alone');
  assert.match(doc.body.ru, /привет\./);
  assert.equal(src.title.ru, 'Casio F91 — как создать продукт вне времени', 'the input doc is not mutated');
});

test('the cover is a field too: its address and its alt text per language', () => {
  const src = note();
  src.cover.alt.ru = 'Ключ между телефоном и ноутбуком';
  const { doc, ok } = applyPatch(src, [
    { field: 'cover.src', from: '/assets/articles/x.jpg', to: '/images/notes/y.webp' },
    { field: 'cover.alt.ru', from: 'между телефоном и ноутбуком', to: 'на связке ключей' },
  ]);
  assert.ok(ok);
  assert.equal(doc.cover.src, '/images/notes/y.webp');
  assert.equal(doc.cover.alt.ru, 'Ключ на связке ключей');
  assert.equal(applyPatch(note(), [{ field: 'cover.alt', from: 'a', to: 'b' }]).log[0].status, 'bad-field');
});

test('a quote that is missing or occurs twice stops the whole note', () => {
  const twice = applyPatch(note(), [{ field: 'body.ru', from: '20 000 точек', to: '20 000 точек' }]);
  assert.equal(twice.ok, false);
  assert.deepEqual([twice.log[0].status, twice.log[0].found], ['ambiguous', 2]);
  // Said on purpose: both places.
  const both = applyPatch(note(), [{ field: 'body.ru', from: '20 000 точек', to: '20 000 точек', count: 2 }]);
  assert.ok(both.ok);
  assert.equal(both.doc.body.ru.split('20 000').length - 1, 2);

  const missing = applyPatch(note(), [{ field: 'body.ru', from: 'нет такого текста', to: 'x' }]);
  assert.equal(missing.ok, false);
  assert.equal(missing.log[0].status, 'not-found');
  assert.equal(applyPatch(note(), [{ field: 'tags.ru', from: 'a', to: 'b' }]).log[0].status, 'bad-field');
  assert.equal(applyPatch(note(), [{ field: 'body.en', from: 'Hello', to: 'Hi' }]).ok, true);
});

test('an entry that could not be applied exactly once is refused: an empty «to», a «to» that holds its «from»', () => {
  // A second run must change nothing. «b» → «bc» would be applied again on every run; a deletion
  // («to» empty) could not be told from a quote that never stood in the note.
  for (const e of [
    { field: 'body.ru', from: 'превет', to: 'превет!' },
    { field: 'body.ru', from: ' Опечатка тут: превет.', to: '' },
    { field: 'body.ru', from: '', to: 'x' },
    { field: 'body.ru', from: 'превет' },
  ]) {
    const r = applyPatch(note(), [e]);
    assert.equal(r.ok, false, JSON.stringify(e));
    assert.equal(r.log[0].status, 'bad-entry');
    assert.deepEqual(r.doc, note(), 'nothing is changed');
  }
  // A deletion is written with a word of context kept on a side.
  const cut = applyPatch(note(), [{ field: 'body.ru', from: 'точек. И ещё раз до 20 000 точек.', to: 'точек.' }]);
  assert.ok(cut.ok);
  assert.equal(cut.doc.body.ru, '<p>Выросла до 20 000 точек.</p><p>Опечатка тут: превет.</p>');
  assert.equal(applyPatch(cut.doc, [{ field: 'body.ru', from: 'точек. И ещё раз до 20 000 точек.', to: 'точек.' }]).log[0].status, 'already');
});

test('a second run changes nothing', () => {
  const entries = [{ field: 'body.ru', from: 'превет', to: 'привет' }];
  const first = applyPatch(note(), entries);
  const second = applyPatch(first.doc, entries);
  assert.ok(second.ok);
  assert.equal(second.log[0].status, 'already');
  assert.deepEqual(second.doc, first.doc);
});

test('the index row is the one an /admin Save writes', () => {
  const doc = note();
  assert.deepEqual(indexRow(doc), indexEntry(doc));
  assert.deepEqual(indexRow(doc).tags, ['tech-history']);
});

// v4.10.4: a note's <title> and meta description — what search shows — get an override of their
// own without touching the headline or the excerpt. `from` is what the page shows now: the stored
// override, or the title / excerpt it falls back to.
test('meta.title / meta.description: a whole-value override, from what the page shows now', () => {
  const src = note();
  const long = 'Airalo — как сингапурский инкубатор Antler помог создать крупнейший маркетплейс eSIM';
  src.title.en = long;
  const { doc, log, ok } = applyPatch(src, [
    { field: 'meta.title.ru', from: 'Casio F91 — как создать продукт вне времени', to: 'Casio F91: продукт вне времени' },
    { field: 'meta.title.en', from: long, to: 'Airalo: how Antler helped create the largest eSIM marketplace' },
    { field: 'meta.description.en', from: 'The Casio F91W watch.', to: 'The Casio F91W, a watch out of time.' },
  ]);
  assert.ok(ok, JSON.stringify(log));
  assert.equal(doc.meta.title.ru, 'Casio F91: продукт вне времени', 'the stored override is replaced');
  assert.equal(doc.meta.title.en, 'Airalo: how Antler helped create the largest eSIM marketplace', 'no override: the title was what showed');
  assert.equal(doc.meta.description.en, 'The Casio F91W, a watch out of time.', 'no override: the excerpt was what showed');
  assert.equal(doc.title.en, long, 'the headline stays');
  assert.equal(doc.excerpt.en, 'The Casio F91W watch.', 'the excerpt stays');
  assert.equal(doc.meta.description.ru, 'Своё описание', 'the other language is untouched');
  // A quote that is not what the page shows stops the note; a second run changes nothing.
  assert.equal(applyPatch(src, [{ field: 'meta.title.ru', from: 'Casio F91 —', to: 'x' }]).ok, false);
  const again = applyPatch(doc, [{ field: 'meta.title.en', from: long, to: 'Airalo: how Antler helped create the largest eSIM marketplace' }]);
  assert.deepEqual(again.log.map((x) => x.status), ['already']);
  // A note with no meta at all gets one.
  const bare = note();
  delete bare.meta;
  const r = applyPatch(bare, [{ field: 'meta.description.ru', from: 'Часы Casio F91W: что в них такого.', to: 'Часы Casio F91W и почему их носят.' }]);
  assert.ok(r.ok);
  assert.deepEqual(r.doc.meta.description, { ru: 'Часы Casio F91W и почему их носят.', en: '' });
});

test('tags: a topic is added once, as a slug, and a note keeps at most five', () => {
  const src = note();
  src.tags = ['tech-history'];
  const { doc, log, ok } = applyPatch(src, [{ field: 'tags', add: 'Essays' }]);
  assert.ok(ok);
  assert.deepEqual(doc.tags, ['tech-history', 'essays']);
  assert.deepEqual(indexRow(doc).tags, ['tech-history', 'essays'], 'the feed row carries it');
  assert.deepEqual(applyPatch(doc, [{ field: 'tags', add: 'essays' }]).log.map((x) => x.status), ['already']);
  assert.equal(applyPatch(src, [{ field: 'tags', add: 'not a slug' }]).ok, false);
  const full = note();
  full.tags = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(applyPatch(full, [{ field: 'tags', add: 'essays' }]).log.map((x) => x.status), ['too-many']);
  const bare = note();
  delete bare.tags;
  assert.deepEqual(applyPatch(bare, [{ field: 'tags', add: 'essays' }]).doc.tags, ['essays']);
  assert.equal(log.length, 1);
});

// 2026-11-29: the two link corrections of 2026-11-27 quoted a Markdown link target, «(https://…)»,
// and the owner's dry run found nothing: a note's body is stored as HTML (`href="…"`), not Markdown.
test('the patch files quote a body as it is stored: HTML, never a Markdown link', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../scripts/patches/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const notes = JSON.parse(readFileSync(new URL(f, dir), 'utf8')).notes || {};
    for (const [slug, entries] of Object.entries(notes)) {
      for (const e of entries.filter((x) => /^body\./.test(x.field))) {
        assert.doesNotMatch(e.from, /\]\(|^\(https?:\/\//, `${f} ${slug} ${e.field}: «${e.from}»`);
      }
    }
  }
});
