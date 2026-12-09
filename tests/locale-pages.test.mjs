// kit/v1/locale-pages.mjs — the page of every language but the first, built before deploy. The
// services take the file from here, so its tests live here; each service checks its own pages
// with `--check`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, buildPage, builtPath, checkFindings, chromeRules, configFindings, headRules, localePage, rewrite } from '../kit/v1/locale-pages.mjs';

const TOOL = fileURLToPath(new URL('../kit/v1/locale-pages.mjs', import.meta.url));

const PAGE = `<!DOCTYPE html>
<html lang="ru" data-theme="auto">
<head>
  <title id="pageTitle">Инструмент — что он делает</title>
  <meta id="metaDescription" name="description" content="Русское описание" />
  <link rel="canonical" href="https://tool.example/" />
  <link rel="alternate" hreflang="ru" href="https://tool.example/" />
  <link rel="alternate" hreflang="en" href="https://tool.example/en/" />
  <meta content="Инструмент — что он делает" property="og:title" />
  <meta property="og:description" content="Русское описание" />
  <meta property="og:url" content="https://tool.example/" />
  <meta property="og:image" content="https://tool.example/card-ru.png" />
  <meta property="og:image:alt" content="Карточка" />
  <meta property="og:locale" content="ru_RU" />
  <meta property="og:locale:alternate" content="en_US" />
  <meta property="og:locale:alternate" content="uz_UZ" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      "author": { "@type": "Person", "name": "Автор", "description": "Об авторе" },
      "url": "https://tool.example/",
      "description": "Русское описание"
    }
  </script>
  <script src="/ds/v1/chrome.js?v=00000000" defer></script>
</head>
<body>
<button class="v4-bar-btn v4-lang-btn" type="button" aria-haspopup="menu" aria-controls="lang-menu" id="lang-toggle" aria-label="RU — сменить язык">RU<svg class="v4-chevron" aria-hidden="true"><path d="M4 6l4 4 4-4"></path></svg></button>
<div class="v4-menu" id="lang-menu" role="menu" aria-labelledby="lang-toggle">
  <a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="true" href="/" hreflang="ru" lang="ru">Русский</a>
  <a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="false" href="/en/" hreflang="en" lang="en">English</a>
  <a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="false" href="/uz/" hreflang="uz" lang="uz">Oʻzbekcha</a>
</div>
<h1>Заголовок</h1>
</body>
</html>
`;
const TWITTER = `  <meta name="twitter:title" content="Инструмент" />
  <meta name="twitter:description" content="Русское описание" />
  <meta name="twitter:image" content="https://tool.example/card-ru.png" />
`;
const EN = {
  site: 'https://tool.example', lang: 'en', locale: 'en_US',
  title: 'Tool — what it does & why', description: 'An "English" description, 1 < 2',
  image: 'card-en.png', imageAlt: 'The card', changeLanguage: 'change language'
};
const content = (html, key, name) => new RegExp(`<meta [^>]*${key}="${name}"[^>]*>`).exec(html)[0];
const head = (html) => html.slice(0, html.indexOf('</head>'));

test('the file has no dependency and names no service', () => {
  const src = readFileSync(TOOL, 'utf8');
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]), ['node:fs', 'node:path', 'node:url']);
  assert.doesNotMatch(src, /\brequire\(/);
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /morgunov|foundyou|fprint|good-pass|pages\.dev/i);
  // Nothing rewrites a page while it is served: the tool has no Function and reads no request.
  assert.doesNotMatch(code, /onRequest|env\.ASSETS|new Response|Request\b/);
});

test('nothing of the request-time module is left in the kit', () => {
  assert.ok(!existsSync(new URL('../kit/v1/locale-page.js', import.meta.url)));
  assert.deepEqual(readdirSync(new URL('../kit/v1/', import.meta.url)).filter((f) => f.startsWith('locale')), ['locale-pages.mjs']);
  for (const file of ['ds/v1/USAGE.md', 'CLAUDE.md', 'README.md']) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /locale-page\.js|pageIn\b/, `${file} names the module that is gone`);
  }
});

