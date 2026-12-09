// ds/v1/lang-init.js — the language of «/»: the reader's choice, else the browser's, never a
// crawler's. The file is run as a browser would run it, against a page made of its hreflang lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const SRC = read('ds/v1/lang-init.js');
const SITE = 'https://tool.example';
const ALTERNATES = { ru: '/', en: '/en/', uz: '/uz/', 'x-default': '/' };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** Where the page at `path` ends up: the address it was moved to, null when it stayed. */
function visit({ path = '/', search = '', hash = '', lang = 'ru', languages = ['ru-RU'], stored = null, storage = 'ok',
  alternates = ALTERNATES, userAgent = UA, webdriver = false, language, referrer = '' } = {}) {
  let moved = null;
  const links = Object.entries(alternates).map(([code, href]) => ({
    getAttribute: (name) => (name === 'hreflang' ? code : `${SITE}${href}`)
  }));
  const context = {
    URL,
    location: { origin: SITE, pathname: path, search, hash, href: `${SITE}${path}${search}${hash}`, replace: (to) => { moved = to; } },
    navigator: { languages, language: language ?? (languages && languages[0]), userAgent, webdriver },
    document: {
      documentElement: { lang },
      referrer,
      querySelectorAll: (selector) => { assert.equal(selector, 'link[rel="alternate"][hreflang]'); return links; }
    }
  };
  if (storage === 'ok') context.localStorage = { getItem: (key) => { assert.equal(key, 'lang-preference'); return stored; } };
  else Object.defineProperty(context, 'localStorage', { get() { throw new Error('SecurityError'); } });
  vm.runInNewContext(SRC, context);
  return moved;
}

test('on «/» the browser\'s language picks the page; a language the site lacks leaves «/»', () => {
  assert.equal(visit({ languages: ['en-US', 'en'] }), '/en/');
  assert.equal(visit({ languages: ['uz-UZ'] }), '/uz/');
  assert.equal(visit({ languages: ['ru-RU', 'en-US'] }), null, 'Russian first: «/» is the page');
  assert.equal(visit({ languages: ['de-DE', 'fr'] }), null, '«/» is the x-default');
  assert.equal(visit({ languages: ['de-DE', 'en-GB', 'ru'] }), '/en/', 'the first language the site has');
  assert.equal(visit({ languages: ['kk', 'ru', 'en'] }), null, 'Russian before English: stays');
  assert.equal(visit({ languages: [], language: 'en-US' }), '/en/', 'navigator.language where there is no list');
  assert.equal(visit({ languages: null, language: 'EN' }), '/en/');
  assert.equal(visit({ languages: ['en'], search: '?utm=x', hash: '#work' }), '/en/?utm=x#work', 'the query and the hash come along');
  // A site without an Uzbek page keeps an Uzbek browser on «/».
  assert.equal(visit({ languages: ['uz'], alternates: { ru: '/', en: '/en/', 'x-default': '/' } }), null);
});

test('a reader who came from a page of the site stays on «/»: the choice needs no storage', () => {
  // The menu's link to the first language: an English browser, «/en/» → «/».
  assert.equal(visit({ languages: ['en-US'], referrer: `${SITE}/en/` }), null);
  assert.equal(visit({ languages: ['uz'], referrer: `${SITE}/uz/privacy?x=1#top` }), null);
  // Another site, a search engine, no referrer, a broken one: the browser's language decides.
  assert.equal(visit({ languages: ['en-US'], referrer: 'https://www.google.com/' }), '/en/');
  assert.equal(visit({ languages: ['en-US'], referrer: 'https://tool.example.evil.test/en/' }), '/en/');
  assert.equal(visit({ languages: ['en-US'], referrer: 'http://tool.example/en/' }), '/en/', 'another scheme is another origin');
  assert.equal(visit({ languages: ['en-US'], referrer: '' }), '/en/');
  assert.equal(visit({ languages: ['en-US'], referrer: 'not a url' }), '/en/');
  // A remembered choice (a site that stores one) still outranks where the reader came from.
  assert.equal(visit({ stored: 'en', languages: ['ru-RU'], referrer: `${SITE}/privacy` }), '/en/');
  assert.equal(visit({ stored: 'ru', languages: ['en-US'], referrer: `${SITE}/en/` }), null);
});

test('the language picked in the menu outranks the browser\'s', () => {
  assert.equal(visit({ stored: 'ru', languages: ['en-US'] }), null, 'picked Russian: «/» stays Russian');
  assert.equal(visit({ stored: 'en', languages: ['ru-RU'] }), '/en/');
  assert.equal(visit({ stored: 'uz', languages: ['en-US'] }), '/uz/');
  // A choice the site does not have (made on another page of the family) counts as none.
  assert.equal(visit({ stored: 'uz', languages: ['en-US'], alternates: { ru: '/', en: '/en/', 'x-default': '/' } }), '/en/');
  assert.equal(visit({ stored: 'x-default', languages: ['ru'] }), null);
  assert.equal(visit({ stored: 'constructor', languages: ['ru'] }), null);
  // Storage that throws (blocked cookies) is no choice: the browser's language decides.
  assert.equal(visit({ storage: 'blocked', languages: ['en-US'] }), '/en/');
  assert.equal(visit({ storage: 'blocked', languages: ['ru'] }), null);
});

