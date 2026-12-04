#!/usr/bin/env node
// /uz/privacy — the Uzbek (Latin) twin of /privacy: a test of one page, machine
// translated with Tilmoch (owner, 2026-12-01; the whole site in Uzbek stays
// deferred). The page is static: it is built from the committed Russian twin
// `privacy.html` and a translation memory, `scripts/uz/privacy.json`, which maps
// every Russian string of the page to its Uzbek. A string the memory has is never
// sent again, so an edit by a native speaker — made in the memory — survives every
// rebuild; a string that changed on the Russian page is the only thing asked for.
//
//   node scripts/translate-uz.mjs --translate  # ask Tilmoch for what the memory lacks, save it, write the page
//   node scripts/translate-uz.mjs --write      # write uz/privacy.html from the memory (offline)
//   node scripts/translate-uz.mjs --check      # exit 1 when a string has no translation or the page drifted
//
// --translate reads TILMOCH_API_KEY from the environment or from .dev.vars (never
// committed); the key never reaches a page. check.sh runs --check, so after any
// change to privacy.html — the seed's twin, a stamp, the footer — run --write, or
// --translate when the Russian text changed. Zero dependencies.
//
// What the page is: the Russian page with its text in Uzbek, the site menu and
// the links of the articles in Russian (those pages have no Uzbek twin), a line
// under the lead that says it is a machine translation, the language menu set to
// «O‘zbekcha», and its own canonical address, locale and JSON-LD.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { typo, renderInline } from '../functions/_lib/markdown.js';
import { serializeLd } from '../functions/_lib/jsonld.js';
import { stampCards } from '../functions/_lib/share-cards.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SRC = 'privacy.html';
export const OUT = 'uz/privacy.html';
export const MEMORY = 'scripts/uz/privacy.json';
const ORIGIN = 'https://s.morgunov.tech';
const API = 'https://websocket.tahrirchi.uz/translate-v2';
const MODEL = 'sayqalchi'; // Tilmoch's better model (0.35 UZS a character)
const CYR = /[\u0400-\u04ff]/;
const VERSION = /\bv\d+(?:\.\d+)+\b/g;
const TAG = /(<(?:[^<>"']|"[^"]*"|'[^']*')*>)/;
const INLINE = new Set(['a', 'abbr', 'b', 'br', 'code', 'em', 'i', 'mark', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'wbr']);
const VOID = new Set(['br', 'wbr', 'img', 'input', 'meta', 'link', 'hr', 'source']);
const SKIP = new Set(['script', 'style', 'svg']);
// Uzbek Latin writes o‘ / g‘ with an opening quote and the glottal stop (tutuq
// belgisi) with a closing one — ‘ U+2018 and ’ U+2019, as Uzbek sites and Tilmoch
// itself do. The «proper» modifier letters U+02BB / U+02BC are in the IBM Plex
// subsets, but as spacing letters 0.6 em wide: «ko ʻ rinib» fell apart (measured,
// 10.7 px against 4.8 px at 18 px). A translator returns any of ' ‘ ’ ` ʻ ʼ.
const OKINA = String.fromCharCode(0x2018);
const TUTUQ = String.fromCharCode(0x2019);
// A name is written the way the English pages write it, not transliterated anew.
const NAMES = [['Семён Моргунов', 'Semyon Morgunov']];
// The line under the lead, in Russian like everything else, so it goes through
// the same translator and the same memory.
const NOTE = 'Страницу перевёл с русского машинный переводчик Tilmoch, поэтому возможны неточности. Нашли ошибку — напишите мне в [Telegram](https://t.me/s_mrgnv).';
// The notes are Russian: the articles section leads to the topic's page, and says so.
const ARTICLES = { href: '/notes/topics/privacy', label: 'Все статьи о приватности — на русском' };

const read = (f) => readFileSync(resolve(ROOT, f), 'utf8');
const nameOf = (tag) => (/^<\/?([a-zA-Z][\w-]*)/.exec(tag) || [])[1]?.toLowerCase() || '';
const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
// Text that came from outside — Tilmoch's answer, the message of an error that
// quotes it — as one line of a log: every control character (a line break, ESC,
// the C1 set, the Unicode line separators) becomes a space, and the line is cut.
// A server's answer printed as it came could add lines to the log or drive the
// terminal with escape sequences.
export const plain = (s, max = 300) => String(s).replace(/[\r\n\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').trim().slice(0, max);
const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const unescapeAttr = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const names = (s) => NAMES.reduce((t, [ru, uz]) => t.split(ru).join(uz), s);

// Invisible characters are entities in a template (as typo-static.mjs writes them).
const NBSP = String.fromCharCode(0xa0);
const NBHY = String.fromCharCode(0x2011);
const CHARS = [[0xa0, '&nbsp;'], [0x2011, '&#8209;'], [0x2060, '&#8288;']].map(([c, e]) => [String.fromCharCode(c), e]);
const decode = (s) => CHARS.reduce((t, [ch, e]) => t.split(e).join(ch), s);
const encode = (s) => CHARS.reduce((t, [ch, e]) => t.split(ch).join(e), s);

export function apostrophes(text) {
  return text.replace(/(\p{L})['`\u2018\u2019\u02bb\u02bc](?=\p{L})/gu, (m, ch) => ch + (/[oOgG]/.test(ch) ? OKINA : TUTUQ));
}
// Only the text of a fragment: a tag keeps its attributes as they were.
const apostrophesHtml = (html) => html.split(TAG).map((p, i) => (i % 2 ? p : apostrophes(p))).join('');

// --- the Russian page, made ready to translate ------------------------------

function once(s, from, to, what) {
  const n = s.split(from).length - 1;
  if (n !== 1) throw new Error(`translate-uz: ${what}: expected one «${from.slice(0, 60)}», found ${n} — update the script`);
  return s.replace(from, to);
}

// The Russian twin with every difference of the Uzbek page that is not a
// translation: addresses, locale, the language menu, the note, the articles link.
export function prepare(ru) {
  let s = ru.replace(/\sdata-cms-[a-z-]+(?:="[^"]*")?/g, '');
  s = once(s, '<html lang="ru">', '<html lang="uz">', 'lang');
  s = once(s, '<link rel="canonical" href="https://s.morgunov.tech/privacy" />', '<link rel="canonical" href="https://s.morgunov.tech/uz/privacy" />', 'canonical');
  s = once(s, '<meta property="og:url" content="https://s.morgunov.tech/privacy" />', '<meta property="og:url" content="https://s.morgunov.tech/uz/privacy" />', 'og:url');
  s = once(s, '<meta property="og:locale" content="ru_RU" />', '<meta property="og:locale" content="uz_UZ" />', 'og:locale');
  s = once(s, '<meta property="og:locale:alternate" content="uz_UZ" />', '<meta property="og:locale:alternate" content="ru_RU" />', 'og:locale:alternate');
  // The share card in Latin script: the English one («Privacy — Semyon Morgunov»).
  s = stampCards(s.replace(/og-card-privacy-ru\.png(?:\?v=[0-9a-f]+)?/g, 'og-card-privacy-en.png'));
  // A Latin page preloads the Latin faces only, as the English pages do.
  s = s.replace(/\n {2}<link rel="preload" as="font" type="font\/woff2" href="\/fonts\/plex-(?:sans|mono)-cyr-[^"]+" crossorigin \/>/g, '');
  s = once(s, '<body class="v4-page no-transition" data-lang="ru">', '<body class="v4-page no-transition" data-lang="uz">', 'body');
  // The site menu leads to the Russian pages; «Приватность» to this one.
  s = once(s, '<a href="/privacy" aria-current="page">', '<a href="/uz/privacy" aria-current="page">', 'menu');
  s = once(s, 'aria-label="RU — сменить язык">RU<svg', 'aria-label="UZ — сменить язык">UZ<svg', 'language toggle');
  s = once(s, 'aria-checked="true" href="/privacy" hreflang="ru"', 'aria-checked="false" href="/privacy" hreflang="ru"', 'language menu (ru)');
  s = once(s, 'aria-checked="false" href="/uz/privacy" hreflang="uz"', 'aria-checked="true" href="/uz/privacy" hreflang="uz"', 'language menu (uz)');
  // The note: the secondary line under the lead.
  s = s.replace(/(<p class="v4-tagline">[\s\S]*?<\/p>)/, (m) => `${m}\n          <p class="v4-terms">${renderInline(NOTE)}</p>`);
  // «Статьи»: the notes are Russian — the link goes to the topic and says so.
  s = s.replace(/(<section id="articles"[\s\S]*?<div class="v4-more"><a href=")\/notes[^"]*("><span>)[^<]*(<\/span>)/,
    (m, a, b, c) => `${a}${ARTICLES.href}${b}${ARTICLES.label}${c}`);
  if (!s.includes(ARTICLES.label)) throw new Error('translate-uz: the articles link moved — update the script');
  return s;
}

// --- what to translate --------------------------------------------------------

// The body as runs: a run is the inline content between two block boundaries
// (a paragraph, a heading, a list item, a link of the menu…). A run goes to the
// translator whole, so a sentence keeps its words and its links together; its
// tags travel as numbered stand-ins (`<a data-i="0">`) and come back as they were.
// An element that is not text to translate — an arrow mark (aria-hidden, no
// letters), a language name in its own language (`lang`), a version — is one
// stand-in.
function closeOf(parts, i) {
  const name = nameOf(parts[i]);
  let depth = 0;
  for (let j = i; j < parts.length; j += 2) {
    const t = parts[j];
    if (nameOf(t) !== name) continue;
    if (t[1] === '/') { if (--depth === 0) return j; } else if (!t.endsWith('/>')) depth++;
  }
  return parts.length - 1;
}

function runs(body, visit) {
  const parts = body.split(TAG);
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length) out.push(visit(run));
    run = [];
  };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i % 2 === 0) { run.push({ text: part }); continue; }
    const name = nameOf(part);
    const closing = part[1] === '/';
    if (SKIP.has(name) && !closing) {
      flush();
      const end = closeOf(parts, i);
      out.push(parts.slice(i, end + 1).join(''));
      i = end;
      continue;
    }
    if (INLINE.has(name)) {
      if (!closing && !VOID.has(name)) {
        const end = closeOf(parts, i);
        const whole = parts.slice(i, end + 1).join('');
        const inner = parts.slice(i + 1, end).filter((_, k) => k % 2 === 0).join('');
        // A version or a number («v4.11.1», «v3.13») is not text either: the
        // build mark and the products' versions change with every release, and
        // a run must keep its key across releases.
        if (/\slang="/.test(part) || (/\saria-hidden="true"/.test(part) && !/\p{L}/u.test(inner))
          || /^\s*v?\d+(?:\.\d+)*\s*$/.test(inner)) {
          run.push({ atom: whole });
          i = end;
          continue;
        }
      }
      run.push({ tag: part });
      continue;
    }
    flush();
    out.push(part);
  }
  flush();
  return out.join('');
}

// A run as the key the memory keeps: its tags numbered, its outer spaces aside.
function keyOf(run) {
  const originals = [];
  let core = '';
  for (const p of run) {
    if (p.text != null) core += p.text;
    else if (p.atom) { core += `<span data-i="${originals.length}"></span>`; originals.push(p.atom); }
    else if (p.tag[1] === '/') core += p.tag;
    else { core += `<${nameOf(p.tag)} data-i="${originals.length}">`; originals.push(p.tag); }
  }
  const lead = /^\s*/.exec(core)[0];
  const tail = /\s*$/.exec(core.slice(lead.length))[0];
  return { lead, tail, key: core.slice(lead.length, core.length - tail.length), originals };
}

// The Uzbek run with the real tags back. Every stand-in must come back once.
function restore(uz, originals, key) {
  const seen = new Set();
  const out = uz.replace(/<span data-i="(\d+)"><\/span>|<([a-z]+) data-i="(\d+)">/g, (m, atom, name, k) => {
    const i = Number(atom ?? k);
    if (seen.has(i) || !(i in originals)) throw new Error(`translate-uz: a tag of «${key}» came back twice or unknown`);
    seen.add(i);
    return originals[i];
  });
  if (seen.size !== originals.length) throw new Error(`translate-uz: the translation of «${key}» lost a tag`);
  return out;
}

const hasCyr = (run) => run.some((p) => p.text != null && CYR.test(p.text));

// --- building the page --------------------------------------------------------

// The Uzbek page from the prepared Russian one and the memory. Missing strings
// are collected in `missing` (html / text) instead of being translated.
export function build(ru, memory, missing = { html: new Set(), text: new Set() }) {
  const used = { html: new Set(), text: new Set() };
  // A version inside a text («Что нового в TofsDevOps v3.14») is kept out of
  // the key as {0}, {1}…, as the runs keep it out as a stand-in: a release must
  // not need a new translation.
  const text = (s) => {
    const versions = [];
    const k = names(s.trim()).replace(VERSION, (v) => `{${versions.push(v) - 1}}`);
    const back = (t) => t.replace(/\{(\d+)\}/g, (m, i) => versions[i] ?? m);
    if (!CYR.test(k)) return s.replace(s.trim(), back(k));
    used.text.add(k);
    if (!(k in memory.text)) { missing.text.add(k); return s; }
    return s.replace(s.trim(), back(memory.text[k]));
  };
  let s = prepare(ru);
  const head = s.slice(0, s.indexOf('<body'));
  let body = s.slice(s.indexOf('<body'));

  // The head: <title> and the meta descriptions, the share texts, the author.
  let h = head.replace(/<title>([^<]*)<\/title>/, (m, t) => `<title>${escapeText(text(unescapeAttr(t)))}</title>`);
  h = h.replace(/(<meta [^>]*\scontent=")([^"]*)(")/g, (m, a, v, b) => (CYR.test(v) ? a + escapeAttr(text(unescapeAttr(v))) + b : m));

  // The JSON-LD: its texts, its addresses, its language.
  body = body.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (m, open, inner, close) => {
    const ld = JSON.parse(inner);
    const walk = (v, key) => {
      if (Array.isArray(v)) return v.map((x) => walk(x, key));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
      if (typeof v !== 'string') return v;
      if (key === 'inLanguage' && v === 'ru') return 'uz';
      if (/^https:\/\/s\.morgunov\.tech\/privacy(#|$)/.test(v)) return v.replace(`${ORIGIN}/privacy`, `${ORIGIN}/uz/privacy`);
      return CYR.test(v) ? text(v) : v;
    };
    const indent = /\n( *)\{/.exec(inner)[1];
    const tail = /\s*$/.exec(inner)[0];
    return open + '\n' + serializeLd(walk(ld)).split('\n').map((l) => indent + l).join('\n') + tail + close;
  });

  // The text of the body, run by run.
  body = runs(body, (run) => {
    const joined = run.map((p) => p.text ?? p.atom ?? p.tag).join('');
    if (!hasCyr(run)) return joined;
    const { lead, tail, key, originals } = keyOf(run);
    const k = names(key);
    used.html.add(k);
    if (!(k in memory.html)) { missing.html.add(k); return joined; }
    return lead + restore(memory.html[k], originals, k) + tail;
  });
  // Attributes a reader hears or sees: alt, aria-label, title.
  body = body.split(TAG).map((p, i) => (i % 2
    ? p.replace(/(\s(?:alt|aria-label|title)=")([^"]*)(")/g, (m, a, v, b) => (CYR.test(v) ? a + escapeAttr(text(unescapeAttr(v))) + b : m))
    : p)).join('');

  // The site's typography pass over what a reader reads, written as entities —
  // the generic rules (the Russian ones are for Russian).
  // One rule of Uzbek on top: a year or a number joined to its suffix by a hyphen
  // («2025-yil», «2021-yilda») does not break after the hyphen.
  const tie = (r) => r.split(TAG).map((p, i) => (i % 2 ? p : p.replace(/(\d)-(?=\p{L})/gu, '$1' + NBHY))).join('');
  const region = (r) => encode(typo(tie(decode(r)), 'en'));
  body = body.replace(/<main\b[\s\S]*?<\/main>/, region).replace(/<footer class="v4-foot">[\s\S]*?<\/footer>/, region);
  return { html: encode(h + body), used, missing };
}

// --- Tilmoch ------------------------------------------------------------------

function apiKey() {
  if (process.env.TILMOCH_API_KEY) return process.env.TILMOCH_API_KEY.trim();
  const vars = resolve(ROOT, '.dev.vars');
  const m = existsSync(vars) && /^TILMOCH_API_KEY=(.+)$/m.exec(readFileSync(vars, 'utf8'));
  if (!m) throw new Error('translate-uz: no TILMOCH_API_KEY (environment or .dev.vars)');
  return m[1].trim();
}

// Russian → Uzbek (Latin), a batch at a time: 5000 characters a request at most,
// 50 requests a minute. Each batch is handed to `done` as it comes, so what was
// paid for is kept even when a later request fails (402: the balance ran out).
async function tilmoch(strings, format, done) {
  const key = apiKey();
  let batch = [];
  let size = 0;
  const send = async () => {
    if (!batch.length) return;
    const body = { texts: batch, source_lang: 'rus_Cyrl', target_lang: 'uzn_Latn', model: MODEL };
    if (format) body.format = format;
    const r = await fetch(API, { method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`translate-uz: Tilmoch answered ${r.status}: ${plain(await r.text())}`);
    const data = await r.json();
    if (!Array.isArray(data.translated_texts) || data.translated_texts.length !== batch.length) throw new Error('translate-uz: Tilmoch returned another number of texts');
    done(batch, data.translated_texts);
    batch = [];
    size = 0;
    await new Promise((ok) => setTimeout(ok, 1300));
  };
  for (const s of strings) {
    if (size + s.length > 4500) await send();
    batch.push(s);
    size += s.length;
  }
  await send();
}

// --- main ---------------------------------------------------------------------

export function loadMemory() {
  const path = resolve(ROOT, MEMORY);
  const m = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  return { about: m.about, model: m.model || MODEL, html: m.html || {}, text: m.text || {} };
}

function saveMemory(memory, used) {
  // The strings in the order the page uses them; what the page no longer has goes.
  const keep = (map, keys) => Object.fromEntries([...keys].filter((k) => k in map).map((k) => [k, map[k]]));
  const out = {
    about: 'The Uzbek (Latin) translation of /privacy: Russian string → Uzbek. Edit a value to correct the translation; scripts/translate-uz.mjs --write rebuilds uz/privacy.html. Keys are the Russian runs of privacy.html with numbered stand-ins for their tags.',
    model: memory.model,
    html: keep(memory.html, used.html),
    text: keep(memory.text, used.text),
  };
  mkdirSync(dirname(resolve(ROOT, MEMORY)), { recursive: true });
  writeFileSync(resolve(ROOT, MEMORY), JSON.stringify(out, null, 2) + '\n');
}

async function main() {
  const mode = ['--translate', '--write', '--check'].find((a) => process.argv.includes(a));
  if (!mode) {
    console.error('usage: node scripts/translate-uz.mjs --translate | --write | --check');
    process.exit(2);
  }
  const ru = read(SRC);
  const memory = loadMemory();
  let result = build(ru, memory);
  const missing = () => result.missing.html.size + result.missing.text.size;

  if (mode === '--translate' && missing()) {
    const html = [...result.missing.html];
    const text = [...result.missing.text];
    const chars = [...html, ...text].reduce((n, s) => n + s.length, 0);
    console.log(`translate-uz: asking Tilmoch (${MODEL}) for ${html.length} runs and ${text.length} texts, ${chars} characters`);
    const store = (map, fix) => (keys, uz) => {
      // A no-break space comes back as a character; the typography pass sets its own.
      keys.forEach((k, i) => { map[k] = fix(names(String(uz[i]).split(NBSP).join(' ').trim())); });
      saveMemory(memory, result.used);
    };
    try {
      if (html.length) await tilmoch(html, 'html', store(memory.html, apostrophesHtml));
      if (text.length) await tilmoch(text, null, store(memory.text, apostrophes));
    } catch (e) {
      const got = html.concat(text).filter((k) => k in memory.html || k in memory.text).length;
      console.error(`${plain(e.message, 500)}\n  kept ${got} of ${html.length + text.length} translations in ${MEMORY}; run --translate again to ask for the rest`);
      process.exit(1);
    }
    result = build(ru, memory);
  }
  if (missing()) {
    const list = [...result.missing.html, ...result.missing.text].slice(0, 10).map((s) => '  · ' + s.slice(0, 100)).join('\n');
    console.error(`translate-uz: ${missing()} strings of privacy.html have no Uzbek yet:\n${list}\n  run: node scripts/translate-uz.mjs --translate`);
    process.exit(1);
  }
  const path = resolve(ROOT, OUT);
  if (mode === '--check') {
    if (!existsSync(path) || readFileSync(path, 'utf8') !== result.html) {
      console.error('translate-uz: uz/privacy.html is not the build of privacy.html and the memory\n  run: node scripts/translate-uz.mjs --write');
      process.exit(1);
    }
    console.log('translate-uz: uz/privacy.html is current');
    return;
  }
  saveMemory(memory, result.used);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, result.html);
  console.log(`translate-uz: wrote ${OUT} (${result.used.html.size} runs, ${result.used.text.size} texts)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(plain(e.message, 500)); process.exit(1); });
}
