// v4.17.0 — reading time of an own note: in the feed's date column («6 мин») and
// the article byline («6 мин чтения»), from the index row the Worker writes on a
// Save (and kv-reindex-notes.mjs for the notes saved before it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { WPM, readableText, wordCount, readingMinutes, readingOf, readingLabel } from '../functions/_lib/reading-time.js';
import { indexEntry } from '../functions/_lib/articles.js';
import { readingHtml, feedItemHtml } from '../functions/_lib/notes-feed.js';
import { indexRow } from '../scripts/kv-patch-notes.mjs';
import { reindex } from '../scripts/kv-reindex-notes.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const words = (n, w = 'слово') => Array.from({ length: n }, () => w).join(' ');
const P = (t) => `<p>${t}</p>`;

test('the readable text: tags, link addresses, code, pictures and the service footer are not read', () => {
  const body = P('Первый <a href="https://example.com/a-very-long-path">абзац</a> текста') + '\n'
    + '<pre><code>const x = 1; const y = 2;</code></pre>'
    + '<figure><img src="/a.png" alt="картинка" /><figcaption>подпись к картинке</figcaption></figure>'
    + P('Ещё&nbsp;два https://t.me/raschet7/1 слова') + '\n<hr />\n'
    + '<p><em>Впервые опубликовано в моём Telegram-канале: <a href="https://t.me/raschet7/1">t.me/raschet7/1</a>.</em><br />\n<em>Обложка: автор.</em></p>';
  assert.equal(readableText(body), 'Первый абзац текста Ещё два слова');
  assert.equal(wordCount(readableText(body)), 6);
  // The footer is cut only at the end: an italic paragraph in the middle is text.
  assert.equal(wordCount(readableText(P('<em>курсив в середине</em>') + P('конец'))), 4);
  // A stray markdown link reads as its words.
  assert.equal(readableText('[два слова](https://example.com)'), '[два слова]');
  // Numeric entities and the no-break and thin spaces split words as a space does.
  assert.equal(wordCount(readableText('раз два три четыре&#160;пять&#x2009;шесть')), 6);
});

test('a word has a letter or a digit: dashes and bullets are not words, hyphenated words are one', () => {
  assert.equal(wordCount('— · * e-com 18-летний 2026'), 3);
  assert.equal(wordCount(''), 0);
  assert.equal(wordCount('   '), 0);
  assert.equal(wordCount('Ёлка ёж Ўзбекистон ğ'), 4);
});

test('minutes: words over 200 a minute in Russian and 230 in English, rounded up, at least one', () => {
  assert.deepEqual(WPM, { ru: 200, en: 230 });
  assert.equal(readingMinutes(P('одно'), 'ru'), 1);
  assert.equal(readingMinutes(P(words(200)), 'ru'), 1);
  assert.equal(readingMinutes(P(words(201)), 'ru'), 2);
  assert.equal(readingMinutes(P(words(230, 'word')), 'en'), 1);
  assert.equal(readingMinutes(P(words(231, 'word')), 'en'), 2);
  assert.equal(readingMinutes(P(words(1200)), 'ru'), 6);
  // Nothing to read: no time at all, never «0 мин».
  assert.equal(readingMinutes('', 'ru'), null);
  assert.equal(readingMinutes(undefined, 'en'), null);
  assert.equal(readingMinutes('<figure><img src="/a.png" /></figure>', 'ru'), null);
});

test('both languages of a note; English only when the note is translated', () => {
  const doc = { title: { ru: 'Заголовок', en: 'Title' }, body: { ru: P(words(450)), en: P(words(450, 'word')) } };
  assert.deepEqual(readingOf(doc), { ru: 3, en: 2 });
  assert.deepEqual(readingOf({ ...doc, title: { ru: 'Заголовок', en: '' } }), { ru: 3, en: null });
  assert.deepEqual(readingOf({ ...doc, body: { ru: P('a'), en: '  ' } }), { ru: 1, en: null });
  assert.deepEqual(readingOf({}), { ru: null, en: null });
  assert.deepEqual(readingOf(null), { ru: null, en: null });
});

test('labels: the number and its word never part; the byline says what the number is', () => {
  assert.equal(readingLabel(6, 'ru'), '6 мин');
  assert.equal(readingLabel(6, 'en'), '6 min');
  assert.equal(readingLabel(6, 'ru', true), '6 мин чтения');
  assert.equal(readingLabel(1, 'en', true), '1 min read');
  for (const bad of [0, -1, null, undefined, 'x', NaN]) assert.equal(readingLabel(bad, 'ru'), '', String(bad));
});

