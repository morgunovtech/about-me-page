// kit/v1/locale-page.js — the page of a language other than the first, for a reader that runs
// no JavaScript. A service keeps one page in its first language (Russian, at /) and serves /en/,
// /uz/ from a Pages Function that rewrites that page on the way out. Link previews (LinkedIn,
// Telegram) read the og: tags without running the page's script, and so do the search engines and
// AI assistants that fetch the HTML and read it as it is: under <html lang="en"> they must find
// the English title, description, address and card, not the Russian ones.
//
// What is rewritten, the same in every service: <html lang>, <title>, the description, the
// canonical address, og:title, og:description, og:url, og:locale, the og:locale:alternate of the
// page's own locale (it gives its place to the first language), og:image and og:image:alt when the
// language has a card, the twitter: twins of these where the page has them, and the description of
// the JSON-LD block. The words of the body belong to one service — its markup, its strings — and
// stay there: a service that serves them hands its own rules over (`rules` of pageIn).
//
// A page is described once, next to the Function:
//
//   const EN = { site: 'https://tool.example', lang: 'en', locale: 'en_US',
//                title: '…', description: '…', image: 'card-en.png', imageAlt: '…' };
//   export const onRequest = pageIn(EN);
//
// The service's test runs localePage() over its page and fails when `missing` names a tag: the
// page changed and the rewrite no longer finds it. No dependencies; names no service.
// Tests: tests/locale-page.test.mjs of the origin (about-me-page).

const text = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const attr = (value) => text(value).replace(/"/g, '&quot;');
// A JSON string literal for the JSON-LD block: «<» escaped as well, so it can never close the script.
const json = (value) => JSON.stringify(String(value)).replace(/</g, '\\u003c');
const literal = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The value of `set` in the first <tag … key="name" …> — whatever else the tag carries and in
// either order of the two attributes. `was` narrows it to a tag that holds that value now.
// The inside of a tag is read attribute by attribute: a «>» in a quoted value does not end it.
const INSIDE = `(?:[^>"']|"[^"]*"|'[^']*')`;
const tagValue = (tag, key, name, set, was) =>
  new RegExp(`(<${tag}\\b(?=${INSIDE}*?\\s${key}="${literal(name)}")${INSIDE}*?\\s${set}=")${was === undefined ? '[^"]*' : literal(was)}(")`);
const put = (value) => (_, open, close) => `${open}${attr(value)}${close}`;

// Where a JSON string ends: the index after its closing quote, -1 when it has none.
function stringEnd(src, from) {
  for (let i = from + 1; i < src.length; i++) {
    if (src[i] === '\\') i++;
    else if (src[i] === '"') return i + 1;
  }
  return -1;
}

// The string value of `key` at the top level of a JSON object, as a range of its source text:
// the description of the thing itself, not of an author or an offer nested in it.
function topLevelString(src, key) {
  const name = JSON.stringify(key);
  const colon = /\s*:\s*/y;
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    else if (ch === '"') {
      const end = stringEnd(src, i);
      if (end < 0) return null;
      colon.lastIndex = end;
      if (depth === 1 && src.slice(i, end) === name && colon.test(src)) {
        const start = colon.lastIndex;
        const stop = src[start] === '"' ? stringEnd(src, start) : -1;
        return stop < 0 ? null : { start, end: stop };
      }
      i = end - 1;
    }
  }
  return null;
}

// The description of the first JSON-LD block, in the page's language. Its url stays as it is:
// the one address of the thing described.
const jsonLdDescription = (value) => (html) => {
  const block = /(<script\b[^>]*\stype="application\/ld\+json"[^>]*>)([\s\S]*?)<\/script>/.exec(html);
  if (!block) return null;
  const at = topLevelString(block[2], 'description');
  if (!at) return null;
  const from = block.index + block[1].length;
  return html.slice(0, from + at.start) + json(value) + html.slice(from + at.end);
};

/**
 * The rules of the head for one page: [what, where, the new text, optional].
 * `page`: site (the origin, no slash at the end), lang, locale (og:locale, «en_US»), title,
 * description; image (a path under the site) and imageAlt when the language has a card of its
 * own; from — the page being rewritten, { lang: 'ru', locale: 'ru_RU' } unless said otherwise.
 * An optional rule is applied where the page has the tag and is not reported when it has none.
 */
