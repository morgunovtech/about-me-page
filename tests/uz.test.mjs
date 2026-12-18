// v4.12.0 — /uz/privacy: the one page in Uzbek (Latin), a test (owner, 2026-12-01).
// A static page built by scripts/translate-uz.mjs from the Russian twin and the
// translation memory scripts/uz/privacy.json (Tilmoch fills what it lacks). The
// promises: it is that build, nothing Russian is left in what a reader reads, it
// says it is a machine translation, and the three /privacy pages name each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { build, prepare, loadMemory, SRC, OUT } from '../scripts/translate-uz.mjs';
import { apostrophes, plain } from '../kit/v1/tilmoch.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const page = read(OUT);
const CYR = /[\u0400-\u04ff]/;
const OKINA = String.fromCharCode(0x2018);
const TUTUQ = String.fromCharCode(0x2019);

test('uz/privacy.html is the build of privacy.html and the memory — every string translated', () => {
  const r = build(read(SRC), loadMemory());
  assert.equal(r.missing.html.size + r.missing.text.size, 0, 'run: node scripts/translate-uz.mjs --translate');
  assert.equal(r.html, page, 'run: node scripts/translate-uz.mjs --write');
  // The memory keeps only what the page uses.
  const m = JSON.parse(read('scripts/uz/privacy.json'));
  assert.deepEqual(Object.keys(m.html).sort(), [...r.used.html].sort());
  assert.deepEqual(Object.keys(m.text).sort(), [...r.used.text].sort());
});

test('a release needs no new translation: versions are not part of the memory\'s keys (v4.12.1)', () => {
  // Every version on the page — the build mark, the products' versions and their screen-reader
  // labels — bumped: the memory still covers every string.
  const bumped = read(SRC).replace(/\bv(\d+)\.(\d+)(?:\.(\d+))?\b/g, (m, a, b) => `v${a}.${Number(b) + 7}.9`);
  assert.notEqual(bumped, read(SRC));
  const r = build(bumped, loadMemory());
  assert.deepEqual([...r.missing.html, ...r.missing.text], []);
});

test('nothing Russian is left for a reader — but the name of the Russian language in its own menu', () => {
  const text = page
    .replace(/<a [^>]*\slang="ru"[^>]*>[^<]*<\/a>/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const left = [...text.matchAll(/[^<>"]*[\u0400-\u04ff][^<>"]*/g)].map((m) => m[0].trim()).slice(0, 5);
  assert.deepEqual(left, [], 'Cyrillic in the text or an attribute');
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)[1]);
  assert.doesNotMatch(JSON.stringify(ld), CYR, 'JSON-LD');
  assert.doesNotMatch(page, /data-cms-/, 'a static page: no CMS hooks');
});

