#!/usr/bin/env node
// Syncs the product cards of the SEED (content.seed.json → home.sections.products)
// with their GitHub repos. /privacy «Мои инструменты» shows these same cards — it
// names them by repo (v4.13.0) — so one sync covers both pages.
// Zero dependencies; reads the public raw files with Node's fetch, no login.
//
//   node scripts/sync-products.mjs           # dry run: prints what would change
//   node scripts/sync-products.mjs --write   # updates content.seed.json
//
// The live pages do not need it: since v4.14.0 the edge follows GitHub by
// itself (functions/_lib/products.js — a KV record refreshed at most once an
// hour), so nothing goes to KV from here — no kv-push.mjs for a version or a
// description. The seed still matters as the fallback (no KV, no network), as
// the static twins of the templates and as the source of /uz/privacy, which is
// static. So after --write: `node scripts/render-static.mjs --write`, then
// `node scripts/translate-uz.mjs --write` (`--translate` when a Russian
// description changed — the Uzbek page needs its translation).
//
// The rule is the edge's own, imported from functions/_lib/products.js, on the
// same files (README.md, README.ru.md, CHANGELOG.md, pyproject.toml,
// package.json of the main branch) — the seed and the live card cannot
// disagree. Per card with a `repo` field:
// - version: the highest the files declare (the first numbered CHANGELOG.md
//   heading, pyproject.toml, package.json), shown as vMAJOR.MINOR. No version
//   anywhere → the card keeps its own and a warning says so.
// - description: EN = README.md, RU = README.ru.md (the H1's part after «—»,
//   then the first paragraph). Updated only when BOTH exist, so the two
//   languages never drift apart; otherwise the card keeps its text and a
//   warning says which side is missing. Emoji and markdown are stripped (the
//   site has no emoji).
// The card order, names, tags, buttons and links are the seed's — edit them there.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fetchProductFiles, productFromFiles, readmeLead, versionFrom, PRODUCT_FILES } from '../functions/_lib/products.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SEED = resolve(ROOT, 'content.seed.json');
const WRITE = process.argv.includes('--write');

async function main() {
  const seed = JSON.parse(readFileSync(SEED, 'utf8'));
  const touched = new Set();
  const items = seed.home.sections.products.items.map((it) => ['home', it]);
  const repos = [...new Set(items.map(([, it]) => it.repo).filter(Boolean))];
  const files = new Map(await Promise.all(repos.map(async (r) => [r, await fetchProductFiles(r)])));
  let changed = 0;
  const warn = new Set();
  for (const [page, it] of items) {
    if (!it.repo) continue;
    const f = files.get(it.repo);
    if (!PRODUCT_FILES.some((name) => f[name] != null)) { warn.add(`${it.name}: ${it.repo} — no file reachable on raw.githubusercontent.com — skipped`); continue; }
    const v = versionFrom(f);
    if (!v) warn.add(`${it.name}: no version in CHANGELOG.md, pyproject.toml or package.json — kept ${it.version}`);
    else if (v.version !== it.version) {
      console.log(`${page} · ${it.name}: version ${it.version} → ${v.version} (${v.full}: ${v.sources.join(', ')})`);
      it.version = v.version;
      touched.add(page);
      changed++;
    }
    const { desc } = productFromFiles(f);
    if (!desc) {
      const missing = [!readmeLead(f['README.md']) && 'README.md (EN)', !readmeLead(f['README.ru.md']) && 'README.ru.md (RU)'];
      warn.add(`${it.name}: description kept — no lead (H1 + first paragraph) in ${missing.filter(Boolean).join(', ')}`);
      continue;
    }
    if (it.desc.en !== desc.en || it.desc.ru !== desc.ru) {
      console.log(`${page} · ${it.name}: description\n  EN ${it.desc.en}\n   → ${desc.en}\n  RU ${it.desc.ru}\n   → ${desc.ru}`);
      it.desc = desc;
      touched.add(page);
      changed++;
    }
  }
  for (const w of warn) console.log('warning: ' + w);
  if (!changed) console.log('the seed\'s products are in sync with GitHub');
  else if (WRITE) {
    writeFileSync(SEED, JSON.stringify(seed, null, 2) + '\n');
    console.log(`wrote ${changed} change(s) to content.seed.json — next: node scripts/render-static.mjs --write${
      // /privacy (and its Uzbek twin) shows these same cards
      touched.size ? ', then node scripts/translate-uz.mjs --write (--translate if a Russian description changed)' : ''
    }. The live cards follow GitHub by themselves: no kv-push.mjs.`);
  } else console.log(`${changed} change(s) — run with --write to apply`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