export function headRules(page) {
  const { site, lang, locale, title, description, image, imageAlt } = page;
  const from = { lang: 'ru', locale: 'ru_RU', ...page.from };
  const address = `${site}/${lang}/`;
  const meta = (key, name, was) => tagValue('meta', key, name, 'content', was);
  const rules = [
    ['html lang', new RegExp(`(<html\\b${INSIDE}*?\\slang=")${literal(from.lang)}(")`), put(lang)],
    // The document title the page's script would set: a reader without JavaScript never sees it set.
    ['title', /(<title\b[^>]*>)[^<]*(<\/title>)/, (_, open, close) => `${open}${text(title)}${close}`],
    ['description', meta('name', 'description'), put(description)],
    ['canonical', tagValue('link', 'rel', 'canonical', 'href'), put(address)],
    ['og:title', meta('property', 'og:title'), put(title)],
    ['og:description', meta('property', 'og:description'), put(description)],
    ['og:url', meta('property', 'og:url'), put(address)],
    ['og:locale', meta('property', 'og:locale', from.locale), put(locale)],
    // The alternates are the other languages: the page's own gives its place to the first one.
    ['og:locale:alternate', meta('property', 'og:locale:alternate', locale), put(from.locale)],
    ['twitter:title', meta('name', 'twitter:title'), put(title), true],
    ['twitter:description', meta('name', 'twitter:description'), put(description), true],
    ['JSON-LD description', jsonLdDescription(description)]
  ];
  if (image) {
    rules.push(['og:image', meta('property', 'og:image'), put(`${site}/${image}`)]);
    rules.push(['twitter:image', meta('name', 'twitter:image'), put(`${site}/${image}`), true]);
  }
  if (imageAlt) {
    rules.push(['og:image:alt', meta('property', 'og:image:alt'), put(imageAlt)]);
    rules.push(['twitter:image:alt', meta('name', 'twitter:image:alt'), put(imageAlt), true]);
  }
  return rules;
}

/**
 * `html` with every rule applied in order, and the names of the rules that found nothing.
 * A rule is [what, where, the new text, optional]: `where` a RegExp with `the new text` a string
 * or a replacer function, or a function (html) → the new html, null when it found nothing.
 */
export function rewrite(html, rules) {
  const missing = [];
  let out = html;
  for (const [name, where, to, optional] of rules) {
    let next = null;
    if (typeof where === 'function') next = where(out);
    else if (where.test(out)) next = out.replace(where, typeof to === 'function' ? to : () => to);
    if (next === null || next === undefined) {
      if (!optional) missing.push(name);
    } else out = next;
  }
  return { html: out, missing };
}

/** The page of `page.lang`: the head rewritten, then the service's own `rules` (its body). */
export function localePage(html, page, rules = []) {
  return rewrite(html, [...headRules(page), ...(rules || [])]);
}

/**
 * The Pages Function of /<lang>/ (and of /<lang>, which moves to it): the page at / with the
 * tags of `page`. Other methods than GET and HEAD go on (`next`). The headers of the static page
 * — its CSP among them — come along, without the length and the ETag of the page it was.
 * `rules`, when the service serves the body's words too: ({ env, url, lang }) → the rules of its
 * body (may be a promise); when it fails or gives nothing the page keeps the body it has.
 */
export function pageIn(page, { rules } = {}) {
  const { lang } = page;
  return async function onRequest({ request, env, next }) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const url = new URL(request.url);
    // One address for the page: /en → /en/.
    if (url.pathname === `/${lang}`) return Response.redirect(`${url.origin}/${lang}/${url.search}`, 301);
    const [source, body] = await Promise.all([
      env.ASSETS.fetch(new URL('/', url)),
      rules ? Promise.resolve().then(() => rules({ env, url, lang })).catch(() => null) : null
    ]);
    if (!source.ok) return source;
    const headers = new Headers(source.headers);
    headers.delete('content-length');
    headers.delete('etag');
    return new Response(localePage(await source.text(), page, body).html, { status: source.status, headers });
  };
}
