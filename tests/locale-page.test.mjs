// kit/v1/locale-page.js — the page of a language for a reader without JavaScript. The services take
// the file from here, so its tests live here; each service checks its own page against it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { headRules, localePage, pageIn, rewrite } from '../kit/v1/locale-page.js';

const PAGE = `<!DOCTYPE html>
<html lang="ru" data-theme="auto">
<head>
  <title id="pageTitle">Инструмент — что он делает</title>
  <meta id="metaDescription" name="description" content="Русское описание" />
  <link rel="canonical" href="https://tool.example/" />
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
</head>
<body><h1>Заголовок</h1></body>
</html>
`;
const TWITTER = `  <meta name="twitter:title" content="Инструмент" />
  <meta name="twitter:description" content="Русское описание" />
  <meta name="twitter:image" content="https://tool.example/card-ru.png" />
`;
const EN = {
  site: 'https://tool.example', lang: 'en', locale: 'en_US',
  title: 'Tool — what it does & why', description: 'An "English" description, 1 < 2',
  image: 'card-en.png', imageAlt: 'The card'
};
const content = (html, key, name) => new RegExp(`<meta [^>]*${key}="${name}"[^>]*>`).exec(html)[0];

test('the file has no dependency and names no service', () => {
  const src = readFileSync(new URL('../kit/v1/locale-page.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(src, /\brequire\(/);
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /morgunov|foundyou|fprint|good-pass|pages\.dev/i);
});

test('localePage: every tag of the head in the language of the page, the body untouched', () => {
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
  assert.equal(html.slice(html.indexOf('</head>')), PAGE.slice(PAGE.indexOf('</head>')), 'only the head changes');
  assert.doesNotMatch(html.slice(0, html.indexOf('<script')), /Русское|Инструмент|Карточка/);
});

test('the JSON-LD block: the description of the thing itself, as a JSON string; the rest as it was', () => {
  const { html } = localePage(PAGE, EN);
  const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(data.description, EN.description);
  assert.equal(data.author.description, 'Об авторе', 'a nested description is not the page\'s');
  assert.equal(data.url, 'https://tool.example/', 'the one address of the app stays');
  assert.match(html, /"description": "An \\"English\\" description, 1 \\u003c 2"/, '< never closes the script');
  const closing = localePage(PAGE, { ...EN, description: '</script><script>alert(1)</script>' }).html;
  assert.equal(closing.match(/<\/script>/g).length, 1);
  // A page without the block, a block without the key, a broken block: reported, nothing changed.
  for (const page of [
    PAGE.replace(/<script[\s\S]*?<\/script>/, ''),
    PAGE.replace('"description": "Русское описание"', '"name": "x"'),
    PAGE.replace('"description": "Русское описание"', '"description": "без конца')
  ]) {
    const out = localePage(page, EN);
    assert.deepEqual(out.missing, ['JSON-LD description']);
  }
});

test('missing names the tags the page no longer has; an optional tag is rewritten where it is', () => {
  assert.deepEqual(localePage('<html lang="en"><head></head></html>', EN).missing,
    ['html lang', 'title', 'description', 'canonical', 'og:title', 'og:description', 'og:url', 'og:locale', 'og:locale:alternate', 'JSON-LD description', 'og:image', 'og:image:alt']);
  // Already English, or another first language: the rule wants the tag of the page it rewrites.
  assert.deepEqual(localePage(PAGE.replace('<html lang="ru"', '<html lang="de"'), EN).missing, ['html lang']);
  assert.deepEqual(localePage(PAGE, { ...EN, from: { lang: 'ru', locale: 'de_DE' } }).missing, ['og:locale']);
  // A language without a card of its own keeps the page's card.
  const { image, imageAlt, ...bare } = EN;
  const plain = localePage(PAGE, bare);
  assert.deepEqual(plain.missing, []);
  assert.match(plain.html, /card-ru\.png/);
  // The twitter: twins are rewritten where the page has them and are not asked for where it has none.
  const withTwitter = localePage(PAGE.replace('  <script', `${TWITTER}  <script`), EN);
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
  const split = localePage('<html lang="ru"><head><meta name="x"><meta property="og:title" content="Т"></head></html>', EN).html;
  assert.match(split, /<meta name="x"><meta property="og:title" content="Tool/);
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
  // The service's rules come after the head's, in localePage too.
  const full = localePage(PAGE, EN, [rules[0]]);
  assert.deepEqual(full.missing, []);
  assert.match(full.html, /<h1>Costs/);
});

test('pageIn: /en → /en/, GET and HEAD only, the page at / with the static headers but no ETag', async () => {
  const asked = [];
  const env = { ASSETS: { fetch: async (url) => { asked.push(String(url)); return new Response(PAGE, { headers: { 'content-type': 'text/html', etag: '"ru"', 'content-length': '1', 'content-security-policy': "default-src 'self'" } }); } } };
  const next = async () => new Response('next');
  const page = pageIn(EN);
  const bare = await page({ request: new Request('https://preview.example/en?a=1'), env, next });
  assert.equal(bare.status, 301);
  assert.equal(bare.headers.get('location'), 'https://preview.example/en/?a=1');
  assert.equal(await (await page({ request: new Request('https://preview.example/en/', { method: 'POST' }), env, next })).text(), 'next');
  assert.deepEqual(asked, []);
  const served = await page({ request: new Request('https://preview.example/en/?a=1'), env, next });
  assert.deepEqual(asked, ['https://preview.example/'], 'the page comes from the host that was asked');
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('etag'), null);
  assert.equal(served.headers.get('content-length'), null);
  assert.equal(served.headers.get('content-security-policy'), "default-src 'self'");
  assert.equal(await served.text(), localePage(PAGE, EN).html);
  assert.equal((await page({ request: new Request('https://preview.example/en/', { method: 'HEAD' }), env, next })).status, 200);
  // A page that is not there is handed on as it came.
  const gone = await page({ request: new Request('https://preview.example/en/'), env: { ASSETS: { fetch: async () => new Response('no', { status: 404 }) } }, next });
  assert.equal(gone.status, 404);
  assert.equal(await gone.text(), 'no');
});

test('pageIn: the service hands over the rules of its body; when they fail the head is still served', async () => {
  const env = { ASSETS: { fetch: async () => new Response(PAGE) }, WORD: 'Heading' };
  const request = new Request('https://tool.example/uz/');
  const next = async () => new Response('next');
  const UZ = { ...EN, lang: 'uz', locale: 'uz_UZ' };
  const seen = [];
  const body = await pageIn(UZ, {
    rules: async ({ env: e, url, lang }) => { seen.push([url.pathname, lang]); return [['heading', /<h1>[^<]*<\/h1>/, `<h1>${e.WORD}</h1>`]]; }
  })({ request, env, next });
  const html = await body.text();
  assert.deepEqual(seen, [['/uz/', 'uz']]);
  assert.match(html, /<html lang="uz"/);
  assert.match(html, /<h1>Heading<\/h1>/);
  for (const rules of [() => { throw new Error('no strings'); }, async () => null, () => Promise.reject(new Error('x'))]) {
    const res = await pageIn(UZ, { rules })({ request, env, next });
    assert.equal(await res.text(), localePage(PAGE, UZ).html);
  }
});

test('the guide shows both forms of pageIn and what the rules function is given (about-me-page#163)', () => {
  const guide = readFileSync(new URL('../ds/v1/USAGE.md', import.meta.url), 'utf8');
  const row = guide.split('\n').find((line) => line.startsWith('| `locale-page.js` |'));
  assert.ok(row, 'the kit table has a row for locale-page.js');
  for (const text of ['pageIn(EN)', 'pageIn(page, { rules })', '({ env, url, lang }) => rules', 'promise', 'the body it had']) {
    assert.ok(row.includes(text), `the row says ${text}`);
  }
});
