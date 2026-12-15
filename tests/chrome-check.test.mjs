// kit/v1/chrome-check.mjs — a service's bar and footer against the snippet of ds/v1/USAGE.md.
// The services take the file from here, so its tests live here: the snippet itself passes, and
// each thing a service has got wrong before is named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { THEMES, barFindings, contract, elements, findings, footFindings, pageFindings, skeleton, slice, topVersion, tree } from '../kit/v1/chrome-check.mjs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const usage = read('ds/v1/USAGE.md');
const snippet = contract(usage);
const bar = slice(snippet, 'header');
const foot = slice(snippet, 'footer');

test('the contract is the snippet of USAGE.md, and the snippet keeps it', () => {
  assert.ok(snippet.startsWith('<body class="v4-page">'));
  assert.deepEqual(pageFindings(snippet, snippet), []);
  assert.throws(() => contract('# no snippet here'), /no chrome snippet/);
  assert.deepEqual(THEMES, ['light', 'dark', 'auto', 'high-contrast']);
});

test('elements reads start tags and attributes; skeleton is the shape: classes, runs collapsed, bare spans out', () => {
  assert.deepEqual(elements('<a class="x y" href=/p data-on>t</a><!-- <b> --><script>var a = "<i>";</script><br/>'), [
    { tag: 'a', attrs: { class: 'x y', href: '/p', 'data-on': '' } },
    { tag: 'br', attrs: {} },
  ]);
  // tree: the same list with each element's parent; a void element and a «/>» hold nothing,
  // an end tag closes the nearest open element of its name.
  assert.deepEqual(tree('<div><img src=a><p>x<br>y</p><svg><path d="M0"/><circle r="1"></circle></svg></div><a>z</a>').map((n) => `${n.tag}<${n.parent}`),
    ['div<-1', 'img<0', 'p<0', 'br<2', 'svg<0', 'path<4', 'circle<4', 'a<-1']);
  assert.deepEqual(tree('<ul><li>1<li>2</ul><b>').map((n) => n.parent), [-1, 0, 1, -1], 'an unclosed <li> ends with its list');
  assert.deepEqual(skeleton('<ul class="l"><li>1</li><li>2</li><li class="on">3</li></ul><span>RU</span><p></p>'), ['ul.l', 'li', 'li.on', 'p']);
});

test('the bar: the nav may be left out whole, a third language and a wrapped code are the same shape', () => {
  const noNav = bar.replace(/<nav[\s\S]*?<\/nav>\n\s*/, '');
  assert.deepEqual(barFindings(noNav, snippet), []);
  const three = bar.replace('lang="en">English</a>', 'lang="en">English</a>\n<a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="false" href="/uz/" hreflang="uz" lang="uz">Oʻzbekcha</a>');
  assert.deepEqual(barFindings(three, snippet, { languages: ['ru', 'en', 'uz'] }), []);
  assert.deepEqual(barFindings(bar.replace('>RU<svg', '><span id="lang-code">RU</span><svg'), snippet), []);
  assert.deepEqual(barFindings(bar, snippet, { languages: ['ru', 'en', 'uz'] }), ['the languages are ru, en; expected ru, en, uz']);
});

