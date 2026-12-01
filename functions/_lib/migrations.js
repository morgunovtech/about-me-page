// Code-side fixes for content stored in KV. A doc saved to KV keeps winning
// over `content.seed.json`, so a copy fix made in code reaches the live page
// only through this table — until the next /admin Save persists the fixed
// text, after which the entry is dead and gets removed.
//
// On 2026-11-09 (v1.0.1) the home and about docs were saved with every earlier
// swap and read-time migration applied (`migration: 31` in the doc), and those
// swaps and migrations were removed. On 2026-11-25 (v4.0.1) the home doc was
// saved again through /admin (rev 34) with the entries of v1.5.0, v2.0.0 and
// v2.2.1 and the seed fill of v2.2.3 applied, and both tables were emptied
// again (the about doc went with v4.0.0). Their history is in git.
//
// Rules for a new entry: a pure string (or /g regex) swap, idempotent — a
// second pass must change nothing, so anchor a whole-field swap with ^…$ when
// the new text contains the old one — and check it against the live KV doc
// (`npx wrangler kv key get … --remote`), not a screenshot: owner text holds
// NBSPs. A change to a doc's shape needs a read-time migration instead.
// An entry names its page — `[from, to, page]` — so a swap never reaches a
// note: the /admin editor loads a note through loadDoc too, and a note's own
// «10 лет в IT» is the author's text, not a figure of the site.
//
// v4.13.0 emptied the table: the 55 swaps of v4.9.2–v4.10.4 matched nothing in
// the live home doc (rev 44, 2026-12-01) or the seed — the other pages have no
// KV doc. Their history is in git.
//
// No imports on purpose: Node tests load this file directly.

// v4.13.0 (owner, 2026-12-01): the figures the site counts (functions/_lib/facts.js).
// The home doc in KV names the years and the projects as typed numbers; these
// swaps put the placeholders in until `kv-push.mjs home` (or a Save) stores the
// seed's text — then remove them.
const STALE = [
  [/(?<![\d])10([ \u00a0])лет([ \u00a0])в([ \u00a0])IT/g, '{years}$2в$3IT', 'home'],
  [/(?<![\d])10([ \u00a0])years([ \u00a0])in([ \u00a0])tech/g, '{years}$2in$3tech', 'home'],
  [/^с[ \u00a0]2009[ \u00a0]·[ \u00a0]1[ \u00a0]продан[ \u00a0]·[ \u00a0]4[ \u00a0]работают$/g, 'с {since} · 1 продан · {live} работают', 'home'],
  [/^since[ \u00a0]2009[ \u00a0]·[ \u00a0]1[ \u00a0]sold[ \u00a0]·[ \u00a0]4[ \u00a0]live$/g, 'since {since} · 1 sold · {live} live', 'home'],
];

export function fixStaleContent(node, page) {
  const table = STALE.filter(([, , p]) => !p || p === page);
  return table.length ? swap(node, table) : node;
}

function swap(node, table) {
  if (Array.isArray(node)) {
    node.forEach((n) => swap(n, table));
    return node;
  }
  if (!node || typeof node !== 'object') return node;
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'string') {
      const fixed = table.reduce((s, [from, to]) => s.replaceAll(from, to), v);
      if (fixed !== v) node[k] = fixed;
    } else swap(v, table);
  }
  return node;
}

// Fields a renderer reads that a KV doc saved before they existed may lack:
// the seed supplies them, only when missing — never over what the owner saved —
// until the next /admin Save stores them with the doc. v2.2.2 moved the
// homepage /privacy link from the template into the products renderer, and
// the home doc in KV (rev 33) had no `sections.products.privacy`: the link
// vanished from the live page until v2.2.3 filled it here. The rev 34 Save
// (v4.0.1) stored it. v4.7.0 filled `stats.2.channels.instagram` (Instagram,
// a new channel of the subscribers stat) until `kv-push.mjs home` stored it
// with the doc (rev 42, 2026-11-27), so the table is empty again. An entry is
// { page: ['a.b.c'] }. v4.10.2 filled `stats.0.href` (the career link of the
// years) until the rev 44 push (2026-12-01) stored it.
// v4.13.0: the years and the projects are counted (facts.js) — the stat's
// `kind` says so, and the home doc in KV has none on either.
export const SEED_FILL = { home: ['stats.0.kind', 'stats.3.kind'] };

export function fillFromSeed(doc, page, from, table = SEED_FILL) {
  const paths = table[page];
  const src = from && from[page];
  if (!doc || !paths || !src || doc === src) return doc;
  for (const path of paths) {
    const keys = path.split('.');
    const value = keys.reduce((o, k) => (o == null ? undefined : o[k]), src);
    if (value === undefined) continue;
    let node = doc;
    for (const k of keys.slice(0, -1)) {
      if (node[k] == null || typeof node[k] !== 'object') { node = null; break; }
      node = node[k];
    }
    const last = keys[keys.length - 1];
    if (node && node[last] === undefined) node[last] = JSON.parse(JSON.stringify(value));
  }
  return doc;
}
