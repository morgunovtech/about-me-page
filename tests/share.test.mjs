// v4.17.0 — «Поделиться» on a note: the system share sheet, else the clipboard,
// else the address in a field, selected. Rendered hidden (no JS, no button);
// script.js shows it. The block between `share:start` and `share:end` in
// script.js runs here against a stand-in DOM and navigator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { shareHtml } from '../functions/_lib/share.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const SCRIPT = read('script.js');
const BLOCK = SCRIPT.slice(SCRIPT.indexOf('/* share:start'), SCRIPT.indexOf('/* share:end */'));

// A stand-in for the rendered box: what initShare touches and nothing more.
function page(nav) {
  const el = (extra = {}) => ({ hidden: false, textContent: '', ...extra });
  const btn = el({ handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } });
  const status = el();
  const field = el({ hidden: true, value: 'https://s.morgunov.tech/notes/x', focused: false, selected: false, focus() { this.focused = true; }, select() { this.selected = true; } });
  const attrs = { 'data-share-title': 'Заголовок', 'data-share-copied': 'Ссылка скопирована', 'data-share-manual': 'Скопируйте ссылку — она выделена' };
  const box = el({ hidden: true, getAttribute: (k) => attrs[k] ?? null, querySelector: (s) => ({ '[data-share-btn]': btn, '[data-share-status]': status, '[data-share-url]': field }[s] || null) });
  const document = { querySelector: (s) => (s === '[data-share]' ? box : null) };
  new Function('document', 'navigator', BLOCK)(document, nav);
  return { box, btn, status, field, click: () => btn.handlers.click() };
}

test('rendered hidden, a text button (no icon), a polite status line, the canonical address in a hidden field', () => {
  const html = shareHtml('https://s.morgunov.tech/notes/x', 'Про «кавычки» & <теги>', 'ru');
  assert.match(html, /^<div class="v4-article-share" data-share hidden data-share-title="Про «кавычки» &amp; &lt;теги&gt;"/);
  assert.ok(html.includes('<button type="button" class="v4-btn v4-btn--sm" data-share-btn>Поделиться</button>'));
  assert.ok(html.includes('<span class="v4-share-status" role="status" aria-live="polite" data-share-status></span>'));
  assert.ok(html.includes('<input class="v4-share-url" type="text" readonly value="https://s.morgunov.tech/notes/x" aria-label="Ссылка на статью" data-share-url hidden />'));
  assert.doesNotMatch(html, /<svg|<img|↗|→/);
  const en = shareHtml('https://s.morgunov.tech/en/notes/x', 'T', 'en');
  assert.ok(en.includes('data-share-btn>Share</button>') && en.includes('data-share-copied="Link copied"') && en.includes('aria-label="Link to the article"'));
  // Not in the /admin preview; the address is the page's own canonical URL.
  const ra = read('functions/_lib/render-article.js');
  assert.match(ra, /doc\._shareHtml = opts\.preview \? '' : shareHtml\(doc\._url, pick\(doc\.title, lang\), lang\);/);
  assert.match(ra, /doc\._url = ORIGIN \+ \(lang === 'en' \? '\/en' : ''\) \+ '\/notes\/' \+ slug;/);
  assert.match(read('functions/_lib/article-template.js'), /<div data-cms-html="_shareHtml"><\/div>\s*<figure class="v4-article-cover"/);
  // Site-only: the family services do not get it with the chrome.
  assert.ok(SCRIPT.indexOf('/* share:start') > SCRIPT.indexOf('/* site-only:start'));
  assert.ok(SCRIPT.indexOf('/* share:end */') < SCRIPT.indexOf('/* site-only:end'));
  assert.doesNotMatch(read('ds/v1/chrome.js'), /data-share/);
});

test('script.js shows the box; without the box nothing happens', () => {
  const p = page({});
  assert.equal(p.box.hidden, false);
  assert.doesNotThrow(() => new Function('document', 'navigator', BLOCK)({ querySelector: () => null }, {}));
});

test('the system share sheet first, with the title and the address', async () => {
  const calls = [];
  const p = page({ share: async (d) => { calls.push(d); }, canShare: () => true, clipboard: { writeText: async () => assert.fail('no clipboard when sharing') } });
  await p.click();
  assert.deepEqual(calls, [{ title: 'Заголовок', url: 'https://s.morgunov.tech/notes/x' }]);
  assert.equal(p.status.textContent, '');
  assert.equal(p.field.hidden, true);
});

test('closing the share sheet is not an error: nothing more happens', async () => {
  const p = page({ share: async () => { const e = new Error('cancel'); e.name = 'AbortError'; throw e; } });
  await p.click();
  assert.equal(p.status.textContent, '');
  assert.equal(p.field.hidden, true);
});

test('a share that fails otherwise falls back to the field, shown, focused and selected', async () => {
  const p = page({ share: async () => { throw new Error('NotAllowedError'); } });
  await p.click();
  assert.equal(p.field.hidden, false);
  assert.ok(p.field.focused && p.field.selected);
  assert.equal(p.status.textContent, 'Скопируйте ссылку — она выделена');
});

test('no share sheet (or it refuses the data): the clipboard, and «copied» only after the copy succeeded', async () => {
  let copied = null;
  const p = page({ clipboard: { writeText: async (t) => { copied = t; } } });
  await p.click();
  assert.equal(copied, 'https://s.morgunov.tech/notes/x');
  assert.equal(p.status.textContent, 'Ссылка скопирована');
  assert.equal(p.field.hidden, true);
  const q = page({ share: async () => assert.fail('canShare said no'), canShare: () => false, clipboard: { writeText: async () => {} } });
  await q.click();
  assert.equal(q.status.textContent, 'Ссылка скопирована');
});

test('a refused clipboard, or none at all: the field', async () => {
  const p = page({ clipboard: { writeText: async () => { throw new Error('denied'); } } });
  await p.click();
  assert.equal(p.field.hidden, false);
  assert.equal(p.status.textContent, 'Скопируйте ссылку — она выделена');
  const q = page({});
  await q.click();
  assert.equal(q.field.hidden, false);
  assert.ok(q.field.selected);
});

test('a second click starts afresh: the previous status is cleared first', async () => {
  let ok = true;
  const p = page({ clipboard: { writeText: async () => { if (!ok) throw new Error('x'); } } });
  await p.click();
  assert.equal(p.status.textContent, 'Ссылка скопирована');
  ok = false;
  const run = p.click();
  assert.equal(p.status.textContent, '', 'cleared before the copy resolves');
  await run;
  assert.equal(p.status.textContent, 'Скопируйте ссылку — она выделена');
});
