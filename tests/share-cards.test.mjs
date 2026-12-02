// The share cards' addresses carry the hash of their bytes (v4.15.3): a new card
// is a new URL, so Telegram and LinkedIn fetch it again when they re-read a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { CARD_HASHES, cardUrl, stampCards } from '../functions/_lib/share-cards.js';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const sha8 = (f) => createHash('sha1').update(readFileSync(new URL(f, root))).digest('hex').slice(0, 8);

test('CARD_HASHES names every card in images/ with the first 8 hex of its sha1', () => {
  const files = readdirSync(new URL('images/', root)).filter((f) => /^og-card-[a-z0-9-]+\.png$/.test(f)).sort();
  assert.deepEqual(Object.keys(CARD_HASHES).sort(), files, 'run python3 scripts/version-stamp.py');
  for (const f of files) assert.equal(CARD_HASHES[f], sha8('images/' + f), `${f}: run python3 scripts/version-stamp.py`);
});

test('cardUrl: a card gets its hash, an old hash is replaced, anything else is left alone', () => {
  const h = CARD_HASHES['og-card-ru.png'];
  assert.equal(cardUrl('/images/og-card-ru.png'), `/images/og-card-ru.png?v=${h}`);
  assert.equal(cardUrl('https://s.morgunov.tech/images/og-card-ru.png?v=00000000'), `https://s.morgunov.tech/images/og-card-ru.png?v=${h}`);
  assert.equal(cardUrl('https://s.morgunov.tech/images/og-card-nope.png'), 'https://s.morgunov.tech/images/og-card-nope.png');
  assert.equal(cardUrl('/assets/cover.webp'), '/assets/cover.webp');
  assert.equal(cardUrl(''), '');
  assert.equal(cardUrl(null), null);
  assert.equal(stampCards('a /images/og-card-en.png b'), `a /images/og-card-en.png?v=${CARD_HASHES['og-card-en.png']} b`);
});

test('every page names its card with the current hash (og:image and twitter:image)', () => {
  const pages = ['index.html', 'consulting.html', 'collaborate.html', 'uses.html', 'privacy.html', 'thanks.html',
    'social-tracker.html', 'tofsdevops.html'].flatMap((p) => [p, 'en/' + p]).concat(['uz/privacy.html']);
  for (const p of pages) {
    const html = read(p);
    const tags = [...html.matchAll(/<meta (?:property="og:image"|name="twitter:image")[^>]*content="([^"]*)"/g)].map((m) => m[1]);
    assert.equal(tags.length, 2, p);
    for (const url of tags) {
      const m = url.match(/^https:\/\/s\.morgunov\.tech\/images\/(og-card-[a-z0-9-]+\.png)\?v=([0-9a-f]{8})$/);
      assert.ok(m, `${p}: ${url}`);
      assert.equal(m[2], CARD_HASHES[m[1]], `${p}: ${m[1]} carries an old hash — run python3 scripts/version-stamp.py`);
    }
  }
  // /uz/privacy shows the English card (Latin script) with the English card's hash.
  assert.match(read('uz/privacy.html'), new RegExp(`og-card-privacy-en\\.png\\?v=${CARD_HASHES['og-card-privacy-en.png']}`));
});

test('the docs keep the plain name: the hash is the render\'s, not the content\'s', () => {
  const seed = JSON.parse(read('content.seed.json'));
  for (const page of ['home', 'consulting', 'collaborate', 'uses', 'privacy']) {
    for (const lang of ['ru', 'en']) assert.doesNotMatch(String(seed[page].share.image[lang]), /\?v=/, `${page}.share.image.${lang}`);
  }
});