test('Uzbek apostrophes: o‘ and g‘ with U+2018, the glottal stop with U+2019 — not the 0.6 em wide U+02BB / U+02BC', () => {
  const odd = String.fromCharCode(0x2bb) + String.fromCharCode(0x2bc);
  assert.equal(apostrophes(`ko'rish, o${odd[0]}z, G’arb, ta${odd[1]}lim, ma'lumot, LinkedIn'da`), `ko${OKINA}rish, o${OKINA}z, G${OKINA}arb, ta${TUTUQ}lim, ma${TUTUQ}lumot, LinkedIn${TUTUQ}da`);
  const text = page.replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(text, /[\u02bb\u02bc]/, 'the wide modifier letters');
  assert.doesNotMatch(text, /\p{L}['`]\p{L}/u, 'a typewriter apostrophe inside a word');
  // «2025-yil»: a number and its suffix do not part at the hyphen.
  assert.doesNotMatch(page.split('<main')[1].split('</footer>')[0].replace(/<[^>]+>/g, ' '), /\d-\p{L}/u, 'a breakable hyphen after a number');
  assert.match(page, /2021&#8209;yil/);
  assert.doesNotMatch(text, /[oOgG]\u2019\p{L}/u, 'o‘ and g‘ open, the glottal stop closes');
});

test('the page says what it is: Uzbek, its own address, a machine translation, the Latin faces', () => {
  assert.match(page, /^<!DOCTYPE html>\n<html lang="uz">/);
  assert.match(page, /<body class="v4-page no-transition" data-lang="uz">/);
  assert.match(page, /<link rel="canonical" href="https:\/\/s\.morgunov\.tech\/uz\/privacy" \/>/);
  assert.match(page, /<meta property="og:url" content="https:\/\/s\.morgunov\.tech\/uz\/privacy" \/>/);
  assert.match(page, /<meta property="og:locale" content="uz_UZ" \/>/);
  assert.match(page, /og-card-privacy-en\.png/, 'the share card in Latin script');
  assert.doesNotMatch(page, /plex-(?:sans|mono)-cyr-[^"]*" crossorigin/, 'no Cyrillic faces preloaded');
  // The line under the lead: a machine translation by Tilmoch, and where to report a mistake.
  const hero = page.split('<section class="v4-hero')[1].split('</section>')[0];
  assert.match(hero, /<p class="v4-tagline">[\s\S]*?<\/p>\s*<p class="v4-terms">[^<]*Tilmoch[\s\S]*?<a href="https:\/\/t\.me\/morgunovtech_bot\?start=thanks" target="_blank" rel="noopener noreferrer">Telegram<\/a>[\s\S]*?<\/p>/);
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)[1]);
  const web = ld['@graph'].find((n) => n['@type'] === 'WebPage');
  assert.equal(web.inLanguage, 'uz');
  assert.equal(web.url, 'https://s.morgunov.tech/uz/privacy');
});

test('the three /privacy pages name each other; the menus lead to the Russian pages, «Приватность» here', () => {
  const LINKS = [['ru', '/privacy'], ['en', '/en/privacy'], ['uz', '/uz/privacy'], ['x-default', '/privacy']];
  for (const [f, current] of [['privacy.html', 'ru'], ['en/privacy.html', 'en'], [OUT, 'uz']]) {
    const html = read(f);
    const alts = [...html.matchAll(/<link rel="alternate" hreflang="([a-z-]+)" href="https:\/\/s\.morgunov\.tech([^"]+)" \/>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(alts, LINKS, f);
    const menu = [...html.matchAll(/<a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="(true|false)" href="([^"]+)" hreflang="([a-z]+)" lang="\3">([^<]+)<\/a>/g)]
      .map((m) => [m[3], m[2], m[1] === 'true', m[4]]);
    assert.deepEqual(menu, [
      ['ru', '/privacy', current === 'ru', 'Русский'],
      ['en', '/en/privacy', current === 'en', 'English'],
      ['uz', '/uz/privacy', current === 'uz', `O${OKINA}zbekcha`],
    ], f);
  }
  assert.match(page, /aria-label="UZ — [^"]+">UZ<svg/, 'the toggle names the language');
  const bar = page.split('<div class="v4-bar-mid" id="site-nav">')[1].split('</nav>')[0];
  assert.deepEqual([...bar.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/', '/notes', '/uz/privacy', '/consulting', '/collaborate']);
  assert.match(bar, /<a href="\/uz\/privacy" aria-current="page">/);
  // The notes are Russian: the articles section leads to the topic, and says it is in Russian.
  const articles = page.split('<section id="articles"')[1].split('</section>')[0];
  assert.match(articles, /<div class="v4-more"><a href="\/notes\/topics\/privacy"><span>[^<]+<\/span>/);
});

test('the Uzbek page has the Russian page\'s structure, plus the one line under the lead', () => {
  const skeleton = (html) => [...html.split(/<body[^>]*>/)[1].matchAll(/<(\/?[a-z0-9]+)([^>]*)>/g)]
    .map((m) => m[1] + ((/\sclass="([^"]*)"/.exec(m[2]) || [])[1] ? '.' + /\sclass="([^"]*)"/.exec(m[2])[1] : '') + ((/\sid="([^"]*)"/.exec(m[2]) || [])[1] ? '#' + /\sid="([^"]*)"/.exec(m[2])[1] : ''));
  const uz = skeleton(page);
  const ru = skeleton(prepare(read(SRC)));
  assert.deepEqual(uz, ru);
});

test('the sitemap and llms.txt name /uz/privacy', () => {
  const rn = read('functions/_lib/render-notes.js');
  assert.match(rn, /\{ loc: '\/uz\/privacy', ru: '\/privacy', en: '\/en\/privacy', uz: '\/uz\/privacy'/);
  assert.match(rn, /hreflang="uz" href="\$\{ORIGIN\}\$\{u\.uz\}"/);
  assert.match(read('llms.txt'), /^- Privacy \(UZ, machine translation\): https:\/\/s\.morgunov\.tech\/uz\/privacy$/m);
  // check.sh keeps the build current; version-stamp stamps it with privacy.html.
  assert.match(read('scripts/check.sh'), /node scripts\/translate-uz\.mjs --check/);
  assert.match(read('scripts/version-stamp.py'), /"uz\/privacy\.html"/);
  // The memory is a source file, not a page: scripts/ is never served.
  assert.match(read('functions/_middleware.js'), /'\/scripts\/'/);
});

test('what Tilmoch answers reaches the log as one plain line: no line break, no escape sequence, cut (v4.15.10)', () => {
  const ESC = String.fromCharCode(0x1b);
  const answer = `{"detail":"Out of balance"}\r\n2026-12-03 translate-uz: wrote uz/privacy.html${ESC}[2J${ESC}[31m\u0000\u0007\u007f\u0085\u2028next\u2029\tend\n`;
  const line = plain(answer);
  assert.equal(line, '{"detail":"Out of balance"} 2026-12-03 translate-uz: wrote uz/privacy.html [2J [31m next end');
  assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/, 'a control character is left');
  assert.equal(plain(line), line, 'a second pass changes nothing');
  assert.equal(plain('Ошибка: баланс исчерпан — o‘zbekcha'), 'Ошибка: баланс исчерпан — o‘zbekcha', 'letters of any script stay');
  assert.equal(plain('x'.repeat(1000)).length, 300);
  assert.equal(plain('a\nb'.repeat(400), 500).length, 500);
  assert.equal(plain(undefined), 'undefined');
  assert.equal(plain(402), '402');
  // The sinks: the answer's body and the message of whatever main() caught.
  // The client is the kit's since v4.23.0 (kit/v1/tilmoch.mjs, tests/tilmoch.test.mjs).
  assert.match(read('kit/v1/tilmoch.mjs'), /Tilmoch answered \$\{r\.status\}: \$\{plain\(await r\.text\(\)\)\}/);
  const src = read('scripts/translate-uz.mjs');
  const logged = [...src.matchAll(/console\.(?:error|log)\(([^\n]*\be\.message[^\n]*)/g)];
  assert.equal(logged.length, 2);
  for (const m of logged) assert.match(m[1], /plain\(e\.message/, m[0]);
});
