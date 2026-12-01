#!/usr/bin/env node
// Read-only check of the live content against git (v4.13.0, owner: «сверка
// живого KV с seed»). A KV doc wins over content.seed.json, so a change merged
// into the seed reaches the live page only through `kv-push.mjs` or an /admin
// Save, and an /admin edit never reaches git by itself. This lists, page by
// page, every field where the live doc and the seed differ — the two
// directions look the same here, the dry run of kv-push.mjs tells them apart —
// and how fresh the numbers pushed from outside are.
//
//   node scripts/kv-drift.mjs     # exit 0 when in step, 1 on drift or stale numbers
//
// Run by the weekly /repo-check. Zero dependencies; reads KV through
// `npx wrangler` (your wrangler login). Writes nothing.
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
  const counts = ['telegram', 'linkedin', 'youtube', 'instagram'].filter((c) => subs[c] != null).map((c) => `${c} ${subs[c]}`).join(' · ');
  const held = subs.held ? ` · held: ${JSON.stringify(subs.held)}` : '';
  const ok = Number.isFinite(hours) && hours <= STALE_HOURS;
  if (!ok) problems++;
  console.log(`${ok ? 'ok    ' : 'STALE '} stats:subscribers: pushed ${subs.updatedAt} (${Number.isFinite(hours) ? Math.round(hours) + ' h ago' : 'unknown'}) — ${counts}${held}`);
}

process.exit(problems ? 1 : 0);
