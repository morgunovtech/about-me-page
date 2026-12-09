// The theme before the first paint: ds/v1/theme-init.js is the one text of it, and every copy —
// the <head> of each static page, the notes shell, the snippet in ds/v1/USAGE.md — is that text.
// A service of the family serves the file itself (ds.json, kit/v1/ds-sync.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const file = read('ds/v1/theme-init.js');
const canon = file.slice(file.indexOf('(function () {')).trim();

// A copy may be minified: comments, whitespace and the «;» before a «}» carry no meaning here.
const squeeze = (js) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').replace(/;\}/g, '}');
// The page's own indentation is not part of the text.
const dedent = (js) => {
  const lines = js.replace(/^\n+|\s+$/g, '').split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return lines.map((l) => l.slice(indent)).join('\n');
};

const pages = ['.', 'en', 'uz']
  .flatMap((dir) => readdirSync(new URL('../' + dir + '/', import.meta.url)).filter((f) => f.endsWith('.html')).map((f) => (dir === '.' ? f : dir + '/' + f)))
  .filter((p) => read(p).includes('theme-preference'));

const headScript = (html, page) => {
  const m = /<script data-cfasync="false">\n([\s\S]*?)\n\s*<\/script>\s*<\/head>/.exec(html);
  assert.ok(m, page + ': the theme script is the last thing in <head>');
  return dedent(m[1]);
};

test('ds/v1/theme-init.js is a header comment and one function, with no dependency', () => {
  assert.match(file, /^\/\* morgunov\.tech design system — v1 — theme-init\.js\n/);
  assert.ok(canon.endsWith('})();'));
  assert.doesNotMatch(canon, /navigator|location|cookie|fetch|import|require/);
  // The one key the family keeps for the theme; chrome.js writes it.
  assert.deepEqual([...canon.matchAll(/getItem\('([^']+)'\)/g)].map((m) => m[1]), ['theme-preference']);
  assert.ok(read('ds/v1/chrome.js').includes("'theme-preference'"));
});

test('every static page carries the text of theme-init.js in its <head>', () => {
  assert.ok(pages.length >= 18, 'the pages are found');
  for (const page of pages.filter((p) => p !== '404.html')) {
    assert.equal(headScript(read(page), page), canon, page);
  }
});

test('404.html adds only its language line: the page has one address for every language', () => {
  const script = headScript(read('404.html'), '404.html');
  const body = canon.slice(0, canon.lastIndexOf('})();'));
  assert.ok(script.startsWith(body), '404.html starts with the text of theme-init.js');
  const own = script.slice(body.length);
  assert.match(own, /^  var isEn = [^\n]+\n  if \(isEn\) \{\n    d\.dataset\.i18n = 'en';[^\n]*\n  \}\n\}\)\(\);$/);
});

test('the notes shell and the USAGE.md snippet are the same text, minified or not', () => {
  const tmpl = /const THEME_SCRIPT = `([^`]+)`;/.exec(read('functions/_lib/article-template.js'));
  assert.ok(tmpl, 'article-template.js keeps THEME_SCRIPT');
  assert.equal(squeeze(tmpl[1]), squeeze(canon));
  const usage = /<!-- theme:snippet:start -->\n```html\n<script>\n([\s\S]*?)\n<\/script>\n```\n<!-- theme:snippet:end -->/.exec(read('ds/v1/USAGE.md'));
  assert.ok(usage, 'USAGE.md fences the snippet with the theme:snippet markers');
  assert.equal(dedent(usage[1]), canon);
});
