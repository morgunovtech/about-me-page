#!/usr/bin/env node
// Read-only check of the live content against git (v4.13.0, owner: «сверка
// живого KV с seed»). A KV doc wins over content.seed.json, so a change merged
// into the seed reaches the live page only through `kv-push.mjs` or an /admin
// Save, and an /admin edit never reaches git by itself. This lists, page by
// page, every field where the live doc and the seed differ — the two
// directions look the same here, the dry run of kv-push.mjs tells them apart —
// and how fresh the numbers pushed from outside and the records the edge
// keeps by itself (stats:products, stats:kit) are.
//
//   node scripts/kv-drift.mjs     # exit 0 when in step, 1 on drift or stale numbers
//
// Run by the weekly /repo-check. Zero dependencies; reads KV through
// `npx wrangler` (your wrangler login). Writes nothing.
import { CHANNELS, sampleStatus } from '../functions/_lib/ingest.js';
import { SITE, PAGES, kvGet, readSeed, shortPair, fieldDiff } from './kv-lib.mjs';

// SocialTracker pushes once a day; two days without a push is a stop.
const STALE_HOURS = 48;

const seed = readSeed();
let problems = 0;

for (const page of [...PAGES, 'notes']) {
  const key = `${SITE}:${page}`;
  const live = kvGet(key);
  if (!live) {
    console.log(`ok     ${page}: no KV doc — the page renders from the seed`);
    continue;
  }
  const diff = fieldDiff(live, seed[page]);
  if (!diff.length) {
    console.log(`ok     ${page}: KV rev ${live.rev} matches the seed`);
    continue;
  }
  problems++;
  console.log(`DRIFT  ${page}: KV rev ${live.rev} (${live.updatedAt || '?'}) differs from the seed in ${diff.length} field(s):`);
  for (const [k, kv, sd] of diff) {
    const [a, b] = shortPair(kv, sd);
    console.log(`         ${k}\n           KV   ${a}\n           seed ${b}`);
  }
  console.log(`       → the seed is newer: node scripts/kv-push.mjs ${page} (dry run, then --yes); an /admin edit is newer: copy it into content.seed.json`);
}

const subs = kvGet('stats:subscribers');
if (!subs) {
  problems++;
  console.log('STALE  stats:subscribers: no record — SocialTracker has never pushed');
} else {
  const hours = (Date.now() - Date.parse(subs.updatedAt)) / 36e5;
  const delivered = Number.isFinite(hours) && hours >= -5 / 60 && hours < STALE_HOURS;
  if (!delivered) problems++;
  console.log(`${delivered ? 'ok    ' : 'STALE '} stats:subscribers delivery: ${subs.updatedAt}`);
  const enabled = subs.enabled ?? CHANNELS.filter(ch => subs[ch] != null);
  for (const ch of enabled) {
    const state = sampleStatus(subs, ch);
    if (state !== 'fresh') problems++;
    console.log(`${state === 'fresh' ? 'ok    ' : 'CHECK '} stats:subscribers ${ch}: ${state} · ${subs[ch] ?? '—'} · ${subs.samples?.[ch]?.collectedAt ?? 'undated'}`);
  }
}

// The records the edge keeps by itself (v4.14.0, v4.15.0): the product cards
// from GitHub, refreshed hourly on a visit; the date of the last green weekly
// check of the kit's links (stale when no run has passed for two weeks: a
// link is broken, or the workflow stopped).
const age = (iso) => (Date.now() - Date.parse(iso)) / 36e5;
const products = kvGet('stats:products');
if (!products) {
  console.log('ok     stats:products: no record yet — the cards show the doc until a visit fills it');
} else {
  const h = age(products.fetchedAt);
  const ok = Number.isFinite(h) && h <= 48;
  if (!ok) problems++;
  const repos = Object.entries(products.items || {}).map(([r, e]) => `${r.split('/')[1]} ${e.version || '?'}`).join(' · ');
  console.log(`${ok ? 'ok    ' : 'STALE '} stats:products: fetched ${products.fetchedAt} (${Number.isFinite(h) ? Math.round(h) + ' h ago' : 'unknown'}) — ${repos}`);
}
const kit = kvGet('stats:kit');
// Why the last ask of GitHub gave no date (v4.15.1): an HTTP status (403 — the
// shared rate limit without GITHUB_API_TOKEN), 'no-run', 'bad-answer', 'network'.
const why = kit && kit.error ? ` · last try ${kit.triedAt || '?'} failed: ${kit.error}` : '';
if (!kit || !kit.checkedAt) {
  console.log(`ok     stats:kit: no green run read yet — /privacy shows the doc's own date${why}`);
} else {
  const d = age(kit.checkedAt) / 24;
  const ok = Number.isFinite(d) && d <= 15;
  if (!ok) problems++;
  console.log(`${ok ? 'ok    ' : 'STALE '} stats:kit: links last checked ${kit.checkedAt.slice(0, 10)} (${Number.isFinite(d) ? Math.round(d) + ' d ago' : 'unknown'})${ok ? '' : ' — see the Kit links runs on GitHub'}${why}`);
}

process.exit(problems ? 1 : 0);