test('the bar: what a service has got wrong is named', () => {
  const one = (html, pattern) => {
    const out = barFindings(html, snippet);
    assert.equal(out.length, 1, out.join('\n'));
    assert.match(out[0], pattern);
  };
  // A language as a button that a script handles: the language of a page is its address.
  const button = bar.replace('<a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="false" href="/en/" hreflang="en" lang="en">English</a>',
    '<a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="false" href="/en/" hreflang="en" lang="en">English</a><button class="v4-menu-item v4-lang-link" type="button" role="menuitemradio" aria-checked="false" lang="uz">Oʻzbekcha</button>');
  assert.ok(barFindings(button, snippet).some((l) => /a language is a link with href and hreflang.*<button lang="uz">/.test(l)));
  one(bar.replace('data-theme-value="auto"', 'data-theme-value="system"'), /the themes are light, dark, system, high-contrast/);
  one(bar.replace('href="https://s.morgunov.tech/"', 'href="/"'), /the service mark leads to «\/»/);
  one(bar.replace('aria-controls="theme-menu"', 'aria-controls="themes"'), /aria-controls="themes" names no element of the bar/);
  // morgunovtech/about-me-page#159: a toggle that names no panel. chrome.js finds a dropdown's
  // panel by `:scope > [aria-controls]` and skips a dropdown without one — it never opens.
  one(bar.replace(' aria-controls="theme-menu"', ''), /the toggle of <div class="v4-dropdown v4-theme"> has no aria-controls/);
  one(bar.replace(' aria-controls="lang-menu"', ''), /the toggle of <div class="v4-dropdown v4-lang"> has no aria-controls/);
  one(bar.replace(' aria-controls="site-nav"', ''), /the toggle of <nav class="v4-nav v4-dropdown"> has no aria-controls/);
  assert.ok(barFindings(bar.replace('aria-controls="lang-menu"', 'aria-controls=""'), snippet).some((l) => /the toggle of <div class="v4-dropdown v4-lang"> has no aria-controls/.test(l)));
  // The reviews of the services' sync PRs (FoundYou#128, good-pass#44): the toggle is the
  // dropdown's first child with an aria-controls, as chrome.js takes it — not «the next tag».
  // A sibling that names the panel before a button that does not: the handler lands on the span.
  one(bar.replace('<button class="v4-bar-btn v4-nav-toggle" type="button" aria-controls="site-nav">', '<span aria-controls="site-nav"></span><button class="v4-bar-btn v4-nav-toggle" type="button">'),
    /the toggle of <nav class="v4-nav v4-dropdown"> is a <span aria-controls="site-nav">, not its <button>/);
  // A bare wrapper before the button changes nothing: chrome.js still finds the button.
  assert.deepEqual(barFindings(bar.replace('<button class="v4-bar-btn v4-nav-toggle"', '<span></span><button class="v4-bar-btn v4-nav-toggle"'), snippet), []);
  // An empty dropdown is not saved by what stands after it, and a panel's own child is no toggle.
  const empty = bar.replace('<div class="v4-dropdown v4-theme">', '<div class="v4-dropdown v4-theme"></div><div>');
  assert.ok(barFindings(empty, snippet).some((l) => /the toggle of <div class="v4-dropdown v4-theme"> has no aria-controls/.test(l)), barFindings(empty, snippet).join(' | '));
  one(bar.replace(' aria-controls="lang-menu"', '').replace('<a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="true"', '<a class="v4-menu-item v4-lang-link" aria-controls="lang-menu" role="menuitemradio" aria-checked="true"'),
    /the toggle of <div class="v4-dropdown v4-lang"> has no aria-controls/);
  one(bar.replace('<header class="v4-bar" id="top">', '<header class="v4-bar" id="top" style="position:sticky">'), /no style of the page's own/);
  one(bar.replace('aria-checked="false" href="/en/"', 'aria-checked="true" href="/en/"'), /exactly one language is checked/);
  // A class of the page's own, a missing switch, an own icon: the shape differs.
  one(bar.replace('class="v4-bar-right"', 'class="v4-bar-right fy-right"'), /element \d+ is «div\.v4-bar-right\.fy-right», the contract has «div\.v4-bar-right»/);
  const noLang = bar.replace(/<div class="v4-dropdown v4-lang">[\s\S]*?<\/div>\s*<\/div>/, '');
  assert.ok(barFindings(noLang, snippet).some((l) => /the contract has «div\.v4-dropdown\.v4-lang»/.test(l)));
  // Theme before language.
  const theme = /<div class="v4-dropdown v4-theme">[\s\S]*?<\/div>\s*<\/div>/.exec(bar)[0];
  const swapped = bar.replace(theme, '').replace('<div class="v4-dropdown v4-lang">', theme + '<div class="v4-dropdown v4-lang">');
  assert.ok(barFindings(swapped, snippet).some((l) => /the language switch comes before the theme/.test(l)));
  // A nav of the page's own.
  assert.ok(barFindings(bar.replace('class="v4-nav v4-dropdown"', 'class="site-nav"'), snippet).some((l) => /<nav class="v4-nav v4-dropdown">/.test(l)));
});

test('the footer: the line with the build mark, the thanks link, up to two own links, the plate — and nothing else', () => {
  assert.deepEqual(footFindings(foot, { version: /v(\d+\.\d+\.\d+)<\/a>/.exec(foot)[1] }), []);
  const own = foot.replace('</a></span>', '</a>&nbsp;· <a href="/uses">Как устроено</a>&nbsp;· <a href="/privacy">Приватность</a></span>');
  assert.deepEqual(footFindings(own), []);
  // The year a script fills in, and the plate as a link to where the promise is explained.
  assert.deepEqual(footFindings(foot.replace('2026', '<span data-year>2026</span>').replace('<span class="v4-foot-privacy">Без cookies, трекеров и аналитики</span>', '<a class="v4-foot-privacy" href="/privacy">Без cookies</a>')), []);
  const has = (html, pattern, options) => assert.ok(footFindings(html, options).some((l) => pattern.test(l)), `${pattern}: ${footFindings(html, options).join(' | ')}`);
  has(own.replace('</a></span>', '</a>&nbsp;· <a href="/x">x</a></span>'), /3 links of the page's own in the footer; the slot holds two/);
  // The family's thanks link (#174): right after the build mark, to the page of the reader's language.
  const ruThanks = 'https://s.morgunov.tech/thanks';
  const enThanks = 'https://s.morgunov.tech/en/thanks';
  assert.ok(foot.includes(`<a href="${ruThanks}">`));
  has(foot.replace(/&nbsp;· <a href="https:\/\/s\.morgunov\.tech\/thanks">[^<]*<\/a>/, ''), /the link after the build mark is the family's «say thanks or report a bug»/);
  has(foot.replace(ruThanks, '/thanks'), /the link after the build mark is the family's/);
  has(foot, /<a href="https:\/\/s\.morgunov\.tech\/en\/thanks">/, { lang: 'en' });
  assert.deepEqual(footFindings(foot.replace(ruThanks, enThanks), { lang: 'en-GB' }), []);
  assert.deepEqual(footFindings(foot.replace(ruThanks, enThanks), { lang: 'uz' }), []);
  assert.deepEqual(footFindings(foot, { lang: 'uz' }), []);
  has(foot.replace(`<a href="${ruThanks}">`, `<a class="x" href="${ruThanks}">`), /the link after the build mark/);
  // In the line of the build mark, right after it: not in a span of its own, not after another link.
  has(foot.replace(`&nbsp;· <a href="${ruThanks}">`, `</span><span><a href="${ruThanks}">`), /the link after the build mark/);
  has(foot.replace(`&nbsp;· <a href="${ruThanks}">`, `&nbsp;· <a href="/x">x</a>&nbsp;· <a href="${ruThanks}">`), /the link after the build mark/);
  assert.deepEqual(footFindings(foot.replace('2026', '<span data-year>2026</span>')), []);
  has(foot, /the build mark reads v\d+\.\d+\.\d+; the top entry of the changelog is v0\.0\.1/, { version: '0.0.1' });
  has(foot.replace(/>v\d+\.\d+\.\d+</, '>abc1234<'), /the build mark reads «abc1234», not vX\.Y\.Z/);
  has(foot.replace('/blob/main/CHANGELOG.md', '/releases'), /leads to the repository's CHANGELOG\.md on GitHub/);
  has(foot.replace(' target="_blank"', ''), /opens in a new tab/);
  has(foot.replace('&nbsp;· 2026', ' · 2026'), /a «·» of the footer is written «&nbsp;·»/);
  has(foot.replace('</footer>', '<button type="button">↑</button></footer>'), /<button> in the footer/);
  has(foot.replace('<span>morgunov', '<span class="fy-line">morgunov'), /class="fy-line" in the footer/);
  has(foot.replace(/<span class="v4-foot-privacy">[^<]*<\/span>/, ''), /ends with the privacy plate/);
});

test('a page: the language of the thanks link is the <html lang>, however it is quoted', () => {
  const page = (open) => `<!doctype html>\n${open}<head></head>\n${snippet}\n</html>`;
  for (const open of [`<html lang="en">`, `<html lang='en'>`, `<html lang=en class="x">`]) {
    assert.ok(pageFindings(page(open), snippet).some((l) => /s\.morgunov\.tech\/en\/thanks/.test(l)), open);
  }
  assert.ok(!pageFindings(page('<html lang="ru">'), snippet).some((l) => /thanks/.test(l)));
  // A comment that names <body> before <html> does not hide the language.
  assert.ok(pageFindings(`<!-- v4-page goes on <body> below -->\n${page('<html lang="en">')}`, snippet).some((l) => /s\.morgunov\.tech\/en\/thanks/.test(l)));
});

test('a page: the order of the shell, the class of <body>, chrome.js', () => {
  const has = (html, pattern) => assert.ok(pageFindings(html, snippet).some((l) => pattern.test(l)), `${pattern}: ${pageFindings(html, snippet).join(' | ')}`);
  has(snippet.replace('<body class="v4-page">', '<body>'), /<body> has no class v4-page/);
  has(snippet.replace(/\s*<a href="#main" class="skip-link">[^<]*<\/a>/, ''), /<a href="#main" class="skip-link"> is missing/);
  has(snippet.replace('<main id="main">', '<main>'), /<main id="main"> is missing/);
  has(snippet.replace(/<script defer[^>]*><\/script>/, ''), /chrome\.js is not loaded/);
  has(snippet.replace('<body class="v4-page">', '<body class="v4-page"><div class="banner"></div>'), /the skip link is the first element of <body>/);
  // A page's own name for the file, without a stamp, is the same script.
  assert.deepEqual(pageFindings(snippet.replace(/https:\/\/s\.morgunov\.tech\/ds\/v1\/chrome\.js\?v=[0-9a-f]+/, '/chrome.js'), snippet), []);
});

test('findings reads the manifest: the pages, the copy of USAGE.md, the changelog', () => {
  const version = /v(\d+\.\d+\.\d+)<\/a>/.exec(foot)[1];
  const tree = { 'public/ds/v1/USAGE.md': usage, 'public/index.html': snippet, 'CHANGELOG.md': `# Changelog\n\n## ${version} — today\n\n## 0.1.0 — before\n` };
  const readTree = (p) => tree[p] ?? null;
  const manifest = { root: 'public', files: {}, chrome: { pages: ['public/index.html'], changelog: 'CHANGELOG.md', languages: ['ru', 'en'] } };
  assert.deepEqual(findings(manifest, readTree), []);
  assert.deepEqual(findings({ ...manifest, chrome: { ...manifest.chrome, pages: ['public/index.html', 'public/404.html'] } }, readTree), ['public/404.html: missing']);
  assert.match(findings(manifest, (p) => (p === 'CHANGELOG.md' ? '## 9.9.9 — next\n' : readTree(p)))[0], /^public\/index\.html: the build mark reads v[\d.]+; the top entry of the changelog is v9\.9\.9$/);
  assert.match(findings({ root: 'site', chrome: { pages: ['a.html'] } }, readTree)[0], /^site\/ds\/v1\/USAGE\.md: missing/);
  assert.deepEqual(findings({ root: 'x', paths: { 'ds/v1/USAGE.md': 'public/ds/v1/USAGE.md' }, chrome: { pages: ['public/index.html'] } }, readTree), []);
  assert.match(findings({ root: 'public' }, readTree)[0], /no «chrome\.pages»/);
  assert.equal(topVersion('- v4.18.2 — x\n- v4.18.1 — y'), '4.18.2');
  assert.equal(topVersion('# Changelog\n\n## 1.10.4 — 2026-12-08\n'), '1.10.4');
  assert.equal(topVersion('nothing'), null);
});