test('only «/» is moved from: a language page is its address', () => {
  assert.equal(visit({ path: '/en/', lang: 'en', languages: ['ru-RU'], stored: 'ru' }), null);
  assert.equal(visit({ path: '/uz/', lang: 'uz', languages: ['en-US'] }), null);
  assert.equal(visit({ path: '/privacy', languages: ['en-US'] }), null);
  assert.equal(visit({ path: '/index.html', languages: ['en-US'] }), null);
});

test('a crawler and a driven browser stay on «/»', () => {
  for (const userAgent of [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0) Chrome/116 Safari/537.36',
    'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/126.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 11) Chrome/126 Mobile Safari/537.36 Chrome-Lighthouse',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0)',
    'TelegramBot (like TwitterBot)',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)'
  ]) assert.equal(visit({ languages: ['en-US'], userAgent }), null, userAgent);
  assert.equal(visit({ languages: ['en-US'], webdriver: true }), null);
  assert.equal(visit({ languages: ['en-US'], stored: 'en', webdriver: true }), null);
});

test('a page that cannot be read is left as it is', () => {
  assert.equal(visit({ languages: ['en-US'], alternates: {} }), null, 'no hreflang lines: nowhere to go');
  assert.equal(visit({ languages: ['en-US'], alternates: { ru: '/', en: '/', 'x-default': '/' } }), null, 'never «/» → «/»');
  assert.equal(visit({ languages: [null, 42, 'en'] }), '/en/');
  const broken = { URL, location: { pathname: '/' }, navigator: {}, document: {} };
  assert.doesNotThrow(() => vm.runInNewContext(SRC, broken));
});

test('the file is a plain script: one key, no network, nothing written', () => {
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /setItem|fetch\(|XMLHttpRequest|sendBeacon|cookie|=>|\bconst\b|\blet\b/);
  assert.deepEqual([...new Set(code.match(/'[a-z]+-preference'/g))], ["'lang-preference'"]);
  assert.doesNotMatch(code, /morgunov|foundyou|fprint|good-pass/i);
});

test('the site\'s script writes the key lang-init.js reads, on a click of a language link; chrome.js does not', () => {
  const site = read('script.js');
  const block = /document\.addEventListener\('click', \(event\) => \{\n    const target = event\.target;[\s\S]*?\n  \}\);/.exec(site);
  assert.ok(block, 'script.js has the click handler of the language menu');
  // The handler is this site's own (a site-only region): a service's chrome
  // stores the theme and nothing else — its language is its address.
  const chrome = read('ds/v1/chrome.js');
  assert.ok(!chrome.includes(block[0]), 'the handler is cut from the family chrome');
  assert.doesNotMatch(chrome, /lang-preference|lang-init/);
  assert.deepEqual(chrome.match(/localStorage\.setItem\([^,]+,/g), ['localStorage.setItem(THEME_PREFERENCE_KEY,']);
  const run = (storage) => {
    let handler = null;
    vm.runInNewContext(block[0], { document: { addEventListener: (type, fn) => { assert.equal(type, 'click'); handler = fn; } }, localStorage: storage });
    return handler;
  };
  const written = [];
  const click = run({ setItem: (key, value) => written.push([key, value]) });
  const link = (hreflang) => ({ getAttribute: (name) => (name === 'hreflang' ? hreflang : null) });
  // The click lands on the link or on a child of it: closest() finds the link either way.
  const on = (found) => ({ closest: (selector) => { assert.equal(selector, 'a.v4-lang-link[hreflang]'); return found; } });
  click({ target: on(link('en')) });
  click({ target: on(link('ru')) });
  click({ target: on(null) });
  click({ target: {} });
  click({ target: null });
  assert.deepEqual(written, [['lang-preference', 'en'], ['lang-preference', 'ru']]);
  // Storage that throws (blocked cookies): the link still works, nothing is thrown.
  const blocked = run({ setItem() { throw new Error('SecurityError'); } });
  assert.doesNotThrow(() => blocked({ target: on(link('uz')) }));
});

test('the site loads the script on «/», after the hreflang lines; USAGE.md says how', () => {
  const page = read('index.html');
  const tag = /<script data-cfasync="false" src="\/ds\/v1\/lang-init\.js\?v=[0-9a-f]{8}"><\/script>/.exec(page);
  assert.ok(tag, 'index.html loads /ds/v1/lang-init.js with a pin');
  assert.ok(tag.index > page.lastIndexOf('rel="alternate" hreflang'), 'after the hreflang lines');
  assert.ok(tag.index < page.indexOf('</head>'), 'in the head');
  for (const other of ['en/index.html', 'privacy.html', '404.html']) assert.doesNotMatch(read(other), /lang-init\.js/, other);
  const usage = read('ds/v1/USAGE.md');
  assert.match(usage, /`lang-preference`/);
  assert.match(usage, /<script data-cfasync="false" src="\/ds\/v1\/lang-init\.js\?v=HASH"><\/script>/);
});