test('the index row carries the minutes; the KV scripts write the Worker\'s own row', () => {
  const doc = { slug: 's', title: { ru: 'З', en: '' }, body: { ru: P(words(201)) }, status: 'published', updatedAt: '2026-12-04T00:00:00.000Z' };
  assert.deepEqual(indexEntry(doc).readingMinutes, { ru: 2, en: null });
  assert.deepEqual(indexRow(doc), indexEntry(doc));
  // A row saved before v4.17.0 gets its minutes; a row already right is left alone; a row
  // whose doc is gone is kept and reported, never dropped (deleting is another script's job).
  const fresh = indexEntry(doc);
  const old = { ...fresh };
  delete old.readingMinutes;
  const r = reindex([old, fresh, { slug: 'gone' }], { s: doc });
  assert.deepEqual(r.index[0], fresh);
  assert.equal(r.index[1], fresh);
  assert.deepEqual(r.index[2], { slug: 'gone' });
  assert.deepEqual(r.changes.map((c) => c.slug), ['s']);
  assert.deepEqual(r.missing, ['gone']);
});

test('the feed: the minutes in the date column, in the line\'s own face, only for an own note with a time', () => {
  assert.equal(readingHtml({ readingMinutes: { ru: 6, en: 5 } }, 'ru'),
    '<span class="v4-note-read"><span class="v4-note-sep" aria-hidden="true"> · </span>6&nbsp;мин</span>');
  assert.match(readingHtml({ readingMinutes: { ru: 6, en: 5 } }, 'en'), /5&nbsp;min<\/span>$/);
  assert.equal(readingHtml({ readingMinutes: { ru: 6, en: null } }, 'en'), '');
  assert.equal(readingHtml({}, 'ru'), '');
  const note = { kind: 'note', item: { slug: 'n', date: '2026-01-02', title: { ru: 'З', en: '' }, excerpt: { ru: 'о', en: '' }, readingMinutes: { ru: 3, en: null } } };
  const html = feedItemHtml(note, 'ru');
  assert.match(html, /<div class="v4-note-head">[\s\S]*<\/time><span class="v4-note-read">[\s\S]*3&nbsp;мин<\/span><\/div>/);
  const ext = feedItemHtml({ kind: 'external', date: '2026-01-02', item: { href: 'https://vc.ru/x', date: '2026-01-02', title: { ru: 'В', en: 'E' } } }, 'ru');
  assert.doesNotMatch(ext, /v4-note-read/);
  // Not mono: the label column is mono, the minutes are the line's sans, 14px, muted.
  const css = read('styles.css');
  const rule = css.match(/\n\.v4-note-read \{[^}]*\}/)[0];
  assert.match(rule, /font-size: 14px;[\s\S]*color: var\(--v4-muted\);/);
  assert.doesNotMatch(rule, /font-family|mono/);
  // On a phone the date column folds into one line: «4 дек. 2026 · 6 мин».
  assert.match(css, /\.v4-note-read,\s*\.v4-note-sep \{\s*display: inline;\s*\}/);
});

test('the byline: «6 мин чтения» after the date, a no-break space inside', () => {
  const shell = read('functions/_lib/article-template.js');
  assert.match(shell, /<span data-cms-html="_dateHtml"><\/span><span data-cms-html="_readingHtml"><\/span><span data-cms-html="_topicsHtml"><\/span>/);
  const ra = read('functions/_lib/render-article.js');
  assert.match(ra, /const minutes = readingMinutes\(pick\(doc\.body, lang\), lang\);/);
  assert.match(ra, /doc\._readingHtml = minutes \? '&nbsp;· ' \+ nbsp\(escapeHtml\(readingLabel\(minutes, lang, true\)\)\) : '';/);
});

test('hostile bodies: a long italic paragraph mid-note is fast, an out-of-range entity is no error', () => {
  const poem = '<p>' + Array.from({ length: 40 }, (_, i) => `<em>строка ${i}</em>`).join('<br>') + '</p>';
  const t = Date.now();
  assert.equal(wordCount(readableText(poem + P('конец'))), 81);
  assert.ok(Date.now() - t < 200, 'no backtracking');
  assert.equal(wordCount(readableText(poem)), 0, 'a trailing italic paragraph is still the footer');
  for (const e of ['&#99999999;', '&#x110000;', '&#xFFFFFFFFF;']) assert.equal(readableText(`раз ${e} два`), 'раз два', e);
});
