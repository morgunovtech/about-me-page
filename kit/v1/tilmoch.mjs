#!/usr/bin/env node
/**
 * tilmoch.mjs — Russian → Uzbek (Latin) through Tilmoch (tahrirchi.uz), with a translation memory.
 * A file of the layer itself (https://s.morgunov.tech/kit/v1/tilmoch.mjs): a service lists it in
 * its `ds.json`, so the tool arrives and is renewed the way the stylesheets are.
 *
 * Two halves. The library — what every Uzbek text of the family goes through:
 *
 *   translate(strings, { format, key, onBatch })   Tilmoch's better model, `sayqalchi`, a batch of
 *                                      up to 4 500 characters a request, 50 requests a minute;
 *                                      `onBatch(sent, got)` keeps each batch as it comes, so what
 *                                      was paid for survives a later failure (402: the balance ran out)
 *   apostrophes(text), apostrophesHtml(html)   o‘ g‘ with U+2018, the glottal stop with U+2019
 *   apiKey(root)                       TILMOCH_API_KEY from the environment, else from root/.dev.vars
 *   plain(s)                           text from outside (an answer, an error) as one line of a log
 *
 * And the tool for a service's dictionaries — JSON files of Russian strings, flat or nested. A
 * dictionary in Uzbek is built from the Russian one and a translation memory: a JSON file that
 * maps every Russian string to its Uzbek. A string the memory has is never sent again, so a
 * correction by a native speaker — made in the memory, never in the built file — survives every
 * rebuild, and a string that changed in Russian is the only thing asked for. `ds.json` names them:
 *
 *   "translate": [
 *     { "from": "public/locales/ru.json", "to": "public/locales/uz.json", "memory": "scripts/uz/locales.json" }
 *   ]
 *
 *   node scripts/tilmoch.mjs --translate [manifest]   ask Tilmoch for what the memory lacks, save, write
 *   node scripts/tilmoch.mjs --write [manifest]       write the Uzbek dictionaries from the memory (offline)
 *   node scripts/tilmoch.mjs --check [manifest]       CI: exit 1 when a string has no Uzbek or a file drifted
 *
 * A string without Cyrillic (a name, a number, an address) is copied as it is. A `{placeholder}`
 * and an HTML tag travel to the translator as numbered stand-ins (`<span data-i="0"></span>`,
 * `<a data-i="1">`) and come back as they were; one that does not come back stops the run. The
 * key the memory keeps is the Russian string itself, so the memory reads as a glossary.
 *
 * The key is the owner's and paid for: it is never written to a file, a page or a log. Nothing in
 * the manifest is trusted: every path stays inside the manifest's folder, symlinks resolved.
 *
 * Node >= 22, ESM, no deps, names no service. The pure functions are exported for
 * about-me-page tests/tilmoch.test.mjs; the CLI runs only when the file is executed.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const API = 'https://websocket.tahrirchi.uz/translate-v2';
export const MODEL = 'sayqalchi'; // Tilmoch's better model (0.35 UZS a character)
const BATCH = 4500; // characters a request; Tilmoch takes 5 000
const PAUSE = 1300; // ms between requests: under 50 a minute

const CYR = /[\u0400-\u04ff]/;
// A tag has a name right after «<» or «</»: «Число < 10 и > 2» is text, not a tag.
// The name ends at a space, «/» or «>», so the name and the attributes never compete (linear).
const TAG = /(<\/?[a-zA-Z][\w-]*(?:[\s/](?:[^<>"']|"[^"]*"|'[^']*')*)?>)/;
const nameOf = (tag) => (/^<\/?([a-zA-Z][\w-]*)/.exec(tag) || [])[1]?.toLowerCase() || '';
const VOID = new Set(['br', 'wbr', 'img', 'input', 'meta', 'link', 'hr', 'source']);

// Uzbek Latin writes o‘ / g‘ with an opening quote and the glottal stop (tutuq belgisi) with a
// closing one — ‘ U+2018 and ’ U+2019, as Uzbek sites and Tilmoch itself do. The «proper»
// modifier letters U+02BB / U+02BC are spacing letters 0.6 em wide in IBM Plex: «ko \u02bb rinib»
// fell apart. A translator returns any of ' ‘ ’ ` \u02bb \u02bc.
const OKINA = String.fromCharCode(0x2018);
const TUTUQ = String.fromCharCode(0x2019);
const NBSP = String.fromCharCode(0xa0);
const NBHY = String.fromCharCode(0x2011);
const WJ = String.fromCharCode(0x2060);

/** Uzbek apostrophes: o‘ g‘ (U+2018), every other letter’s glottal stop (U+2019). */
export function apostrophes(text) {
  return String(text).replace(/(\p{L})['`\u2018\u2019\u02bb\u02bc](?=\p{L})/gu, (m, ch) => ch + (/[oOgG]/.test(ch) ? OKINA : TUTUQ));
}

/** The same, for the text of an HTML fragment only: a tag keeps its attributes as they were. */
export const apostrophesHtml = (html) => String(html).split(TAG).map((p, i) => (i % 2 ? p : apostrophes(p))).join('');

/**
 * Text that came from outside — Tilmoch's answer, the message of an error that quotes it — as one
 * line of a log: every control character (a line break, ESC, the C1 set, the Unicode line
 * separators) becomes a space, and the line is cut. An answer printed as it came could add lines
 * to the log or drive the terminal with escape sequences.
 */
export const plain = (s, max = 300) => String(s).replace(/[\r\n\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').trim().slice(0, max);

/** The key: TILMOCH_API_KEY from the environment, else the line of `root/.dev.vars` (never committed). */
export function apiKey(root = process.cwd(), env = process.env) {
  if (env.TILMOCH_API_KEY && env.TILMOCH_API_KEY.trim()) return env.TILMOCH_API_KEY.trim();
  const vars = path.join(root, '.dev.vars');
  const m = existsSync(vars) && /^TILMOCH_API_KEY=(.+)$/m.exec(readFileSync(vars, 'utf8'));
  if (!m) throw new Error('tilmoch: no TILMOCH_API_KEY (environment or .dev.vars)');
  return m[1].trim();
}

/**
 * Russian → Uzbek (Latin), in batches. `format: 'html'` keeps tags. → the translations, in order.
 * `onBatch(sent, got)` sees every batch as it arrives; `fetchImpl` and `pause` are for tests.
 */
// When the last request of this process left: the pause holds across calls, so a run over many
// dictionaries stays under Tilmoch's 50 requests a minute too.
let lastRequest = 0;

export async function translate(strings, { format, key, model = MODEL, onBatch, fetchImpl = fetch, pause = PAUSE } = {}) {
  // One string over the batch limit would go alone in a request Tilmoch refuses: stop before paying.
  const long = strings.find((s) => s.length > BATCH);
  if (long !== undefined) throw new Error(`tilmoch: a string of ${long.length} characters is over the ${BATCH} a request — split it in the dictionary: «${plain(long, 80)}»`);
  const out = [];
  let batch = [];
  let size = 0;
  const send = async () => {
    if (!batch.length) return;
    const wait = lastRequest + pause - Date.now();
    if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
    lastRequest = Date.now();
    const body = { texts: batch, source_lang: 'rus_Cyrl', target_lang: 'uzn_Latn', model };
    if (format) body.format = format;
    const r = await fetchImpl(API, { method: 'POST', headers: { Authorization: key ?? apiKey(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`tilmoch: Tilmoch answered ${r.status}: ${plain(await r.text())}`);
    const data = await r.json();
    if (!Array.isArray(data?.translated_texts) || data.translated_texts.length !== batch.length) throw new Error('tilmoch: Tilmoch returned another number of texts');
    const got = data.translated_texts.map(String);
    out.push(...got);
    onBatch?.(batch, got);
    batch = [];
    size = 0;
  };
  for (const s of strings) {
    if (size + s.length > BATCH) await send();
    batch.push(s);
    size += s.length;
  }
  await send();
  return out;
}

// --- one string of a dictionary ------------------------------------------------------------------

const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/**
 * What goes to Tilmoch for one Russian string: its tags and {placeholders} as numbered stand-ins.
 * → { text, format, originals, html } — `format` 'html' when there is a stand-in, null for plain
 * text; `html` when the string itself is HTML (its entities stay entities).
 * Invisible characters (a no-break space, a no-break hyphen, a word joiner) go as plain ones.
 */
export function standIns(ru) {
  const flat = ru.split(NBSP).join(' ').split(NBHY).join('-').split(WJ).join('');
  const html = TAG.test(flat);
  const originals = [];
  const kinds = []; // 'atom' — <span data-i></span> stands for it whole; 'open' — an opening tag
  const closes = []; // the closing tags the text carries, by name: each must come back
  const pieces = [];
  flat.split(TAG).forEach((part, i) => {
    if (i % 2) {
      if (part[1] === '/') { closes.push(nameOf(part)); pieces.push([`</${nameOf(part)}>`]); }
      else if (VOID.has(nameOf(part)) || part.endsWith('/>')) { pieces.push([`<span data-i="${originals.length}"></span>`]); originals.push(part); kinds.push('atom'); }
      else { pieces.push([`<${nameOf(part)} data-i="${originals.length}">`]); originals.push(part); kinds.push('open'); }
      return;
    }
    part.split(/(\{[A-Za-z_][\w.]*\})/).forEach((bit, j) => {
      if (j % 2) { originals.push(bit); kinds.push('atom'); pieces.push([`<span data-i="${originals.length - 1}"></span>`]); }
      else pieces.push([bit, true]);
    });
  });
  // Text is escaped only when it goes as HTML (a stand-in in it) and was not HTML already.
  const escape = originals.length && !html;
  const text = pieces.map(([bit, isText]) => (isText && escape ? escapeText(bit) : bit)).join('');
  return { text, format: originals.length ? 'html' : null, originals, kinds, closes: closes.sort((a, b) => a.localeCompare(b)), html };
}

/** Tilmoch's answer with the real tags and placeholders back. Every stand-in must come back once. */
// While the text is unescaped, a stand-in waits as its number between two U+E000: a character of
// the Private Use Area, which no translation and no HTML entity produces.
const SLOT = '\ue000';
const SLOTS = /\ue000(\d+)\ue000/g;

export function restore(uz, { format, originals, kinds = [], closes = [], html }, ru = '') {
  let out = String(uz).split(NBSP).join(' ').trim();
  if (!format) return apostrophes(out);
  const seen = new Set();
  const plainText = !html;
  out = out.replace(/<span data-i="(\d+)"><\/span>|<([a-z][\w-]*) data-i="(\d+)">/g, (m, atom, name, k) => {
    const i = Number(atom ?? k);
    if (seen.has(i) || !(i in originals) || (atom === undefined && kinds[i] === 'atom')) throw new Error(`tilmoch: a stand-in of «${plain(ru, 80)}» came back twice or unknown`);
    seen.add(i);
    // An empty element of the source (<span></span>) reads like an atom: its closing tag stays.
    return atom !== undefined && kinds[i] === 'open' ? `${SLOT}${i}${SLOT}</span>` : `${SLOT}${i}${SLOT}`;
  });
  if (seen.size !== originals.length) throw new Error(`tilmoch: the translation of «${plain(ru, 80)}» lost a tag or a placeholder`);
  // An HTML string gets back exactly its closing tags (a plain one may have none: the check below).
  const closed = [...out.matchAll(/<\/([a-zA-Z][\w-]*)\s*>/g)].map((m) => m[1].toLowerCase()).sort((a, b) => a.localeCompare(b));
  if (!plainText && closed.join() !== closes.join()) throw new Error(`tilmoch: the translation of «${plain(ru, 80)}» lost or added a closing tag`);
  // A string that was plain text keeps no tag of the translator's and none of its entities.
  if (plainText) {
    if (TAG.test(out)) throw new Error(`tilmoch: the translation of «${plain(ru, 80)}» brought a tag of its own`);
    out = unescapeText(out);
  }
  out = plainText ? apostrophes(out) : apostrophesHtml(out);
  return out.replace(SLOTS, (m, i) => originals[Number(i)]);
}

// --- a dictionary --------------------------------------------------------------------------------

// A number and its suffix («12-belgi», «2025-yil») do not break after the hyphen.
const tie = (s) => s.split(TAG).map((p, i) => (i % 2 ? p : p.replace(/(\d)-(?=\p{L})/gu, '$1' + NBHY))).join('');

/**
 * The Uzbek dictionary from the Russian one and the memory (`{ strings: { ru: uz } }`).
 * → { uz, used, missing } — `missing` the Russian strings the memory lacks (they stay Russian).
 */
export function buildDictionary(ru, memory) {
  const used = new Set();
  const missing = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    if (typeof v !== 'string' || !CYR.test(v)) return v;
    used.add(v);
    if (!Object.hasOwn(memory.strings, v)) { missing.add(v); return v; }
    return tie(memory.strings[v]);
  };
  return { uz: walk(ru), used, missing };
}

/** The memory's strings, translated for `missing`, kept batch by batch through `save`. */
export async function fill(memory, missing, { key, save = () => {}, fetchImpl, pause } = {}) {
  const items = [...missing].map((ru) => ({ ru, ...standIns(ru) }));
  let chars = 0;
  for (const format of [null, 'html']) {
    const group = items.filter((x) => x.format === format);
    if (!group.length) continue;
    let at = 0;
    await translate(group.map((x) => x.text), {
      format, key, fetchImpl, pause,
      onBatch: (sent, got) => {
        // What came back whole is kept and saved before a broken one stops the run: it was paid for.
        let broken;
        got.forEach((uz, i) => {
          const item = group[at + i];
          try { memory.strings[item.ru] = restore(uz, item, item.ru); } catch (error) { broken ??= error; }
        });
        at += sent.length;
        chars += sent.reduce((n, s) => n + s.length, 0);
        save();
        if (broken) throw broken;
      }
    });
  }
  return chars;
}

// A JSON file as the family writes it: two spaces, invisible characters as escapes.
const INVISIBLE = /[\u00a0\u2011\u2060]/g;
export const writeJson = (value) => JSON.stringify(value, null, 2).replace(INVISIBLE, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n';

/** The memory as a file: the strings in the order the dictionary uses them, what it no longer has gone. */
export function memoryFile(memory, used, from) {
  return {
    about: `The Uzbek (Latin) translation of ${from}: Russian string → Uzbek. Edit a value to correct the translation, never the built file; tilmoch.mjs --write rebuilds it.`,
    model: memory.model || MODEL,
    strings: Object.fromEntries([...used].filter((k) => Object.hasOwn(memory.strings, k)).map((k) => [k, memory.strings[k]]))
  };
}

// --- the manifest --------------------------------------------------------------------------------

/** What is wrong with the `translate` key of a manifest, one line each; none when the tool may go on. */
export function configFindings(list) {
  if (!Array.isArray(list) || !list.length) return ['ds.json has no «translate» list: [{ "from": "…/ru.json", "to": "…/uz.json", "memory": "…" }]'];
  const out = [];
  list.forEach((entry, i) => {
    for (const key of ['from', 'to', 'memory']) {
      const value = entry?.[key];
      if (typeof value !== 'string' || !value || path.posix.isAbsolute(value) || value.split(/[\\/]/).includes('..') || !value.endsWith('.json')) {
        out.push(`«translate[${i}].${key}» is a .json path inside the repository: ${JSON.stringify(value)}`);
      }
    }
    if (entry?.from && entry.from === entry.to) out.push(`«translate[${i}]»: «to» is not «from»`);
  });
  return out;
}

// `file` with its symlinks — or those of its nearest existing folder — resolved: one file, one name.
function canonical(root, file) {
  let at = path.resolve(root, file);
  const rest = [];
  while (!lstatSync(at, { throwIfNoEntry: false })) { rest.unshift(path.basename(at)); at = path.dirname(at); }
  try { return path.join(realpathSync(at), ...rest); } catch { return path.join(at, ...rest); }
}

/** Two roles on one file: a source written over, or a memory two dictionaries prune. → findings. */
export function collisionFindings(list, name = (f) => f) {
  const out = [];
  const owners = new Map();
  list.forEach((entry, i) => {
    for (const key of ['from', 'to', 'memory']) {
      const id = name(entry[key]);
      const other = owners.get(id);
      if (other && !(other.key === 'from' && key === 'from')) out.push(`«translate[${i}].${key}» is the same file as «translate[${other.i}].${other.key}»: ${entry[key]}`);
      else if (!other) owners.set(id, { i, key });
    }
  });
  return out;
}

// `file` inside `root` once its symlinks — or those of its nearest existing folder — are resolved.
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

const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);

async function main(argv) {
  const [mode, manifestArg = 'ds.json'] = argv;
  if (!['--translate', '--write', '--check'].includes(mode)) {
    console.error('usage: node scripts/tilmoch.mjs --translate | --write | --check [manifest, default ./ds.json]');
    return 2;
  }
  const root = path.dirname(path.resolve(manifestArg));
  let list;
  try {
    list = JSON.parse(readFileSync(manifestArg, 'utf8')).translate;
  } catch (error) {
    console.error(`${manifestArg}: ${plain(error.message)}`);
    return 1;
  }
  const config = configFindings(list);
  const bad = [...config, ...(Array.isArray(list) ? list : []).flatMap((e) => ['from', 'to', 'memory'].filter((k) => typeof e?.[k] === 'string' && !staysInside(root, e[k])).map((k) => `${e[k]}: the path leads out of this repository (a symlink)`))];
  if (!config.length) bad.push(...collisionFindings(list, (f) => canonical(root, f)));
  if (bad.length) {
    for (const line of bad) console.error(line);
    return 1;
  }
  let failed = 0;
  let chars = 0;
  for (const entry of list) {
    const at = (f) => path.join(root, f);
    if (!existsSync(at(entry.from))) { console.error(`${entry.from}: no such file`); failed++; continue; }
    const ru = readJson(at(entry.from));
    const stored = readJson(at(entry.memory), {});
    const memory = { model: stored.model || MODEL, strings: stored.strings || {} };
    let result = buildDictionary(ru, memory);
    const save = () => {
      mkdirSync(path.dirname(at(entry.memory)), { recursive: true });
      writeFileSync(at(entry.memory), writeJson(memoryFile(memory, result.used, entry.from)));
    };
    if (mode === '--translate' && result.missing.size) {
      const size = [...result.missing].reduce((n, s) => n + s.length, 0);
      console.log(`tilmoch: ${entry.from}: asking Tilmoch (${MODEL}) for ${result.missing.size} strings, ${size} characters`);
      try {
        chars += await fill(memory, result.missing, { key: apiKey(root), save });
      } catch (error) {
        const got = [...result.missing].filter((k) => Object.hasOwn(memory.strings, k)).length;
        console.error(`${plain(error.message, 500)}\n  kept ${got} of ${result.missing.size} in ${entry.memory}; run --translate again for the rest`);
        return 1;
      }
      result = buildDictionary(ru, memory);
    }
    if (result.missing.size) {
      const sample = [...result.missing].slice(0, 10).map((s) => `  · ${plain(s, 100)}`).join('\n');
      console.error(`tilmoch: ${result.missing.size} strings of ${entry.from} have no Uzbek yet:\n${sample}\n  run: node scripts/tilmoch.mjs --translate`);
      failed++;
      continue;
    }
    const text = writeJson(result.uz);
    if (mode === '--check') {
      const memoryNow = existsSync(at(entry.memory)) ? readFileSync(at(entry.memory), 'utf8') : '';
      if (!existsSync(at(entry.to)) || readFileSync(at(entry.to), 'utf8') !== text) {
        console.error(`tilmoch: ${entry.to} is not the build of ${entry.from} and ${entry.memory} — run: node scripts/tilmoch.mjs --write`);
        failed++;
      } else if (memoryNow !== writeJson(memoryFile(memory, result.used, entry.from))) {
        console.error(`tilmoch: ${entry.memory} keeps strings ${entry.from} no longer has, or another order — run: node scripts/tilmoch.mjs --write`);
        failed++;
      } else console.log(`tilmoch: ${entry.to} — as built`);
      continue;
    }
    save();
    if (!existsSync(at(entry.to)) || readFileSync(at(entry.to), 'utf8') !== text) {
      mkdirSync(path.dirname(at(entry.to)), { recursive: true });
      writeFileSync(at(entry.to), text);
      console.log(`tilmoch: wrote ${entry.to} (${result.used.size} strings)`);
    }
  }
  if (mode === '--translate') console.log(`tilmoch: ${chars} characters sent to Tilmoch`);
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
