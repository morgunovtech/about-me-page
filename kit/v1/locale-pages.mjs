#!/usr/bin/env node
/**
 * locale-pages.mjs — writes the page of every language but the first, before deploy.
 * A file of the layer itself (https://s.morgunov.tech/kit/v1/locale-pages.mjs): a service lists
 * it in its `ds.json`, so the tool arrives and is renewed the way the stylesheets are.
 *
 * A language page is a whole page written in its language, as on s.morgunov.tech: `/en/` is a
 * file, `<html lang="en">` with the English title, description, address, card, JSON-LD
 * description and body — what a link preview, a search engine, an AI assistant and a reader
 * without JavaScript get. A service keeps one page by hand, the page of its first language
 * (Russian, at `/`); this tool makes the others from it and from the service's words, and the
 * files are committed: nothing rewrites a page while it is being served.
 *
 * `ds.json` at the service's repo root names the two things the tool reads:
 *
 *   "locales": {
 *     "page":  "public/index.html",       the page of the first language
 *     "words": "scripts/locales.mjs"      the service's module: its languages and their words
 *   }
 *
 * The module exports `pages`, one entry per language — the key is the language:
 *
 *   export const pages = {
 *     en: { site: 'https://tool.example', locale: 'en_US', title: '…', description: '…',
 *           image: 'card-en.png', imageAlt: '…',      optional: a card of the language's own
 *           changeLanguage: 'change language',        the label of the language button
 *           rules: [ … ] }                            optional: the words of the body
 *   };
 *
 * A page lands next to the first one: public/index.html → public/en/index.html. What is
 * rewritten for every service — the head (`headRules`) and the language switch of the family
 * chrome (`chromeRules`) — is written here; the words of the body belong to one service, its
 * markup and its strings, and come as its `rules`. A rule is [what, where, the new text,
 * optional]: `where` a RegExp with `the new text` a string or a replacer function, or a function
 * (html) → the new html, null when it found nothing. A rule that throws stops both modes with
 * its message: the way a service says its dictionary lacks a word.
 *
 *   node scripts/locale-pages.mjs --check [manifest]   every built page is what the tool makes
 *                                      of the first page today, and every rule found its place;
 *                                      exit 1 otherwise. CI runs it: a change of the first page
 *                                      or of a word without `--write`, or a built page edited by
 *                                      hand, fails the build.
 *   node scripts/locale-pages.mjs --write [manifest]   write the pages that differ.
 *
 * A built page is listed in `pages` of `ds.json` like the first one, so `ds-sync.mjs --write`
 * moves the `?v=` pins of both and the two tools agree.
 *
 * Nothing in the manifest is trusted: `page` and `words` stay inside the manifest's folder,
 * symlinks resolved, and a language is two or three small letters — a bad line stops both modes
 * before anything is read or written.
 *
 * Node >= 22, ESM, no deps, names no service. The pure functions are exported for
 * about-me-page tests/locale-pages.test.mjs; the CLI runs only when the file is executed.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
 * The language switch of the family chrome («Service chrome» in ds/v1/USAGE.md) on the page of
 * `page.lang`: the button shows the code of the language and is named in it («EN — change
 * language», `page.changeLanguage`), and the menu marks the page's own language instead of the
 * first one. The button is `#lang-toggle`, its code the button's text or a <span> in it, on the
 * button's line or on its own; an item
 * is `a[hreflang]` with `aria-checked`.
 */
