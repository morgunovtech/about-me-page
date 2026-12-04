// v4.17.0 — the editorial cleanup of /notes: the «Избранное / Selected writing»
// list, the topic «Выступления и интервью», and the guard of kv-delete-notes.mjs
// that refuses to delete a note something still links to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { featuredHtml, topicsOf, buildFeed } from '../functions/_lib/notes-feed.js';
import { notesIndexHtml } from '../functions/_lib/article-template.js';
import { linksTo, strings } from '../scripts/kv-delete-notes.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const seed = JSON.parse(read('content.seed.json'));
const notesDoc = seed.notes;
const A = (slug, en = 'T ' + slug) => ({ slug, date: '2026-01-01', status: 'published', title: { ru: 'З ' + slug, en }, excerpt: { ru: 'о', en: en ? 'about' : '' } });
const DELETED = ['macos-apps', 'telegram-shortcuts', 'selectavision', 'better-gpt-answers', 'chatgpt-instructions', 'test', 'test2'];

test('the seed names eight selected notes, each once, none of them deleted', () => {
  assert.deepEqual(notesDoc.featured, ['korzinka-go-launch', 'market-understanding', 'two-years-lessons', 'ecom-to-fintech', 'business-lounges', 'corporate-manipulation', 'swatch-internet-time', 'apple-notes']);
  assert.equal(new Set(notesDoc.featured).size, notesDoc.featured.length);
  for (const s of DELETED) assert.ok(!notesDoc.featured.includes(s), s);
});