test('localePage: every tag of the head in the language of the page', () => {
  const { html, missing } = localePage(PAGE, EN);
  assert.deepEqual(missing, []);
  assert.match(html, /<html lang="en" data-theme="auto">/);
  assert.match(html, /<title id="pageTitle">Tool — what it does &amp; why<\/title>/);
  assert.equal(content(html, 'name', 'description'), '<meta id="metaDescription" name="description" content="An &quot;English&quot; description, 1 &lt; 2" />');
  assert.match(html, /<link rel="canonical" href="https:\/\/tool\.example\/en\/" \/>/);
  // The attributes of a tag keep their order and their company: only the value changes.
  assert.equal(content(html, 'property', 'og:title'), '<meta content="Tool — what it does &amp; why" property="og:title" />');
  assert.equal(content(html, 'property', 'og:url'), '<meta property="og:url" content="https://tool.example/en/" />');
  assert.equal(content(html, 'property', 'og:image'), '<meta property="og:image" content="https://tool.example/card-en.png" />');
  assert.equal(content(html, 'property', 'og:image:alt'), '<meta property="og:image:alt" content="The card" />');
  assert.equal(content(html, 'property', 'og:locale'), '<meta property="og:locale" content="en_US" />');
  // The alternates are the other languages: the page's own gives its place to the first one.
  assert.deepEqual([...html.matchAll(/og:locale:alternate" content="([^"]+)"/g)].map((m) => m[1]), ['ru_RU', 'uz_UZ']);
  assert.match(html, /<link rel="alternate" hreflang="en" href="https:\/\/tool\.example\/en\/" \/>/, 'the hreflang lines stay');
  assert.match(html, /<h1>Заголовок<\/h1>/, 'the words of the body are the service\'s: without its rules they stay');
  assert.doesNotMatch(head(html).slice(0, html.indexOf('<script')), /Русское|Инструмент|Карточка/);
});

test('the JSON-LD block: the description of the thing itself, as a JSON string; the rest as it was', () => {
  const { html } = localePage(PAGE, EN);
  const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(data.description, EN.description);
  assert.equal(data.author.description, 'Об авторе', 'a nested description is not the page\'s');
  assert.equal(data.url, 'https://tool.example/', 'the one address of the app stays');
  assert.match(html, /"description": "An \\"English\\" description, 1 \\u003c 2"/, '< never closes the script');
  const closing = localePage(PAGE, { ...EN, description: '</script><script>alert(1)</script>' }).html;
  assert.equal(head(closing).match(/<\/script>/g).length, 2, 'the block and the chrome script, no third');
  // A page without the block, a block without the key, a broken block: reported, nothing changed.
  for (const page of [
    PAGE.replace(/<script type="application[\s\S]*?<\/script>/, ''),
    PAGE.replace('"description": "Русское описание"', '"name": "x"'),
    PAGE.replace('"description": "Русское описание"', '"description": "без конца')
  ]) {
    assert.deepEqual(localePage(page, EN).missing, ['JSON-LD description']);
  }
});

test('missing names the tags the page no longer has; an optional tag is rewritten where it is', () => {
  assert.deepEqual(localePage('<html lang="en"><head></head></html>', EN).missing, [
    'html lang', 'title', 'description', 'canonical', 'og:title', 'og:description', 'og:url', 'og:locale', 'og:locale:alternate',
    'JSON-LD description', 'og:image', 'og:image:alt',
    'language button: label', 'language button: code', 'language menu: ru', 'language menu: en'
  ]);
  // Already English, or another first language: the rule wants the tag of the page it rewrites.
  assert.deepEqual(localePage(PAGE.replace('<html lang="ru"', '<html lang="de"'), EN).missing, ['html lang']);
  assert.deepEqual(localePage(PAGE, { ...EN, from: { lang: 'ru', locale: 'de_DE' } }).missing, ['og:locale']);
  // A language without a card of its own keeps the page's card.
  const { image, imageAlt, ...bare } = EN;
  const plain = localePage(PAGE, bare);
  assert.deepEqual(plain.missing, []);
  assert.match(plain.html, /card-ru\.png/);
  // The twitter: twins are rewritten where the page has them and are not asked for where it has none.
  const withTwitter = localePage(PAGE.replace('  <script type', `${TWITTER}  <script type`), EN);
  assert.deepEqual(withTwitter.missing, []);
  assert.equal(content(withTwitter.html, 'name', 'twitter:title'), '<meta name="twitter:title" content="Tool — what it does &amp; why" />');
  assert.equal(content(withTwitter.html, 'name', 'twitter:image'), '<meta name="twitter:image" content="https://tool.example/card-en.png" />');
  assert.equal(content(withTwitter.html, 'name', 'twitter:card'), '<meta name="twitter:card" content="summary_large_image" />');
  assert.equal(headRules(EN).filter((rule) => rule[3]).length, 4);
});

test('a «>» inside a quoted value does not end the tag, in either order of the attributes', () => {
  const page = PAGE
    .replace('<meta content="Инструмент — что он делает" property="og:title" />', '<meta content="Инструмент: 2 > 1" property="og:title" />')
    .replace('<meta property="og:description" content="Русское описание" />', `<meta data-note='a > b' property="og:description" content="Русское > описание" />`)
    .replace('<html lang="ru" data-theme="auto">', '<html data-note="x > y" lang="ru" data-theme="auto">');
  const { html, missing } = localePage(page, EN);
  assert.deepEqual(missing, []);
  assert.equal(content(html, 'property', 'og:title'), '<meta content="Tool — what it does &amp; why" property="og:title" />');
  assert.match(html, /<meta data-note='a > b' property="og:description" content="An &quot;English&quot; description, 1 &lt; 2" \/>/);
  assert.match(html, /<html data-note="x > y" lang="en" data-theme="auto">/);
  // The value of one tag is never taken from the next: a tag without the attribute is not the tag.
  const split = rewrite('<html lang="ru"><head><meta name="x"><meta property="og:title" content="Т"></head></html>', headRules(EN)).html;
  assert.match(split, /<meta name="x"><meta property="og:title" content="Tool/);
});

test('chromeRules: the button shows and names the language of the page, the menu marks it', () => {
  const { html, missing } = rewrite(PAGE, chromeRules({ ...EN, lang: 'uz', changeLanguage: 'tilni "oʻzgartirish"' }));
  assert.deepEqual(missing, []);
  assert.match(html, /id="lang-toggle" aria-label="UZ — tilni &quot;oʻzgartirish&quot;">UZ<svg class="v4-chevron"/);
  assert.deepEqual([...html.matchAll(/aria-checked="(\w+)" href="[^"]*" hreflang="(\w+)"/g)].map((m) => `${m[2]}:${m[1]}`), ['ru:false', 'en:false', 'uz:true']);
  assert.match(html, /<link rel="alternate" hreflang="ru" href="https:\/\/tool\.example\/" \/>/, 'a <link hreflang> is not an item of the menu');
  // The code may stand in a <span> of the button, and the attributes in another order.
  const spanned = PAGE
    .replace('aria-label="RU — сменить язык">RU<svg', 'aria-label="RU — сменить язык"><span id="langCode">RU</span><svg')
    .replace('id="lang-toggle" aria-label="RU — сменить язык"', 'aria-label="RU — сменить язык" id="lang-toggle"')
    .replace('role="menuitemradio" aria-checked="false" href="/en/" hreflang="en"', 'hreflang="en" href="/en/" role="menuitemradio" aria-checked="false"');
  const en = rewrite(spanned, chromeRules(EN));
  assert.deepEqual(en.missing, []);
  assert.match(en.html, /aria-label="EN — change language" id="lang-toggle"><span id="langCode">EN<\/span><svg/);
  assert.match(en.html, /hreflang="en" href="\/en\/" role="menuitemradio" aria-checked="true"/);
  assert.match(en.html, /aria-checked="false" href="\/" hreflang="ru"/);
  // The <span>, or the code itself, on a line of its own: the code is replaced where it stands.
  for (const [was, is] of [
    ['>\n  <span id="langCode">RU</span>\n  <svg', />\n {2}<span id="langCode">EN<\/span>\n {2}<svg/],
    ['>\n  RU\n  <svg', />\n {2}EN<svg/]
  ]) {
    const broken = rewrite(PAGE.replace('aria-label="RU — сменить язык">RU<svg', `aria-label="RU — сменить язык"${was}`), chromeRules(EN));
    assert.deepEqual(broken.missing, []);
    assert.match(broken.html, is);
    assert.doesNotMatch(broken.html.slice(broken.html.indexOf('id="lang-toggle"'), broken.html.indexOf('</button>', broken.html.indexOf('id="lang-toggle"'))), /RU/);
  }
  // A page whose menu already marks another language is not the first page: reported.
  assert.deepEqual(rewrite(en.html, chromeRules(EN)).missing, ['language menu: ru', 'language menu: en']);
});

test('rewrite: a string, a replacer and a function as the new text; a «$» in the text is text', () => {
  const rules = [
    ['heading', /<h1>[^<]*<\/h1>/, '<h1>Costs $1 & $&</h1>'],
    ['lang', /(<html lang=")ru(")/, (_, open, close) => `${open}en${close}`],
    ['body class', (html) => (html.includes('<body>') ? html.replace('<body>', '<body class="x">') : null)],
    ['footer', /<footer>/, '<footer>'],
    ['aside', /<aside>/, '<aside>', true]
  ];
  const { html, missing } = rewrite(PAGE, rules);
  assert.match(html, /<h1>Costs \$1 & \$&<\/h1>/);
  assert.match(html, /<html lang="en"/);
  assert.match(html, /<body class="x">/);
  assert.deepEqual(missing, ['footer']);
  // The service's rules come after the head's and the chrome's.
  const full = localePage(PAGE, { ...EN, rules: [rules[0]] });
  assert.deepEqual(full.missing, []);
  assert.match(full.html, /<h1>Costs/);
});

test('buildPage: the note of its origin stands after the doctype; a page without one is reported', () => {
  const { html, missing } = buildPage(PAGE, EN, { source: 'public/index.html', tool: 'scripts/locale-pages.mjs' });
  assert.deepEqual(missing, []);
  assert.ok(html.startsWith('<!DOCTYPE html>\n<!-- Built from public/index.html by scripts/locale-pages.mjs: change that page or the words of the language, never this file. -->\n<html lang="en"'));
  assert.equal(html.replace(/<!-- Built from [^\n]*\n/, ''), localePage(PAGE, EN).html);
  assert.deepEqual(buildPage(PAGE.replace('<!DOCTYPE html>\n', ''), EN).missing, ['doctype']);
  assert.equal(builtPath('public/index.html', 'en'), 'public/en/index.html');
  assert.equal(builtPath('index.html', 'uz'), 'uz/index.html');
});

test('configFindings: the manifest and the words are checked before anything is read or written', () => {
  const locales = { page: 'public/index.html', words: 'scripts/locales.mjs' };
  const { lang, ...en } = EN;
  assert.deepEqual(configFindings(locales, { en }), []);
  assert.equal(configFindings(undefined).length, 1);
  assert.equal(configFindings({ page: '../index.html', words: '/etc/x.mjs' }).length, 2);
  assert.equal(configFindings({ page: 'public/home.html', words: 'scripts/locales.json' }).length, 2);
  assert.equal(configFindings(locales, {}).length, 1);
  assert.deepEqual(configFindings(locales, { '../x': en }), ['a language is two or three small letters: "../x"']);
  assert.deepEqual(configFindings(locales, { en: { ...en, site: 'https://tool.example/', rules: 'x', title: '' } }),
    ['en: «title» is missing', 'en: «site» is an https origin with no slash at the end: https://tool.example/', 'en: «rules» is a list']);
});

// A service in a temp folder: its manifest, its first page, its words and its copy of the tool.
function service({ words, manifest } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'locale-pages-'));
  mkdirSync(path.join(root, 'public'));
  mkdirSync(path.join(root, 'scripts'));
  writeFileSync(path.join(root, 'public/index.html'), PAGE);
  copyFileSync(TOOL, path.join(root, 'scripts/locale-pages.mjs'));
  writeFileSync(path.join(root, 'scripts/locales.mjs'), words ?? `const page = { site: 'https://tool.example', title: 'Tool', description: 'What it does', changeLanguage: 'change language' };
export const pages = {
  en: { ...page, locale: 'en_US', rules: [['heading', /<h1>[^<]*<\\/h1>/, '<h1>Heading</h1>']] },
  uz: { ...page, locale: 'uz_UZ', changeLanguage: 'tilni oʻzgartirish' }
};
`);
  writeFileSync(path.join(root, 'ds.json'), JSON.stringify(manifest ?? { locales: { page: 'public/index.html', words: 'scripts/locales.mjs' } }));
  const run = (mode) => spawnSync(process.execPath, ['scripts/locale-pages.mjs', mode], { cwd: root, encoding: 'utf8' });
  return { root, run, read: (file) => readFileSync(path.join(root, file), 'utf8') };
}

test('--write builds a page per language next to the first one; --check holds them to it', (t) => {
  const { root, run, read } = service();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const unbuilt = run('--check');
  assert.equal(unbuilt.status, 1);
  assert.match(unbuilt.stderr, /public\/en\/index\.html: not built — run --write/);
  const wrote = run('--write');
  assert.equal(wrote.status, 0, wrote.stderr);
  assert.match(wrote.stdout, /wrote public\/en\/index\.html\nwrote public\/uz\/index\.html\nlocale-pages: 2 pages/);
  const en = read('public/en/index.html');
  assert.match(en, /^<!DOCTYPE html>\n<!-- Built from public\/index\.html by scripts\/locale-pages\.mjs: /);
  assert.match(en, /<html lang="en"/);
  assert.match(en, /<h1>Heading<\/h1>/);
  assert.match(read('public/uz/index.html'), /<html lang="uz"[\s\S]*aria-label="UZ — tilni oʻzgartirish">UZ</);
  assert.equal(read('public/index.html'), PAGE, 'the first page is read, never written');
  assert.equal(run('--check').status, 0);
  assert.doesNotMatch(run('--write').stdout, /wrote/, 'a second run writes nothing');
  // A built page edited by hand, and a first page changed without --write: both fail the check.
  writeFileSync(path.join(root, 'public/en/index.html'), en.replace('Heading', 'Title'));
  assert.match(run('--check').stderr, /public\/en\/index\.html: differs from what the first page and the words give/);
  run('--write');
  writeFileSync(path.join(root, 'public/index.html'), PAGE.replace('?v=00000000', '?v=11111111'));
  const stale = run('--check');
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /public\/en\/index\.html: differs[\s\S]*public\/uz\/index\.html: differs/);
  // A first page that lost what a rule looks for: neither mode lets it through, nothing is written.
  writeFileSync(path.join(root, 'public/index.html'), PAGE.replace('<h1>Заголовок</h1>', '<h2>Заголовок</h2>'));
  const before = read('public/en/index.html');
  const lost = run('--write');
  assert.equal(lost.status, 1);
  assert.match(lost.stderr, /public\/en\/index\.html: no place in the first page for: heading/);
  assert.equal(read('public/en/index.html'), before);
  assert.match(run('--check').stderr, /no place in the first page for: heading/);
});

test('a manifest that leads out of the repository stops the tool before the module is loaded', (t) => {
  const outside = mkdtempSync(path.join(tmpdir(), 'locale-pages-out-'));
  writeFileSync(path.join(outside, 'locales.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('./ran', import.meta.url), 'x');\nexport const pages = {};\n`);
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  for (const locales of [
    { page: 'public/index.html', words: '../x/locales.mjs' },
    { page: 'public/index.html', words: 'scripts/linked.mjs' },
    { page: 'public/index.html', words: 'scripts/none.mjs' },
    { page: 'public/none/index.html', words: 'scripts/locales.mjs' }
  ]) {
    const { root, run } = service({ manifest: { locales } });
    t.after(() => rmSync(root, { recursive: true, force: true }));
    symlinkSync(path.join(outside, 'locales.mjs'), path.join(root, 'scripts/linked.mjs'));
    for (const mode of ['--check', '--write']) {
      const res = run(mode);
      assert.equal(res.status, 1, JSON.stringify(locales));
      assert.match(res.stderr, /«locales\.(page|words)» is /);
    }
    assert.ok(!existsSync(path.join(root, 'public/en')));
  }
  assert.ok(!existsSync(path.join(outside, 'ran')), 'a module outside the repository is never run');
  // No mode, a manifest that is not JSON, a module with a language that is not one.
  const { root, run } = service({ words: 'export const pages = { "../../x": {} };\n' });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(run('--chek').status, 2);
  assert.match(run('--write').stderr, /a language is two or three small letters/);
  writeFileSync(path.join(root, 'ds.json'), '{');
  assert.equal(run('--check').status, 1);
});

test('a language folder that is a symlink out of the repository: nothing is read or written there', (t) => {
  const outside = mkdtempSync(path.join(tmpdir(), 'locale-pages-out-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(path.join(outside, 'index.html'), 'theirs');
  for (const target of [outside, path.join(outside, 'gone')]) {
    const { root, run } = service();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    symlinkSync(target, path.join(root, 'public/en'));
    for (const mode of ['--write', '--check']) {
      const res = run(mode);
      assert.equal(res.status, 1, target);
      assert.match(res.stderr, /^public\/en\/index\.html: the path leads out of this repository \(a symlink\)/);
      assert.doesNotMatch(res.stdout, /wrote/);
    }
    assert.ok(!existsSync(path.join(root, 'public/uz')), 'no page is written when one cannot be');
  }
  assert.equal(readFileSync(path.join(outside, 'index.html'), 'utf8'), 'theirs');
  assert.ok(!existsSync(path.join(outside, 'gone')));
  // A link that stays inside the repository is a folder like any other.
  const { root, run } = service();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'public/english'));
  symlinkSync(path.join(root, 'public/english'), path.join(root, 'public/en'));
  assert.equal(run('--write').status, 0);
  assert.match(readFileSync(path.join(root, 'public/english/index.html'), 'utf8'), /<html lang="en"/);
  assert.equal(run('--check').status, 0);
});

test('a words module that cannot be loaded, or a rule that throws, is one line and nothing written', (t) => {
  for (const [words, line] of [
    ['export const pages = {\n', /^scripts\/locales\.mjs: .+\n$/],
    [`const none = () => { throw new Error('the dictionary has no «heading»'); };
export const pages = { en: { site: 'https://tool.example', locale: 'en_US', title: 'Tool', description: 'What it does', changeLanguage: 'change language', rules: [['heading', none]] } };
`, /^scripts\/locales\.mjs: the dictionary has no «heading»\n$/]
  ]) {
    const { root, run } = service({ words });
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const mode of ['--check', '--write']) {
      const res = run(mode);
      assert.equal(res.status, 1);
      assert.match(res.stderr, line);
    }
    assert.ok(!existsSync(path.join(root, 'public/en')));
  }
});

test('build and checkFindings are what the CLI runs', async (t) => {
  const { root } = service();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // The service's own copy: the note of a built page names the tool by its place in the repository.
  const copy = await import(pathToFileURL(path.join(root, 'scripts/locale-pages.mjs')).href);
  assert.match((await build(path.join(root, 'ds.json'))).pages[0].html, /<!-- Built from public\/index\.html by locale-pages\.mjs: /, 'run from elsewhere, the tool goes by its bare name');
  const { findings, pages } = await copy.build(path.join(root, 'ds.json'));
  assert.deepEqual(findings, []);
  assert.deepEqual(pages.map((p) => [p.lang, p.file, p.missing.length]), [['en', 'public/en/index.html', 0], ['uz', 'public/uz/index.html', 0]]);
  assert.equal(checkFindings(root, pages).length, 2);
  execFileSync(process.execPath, ['scripts/locale-pages.mjs', '--write'], { cwd: root });
  assert.deepEqual(checkFindings(root, pages), []);
});

test('the guide has the tool: its row, the manifest key and the commands', () => {
  const guide = readFileSync(new URL('../ds/v1/USAGE.md', import.meta.url), 'utf8');
  const row = guide.split('\n').find((line) => line.startsWith('| `locale-pages.mjs` |'));
  assert.ok(row, 'the kit table has a row for locale-pages.mjs');
  for (const text of ['before deploy', '`--check`', '`--write`', '`scripts/locale-pages.mjs`']) assert.ok(row.includes(text), `the row says ${text}`);
  assert.match(guide, /"locales": \{ "page": "public\/index\.html", "words": "scripts\/locales\.mjs" \}/);
  assert.match(guide, /"kit\/v1\/locale-pages\.mjs": "scripts\/locale-pages\.mjs"/);
  assert.match(guide, /node scripts\/locale-pages\.mjs --check/);
});