export function chromeRules(page) {
  const { lang, changeLanguage } = page;
  const from = { lang: 'ru', ...page.from };
  const code = lang.toUpperCase();
  const button = `<button\\b(?=${INSIDE}*?\\sid="lang-toggle")${INSIDE}*?`;
  const item = (of, was) => tagValue('a', 'hreflang', of, 'aria-checked', was);
  return [
    ['language button: label', new RegExp(`(${button}\\saria-label=")[^"]*(")`), put(`${code} — ${changeLanguage}`)],
    ['language button: code', new RegExp(`(${button}>\\s*(?:<span\\b${INSIDE}*?>)?)[^<]*`), (_, open) => `${open}${code}`],
    [`language menu: ${from.lang}`, item(from.lang, 'true'), put('false')],
    [`language menu: ${lang}`, item(lang, 'false'), put('true')]
  ];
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

/** The page of `page.lang`: the head, the language switch, then the service's own `page.rules`. */
export function localePage(html, page) {
  return rewrite(html, [...headRules(page), ...chromeRules(page), ...(page.rules ?? [])]);
}

/** Where the page of `lang` lands: next to the first one, public/index.html → public/en/index.html. */
export function builtPath(page, lang) {
  return path.posix.join(path.posix.dirname(page), lang, 'index.html');
}

// The line a built page opens with, after its doctype: where it comes from and what to change instead.
const note = (source, tool) => `<!-- Built from ${source} by ${tool}: change that page or the words of the language, never this file. -->`;

/**
 * One built page as text: `html` of the first page rewritten for `page`, with the note of its
 * origin after the doctype. → { html, missing }
 */
export function buildPage(html, page, { source = 'the page of the first language', tool = 'locale-pages.mjs' } = {}) {
  const { html: out, missing } = localePage(html, page);
  const marked = out.replace(/^(<!doctype html>\r?\n)/i, (_, doctype) => `${doctype}${note(source, tool)}\n`);
  return { html: marked, missing: marked === out ? [...missing, 'doctype'] : missing };
}

/** A language as a folder name: two or three small letters. */
const LANG = /^[a-z]{2,3}$/;

/**
 * What is wrong with the `locales` key of a manifest and with the module's `pages`, one line
 * each; none when the tool may go on.
 */
export function configFindings(locales, pages) {
  const out = [];
  if (!locales || typeof locales !== 'object') return ['ds.json has no «locales» key: { "page": "…/index.html", "words": "…/locales.mjs" }'];
  for (const key of ['page', 'words']) {
    const value = locales[key];
    if (typeof value !== 'string' || !value || path.posix.isAbsolute(value) || value.split(/[\\/]/).includes('..')) {
      out.push(`«locales.${key}» is a path inside the repository: ${JSON.stringify(value)}`);
    }
  }
  if (typeof locales.page === 'string' && path.posix.basename(locales.page) !== 'index.html') out.push(`«locales.page» is an index.html: ${locales.page}`);
  if (typeof locales.words === 'string' && !/\.m?js$/.test(locales.words)) out.push(`«locales.words» is a .mjs or .js module: ${locales.words}`);
  if (pages === undefined) return out;
  if (!pages || typeof pages !== 'object' || !Object.keys(pages).length) return [...out, 'the words module exports `pages`: one entry per language'];
  for (const [lang, page] of Object.entries(pages)) {
    if (!LANG.test(lang)) out.push(`a language is two or three small letters: ${JSON.stringify(lang)}`);
    for (const key of ['site', 'locale', 'title', 'description', 'changeLanguage']) {
      if (typeof page?.[key] !== 'string' || !page[key]) out.push(`${lang}: «${key}» is missing`);
    }
    if (typeof page?.site === 'string' && !/^https:\/\/[a-z0-9.-]+$/.test(page.site)) out.push(`${lang}: «site» is an https origin with no slash at the end: ${page.site}`);
    if (page?.rules !== undefined && !Array.isArray(page.rules)) out.push(`${lang}: «rules» is a list`);
  }
  return out;
}

// `file` (a path of the manifest) inside `root`, symlinks resolved; null when it leads out or is not there.
function inside(root, file) {
  const full = path.resolve(root, file);
  if (!existsSync(full)) return null;
  const real = realpathSync(full);
  const base = realpathSync(root);
  return real === base || real.startsWith(base + path.sep) ? real : null;
}

// A built page is read and written at `file`: the nearest thing on that path that exists — a
// folder, or a symlink that leads nowhere — is inside `root` once its symlinks are resolved. A
// language folder that is a link out of the repository would have the tool write there.
function staysInside(root, file) {
  const base = realpathSync(root);
  let at = path.resolve(root, file);
  while (!lstatSync(at, { throwIfNoEntry: false })) at = path.dirname(at);
  try {
    const real = realpathSync(at);
    return real === base || real.startsWith(base + path.sep);
  } catch {
    return false;
  }
}

/**
 * Every built page of the service whose manifest is `manifestFile`.
 * → { findings, pages: [{ lang, file, html, missing }] }; `findings` not empty — nothing was built.
 */
export async function build(manifestFile) {
  const root = path.dirname(path.resolve(manifestFile));
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch (error) {
    return { findings: [`${manifestFile}: ${error.message}`], pages: [] };
  }
  const { locales } = manifest;
  let findings = configFindings(locales);
  if (findings.length) return { findings, pages: [] };
  const source = inside(root, locales.page);
  const words = inside(root, locales.words);
  if (!source) findings.push(`«locales.page» is not a file of this repository: ${locales.page}`);
  if (!words) findings.push(`«locales.words» is not a file of this repository: ${locales.words}`);
  if (findings.length) return { findings, pages: [] };
  const html = readFileSync(source, 'utf8');
  // The tool as the service names it (scripts/locale-pages.mjs); its bare name when it runs from elsewhere.
  const here = path.relative(realpathSync(root), realpathSync(fileURLToPath(import.meta.url))).split(path.sep).join('/');
  const tool = here.startsWith('..') ? path.posix.basename(here) : here;
  // The module is the service's own code: when it cannot be read, or a rule of its throws (a word
  // its dictionary does not have), that is one line of the report, not a stack trace.
  try {
    const module = await import(pathToFileURL(words).href);
    const pages = module.pages ?? module.default;
    findings = configFindings(locales, pages);
    if (findings.length) return { findings, pages: [] };
    const files = Object.keys(pages).map((lang) => builtPath(locales.page, lang));
    findings = files.filter((file) => !staysInside(root, file)).map((file) => `${file}: the path leads out of this repository (a symlink) — nothing is read or written there`);
    if (findings.length) return { findings, pages: [] };
    return {
      findings: [],
      pages: Object.entries(pages).map(([lang, page], i) => ({
        lang,
        file: files[i],
        ...buildPage(html, { ...page, lang }, { source: locales.page, tool })
      }))
    };
  } catch (error) {
    return { findings: [`${locales.words}: ${error?.message ?? error}`], pages: [] };
  }
}

/** `--check`: one line per page that is not what the tool makes today, none when all are. */
export function checkFindings(root, pages) {
  const out = [];
  for (const { file, html, missing } of pages) {
    if (missing.length) out.push(`${file}: no place in the first page for: ${missing.join(', ')}`);
    const full = path.join(root, file);
    if (!existsSync(full)) out.push(`${file}: not built — run --write`);
    else if (readFileSync(full, 'utf8') !== html) out.push(`${file}: differs from what the first page and the words give — run --write, never edit it by hand`);
  }
  return out;
}

async function main(argv) {
  const [mode, manifestArg = 'ds.json'] = argv;
  if (mode !== '--check' && mode !== '--write') {
    console.error('usage: node scripts/locale-pages.mjs --check | --write [manifest, default ./ds.json]');
    return 2;
  }
  const root = path.dirname(path.resolve(manifestArg));
  const { findings, pages } = await build(manifestArg);
  if (findings.length) {
    for (const line of findings) console.error(line);
    return 1;
  }
  if (mode === '--check') {
    const lines = checkFindings(root, pages);
    for (const line of lines) console.error(line);
    if (!lines.length) console.log(`locale-pages: ${pages.map((p) => p.file).join(', ')} — as built`);
    return lines.length ? 1 : 0;
  }
  const lost = pages.filter((p) => p.missing.length);
  if (lost.length) {
    for (const { file, missing } of lost) console.error(`${file}: no place in the first page for: ${missing.join(', ')}`);
    return 1;
  }
  for (const { file, html } of pages) {
    const full = path.join(root, file);
    if (existsSync(full) && readFileSync(full, 'utf8') === html) continue;
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, html);
    console.log(`wrote ${file}`);
  }
  console.log(`locale-pages: ${pages.length} page${pages.length === 1 ? '' : 's'}`);
  return 0;
}

/**
 * True when Node was started on this file. Both sides go through realpath:
 * Node resolves symlinks in import.meta.url and keeps argv[1] as typed, so a
 * run by a linked path (a linked checkout, /tmp on macOS) would otherwise
 * skip main and exit 0 without checking anything (about-me-page#168).
 */
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  process.exitCode = await main(process.argv.slice(2));
}