test('«Избранное»: the seed\'s order, the feed\'s own rows; a missing, draft or untranslated note is skipped', () => {
  const doc = { featured: ['b', 'missing', 'a', 'b', 'ru-only', 'draft'] };
  const arts = [A('a'), A('b'), A('ru-only', ''), { ...A('draft'), status: 'draft' }];
  const ru = featuredHtml(arts, doc, 'ru');
  assert.match(ru, /^<section class="v4-notes-featured" aria-labelledby="featured-title">\s*<div class="v4-section-head"><h2 class="v4-h2" id="featured-title">Избранное<\/h2><\/div>\s*<ul class="v4-feed">/);
  const hrefs = [...ru.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, ['/notes/b', '/notes/a', '/notes/ru-only']);
  const en = featuredHtml(arts, doc, 'en');
  assert.match(en, /id="featured-title">Selected writing<\/h2>/);
  assert.deepEqual([...en.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/en/notes/b', '/en/notes/a']);
  // Nothing to show — no heading over an empty list.
  assert.equal(featuredHtml([], doc, 'ru'), '');
  assert.equal(featuredHtml(arts, {}, 'ru'), '');
  assert.equal(featuredHtml(arts, { featured: 'a' }, 'ru'), '');
});

test('«Избранное» sits between the title and the topic line, on /notes only', () => {
  const page = notesIndexHtml('ru', '', '{}', 'abc', { intro: 'i', featured: '<section class="v4-notes-featured"></section>', topics: '<nav class="v4-notes-topics"></nav>', channel: '<section class="v4-channel"></section>' });
  const at = (s) => page.indexOf(s);
  assert.ok(at('id="hero-title"') < at('v4-notes-featured'));
  assert.ok(at('v4-notes-featured') < at('<nav class="v4-notes-topics">'));
  assert.ok(at('<nav class="v4-notes-topics">') < at('<section class="v4-channel">'));
  assert.match(read('functions/_lib/render-notes.js'), /featured: topic \? '' : typo\(featuredHtml\(articles, notesDoc, l\), l\),/);
  assert.match(read('styles.css'), /\.v4-notes-featured \{\s*margin: 0 0 48px;\s*\}/);
});

test('«Выступления и интервью»: a topic in both languages, right after the essays', () => {
  const t = topicsOf(notesDoc).find((x) => x.key === 'talks-interviews');
  assert.equal(t.name.ru, 'Выступления и интервью');
  assert.equal(t.name.en, 'Talks & interviews');
  assert.ok(t.intro.ru.trim() && t.intro.en.trim());
  assert.deepEqual(topicsOf(notesDoc).slice(0, 2).map((x) => x.key), ['essays', 'talks-interviews']);
  // Its external materials: the talks, the live session and the interview in the press.
  const ext = buildFeed([], notesDoc, 'ru', 'talks-interviews').map((e) => e.item.href);
  assert.equal(ext.length, 5);
  for (const h of ['https://t.me/raschet7/318', 'https://t.me/raschet7/123', 'https://youtu.be/BthlUR9eO1M']) assert.ok(ext.includes(h), h);
  assert.equal(ext.filter((h) => h.includes('spot.uz')).length, 2);
  // The live session on yearly planning is one post: the note keeps the recording, the
  // feed no longer lists it a second time as an external material.
  assert.ok(!notesDoc.external.some((x) => x.href.includes('1aL2xFrcGkU')));
  assert.doesNotMatch(read('llms.txt'), /1aL2xFrcGkU/);
});

test('the delete script refuses while something links to the note: the path and nothing longer', () => {
  assert.ok(linksTo('<a href="/notes/macos-apps">', 'macos-apps'));
  assert.ok(linksTo('<a href="https://s.morgunov.tech/en/notes/macos-apps#top">', 'macos-apps'));
  assert.ok(linksTo('/notes/test', 'test'));
  assert.ok(!linksTo('/notes/test2', 'test'));
  assert.ok(!linksTo('/notes/test-drive', 'test'));
  assert.ok(!linksTo('macos-apps', 'macos-apps'), 'a bare word is not a link');
  assert.ok(!linksTo(undefined, 'x'));
  assert.deepEqual(strings({ a: 'x', b: { c: ['y', 1, null, { d: 'z' }] } }), ['x', 'y', 'z']);
  const src = read('scripts/kv-delete-notes.mjs');
  assert.match(src, /notes\?\.featured/);
  // A dry run by default; the backup is written before the first delete.
  assert.match(src, /const YES = args\.includes\('--yes'\);/);
  assert.ok(src.indexOf('Backed up to') < src.indexOf("wrangler('delete'"));
});

test('nothing on the site links to a deleted note', () => {
  for (const f of ['content.seed.json', 'llms.txt', 'index.html', 'en/index.html', 'collaborate.html', 'en/collaborate.html', 'functions/_lib/render.js']) {
    const text = read(f);
    for (const s of DELETED) assert.ok(!linksTo(text, s), `${f} → ${s}`);
  }
});

test('the KV scripts never back up into the repo; each delete run has its own folder', async () => {
  const { backupBase, ROOT } = await import('../scripts/kv-lib.mjs');
  assert.throws(() => backupBase(['--backup', ROOT]), /inside the repo/);
  assert.throws(() => backupBase(['--backup', ROOT + '/backup-x/new']), /inside the repo/);
  assert.match(backupBase([]), /ClaudeContext\/about-me-page\/backup-\d{4}-\d{2}-\d{2}$/);
  assert.equal(backupBase(['--backup', '/private/tmp/bk']), '/private/tmp/bk');
  const src = read('scripts/kv-delete-notes.mjs');
  assert.match(src, /mkdirSync\(backupDir, \{ mode: 0o700 \}\); \/\/ a new folder/);
  assert.equal((src.match(/mode: 0o600/g) || []).length, 2);
  assert.match(src, /`delete-\$\{new Date\(\)\.toISOString\(\)/);
  // A retry with nothing left still bumps the cache version, and announces no slug.
  const retry = src.slice(src.indexOf('if (!found.length)'), src.indexOf('Who still links'));
  assert.match(retry, /wrangler\('put', VERSION_KEY/);
  assert.doesNotMatch(retry, /pingIndexNow/);
  assert.match(read('scripts/kv-reindex-notes.mjs'), /backupBase\(args\)/);
});
