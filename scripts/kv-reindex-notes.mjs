#!/usr/bin/env node
// Rebuilds every row of the notes index (`s.morgunov.tech:articles`) from its
// note's doc with the Worker's own indexEntry() — the row an /admin Save would
// write. For a field the index gains after the notes were written: reading time
// (`readingMinutes`, v4.17.0) is computed on a Save, so the notes saved before it
// have none until this runs. Only the index is written: no doc, no revision, no
// rev number changes. Zero dependencies, KV through `npx wrangler`.
//
//   node scripts/kv-reindex-notes.mjs          # dry run: what changes in which row
//   node scripts/kv-reindex-notes.mjs --yes    # back up the index, then write it
//
// The old index is backed up to ~/ClaudeContext/about-me-page/backup-<date>/
// (`--backup <dir>` for another place). The index is read again right before the
// write; if it changed meanwhile (an /admin Save), nothing is written — run again.
// The feed updates within 300 s (edge cache).
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kvGet, kvPut, fieldDiff, shortPair } from './kv-lib.mjs';
import { articleKey, INDEX_KEY, indexEntry } from '../functions/_lib/articles.js';

// Pure: the new index and what changed. A row whose doc is gone stays as it is
// (reported): deleting is kv-delete-notes.mjs's job, not this one's.
export function reindex(index, docs) {
  const changes = [];
  const missing = [];
  const out = (index || []).map((row) => {
    const doc = row && docs[row.slug];
    if (!doc) { if (row) missing.push(row.slug); return row; }
    const next = indexEntry(doc);
    const diff = fieldDiff(row, next);
    if (diff.length) changes.push({ slug: row.slug, diff });
    return diff.length ? next : row;
  });
  return { index: out, changes, missing };
}

function main() {
  const args = process.argv.slice(2);
  const YES = args.includes('--yes');
  const b = args.indexOf('--backup');
  const backupDir = b >= 0 ? resolve(args[b + 1] || '') : join(homedir(), 'ClaudeContext', 'about-me-page', `backup-${new Date().toISOString().slice(0, 10)}`);

  const index = kvGet(INDEX_KEY) || [];
  const docs = {};
  for (const row of index) if (row && row.slug) docs[row.slug] = kvGet(articleKey(row.slug));
  const { index: next, changes, missing } = reindex(index, docs);

  for (const c of changes) {
    console.log(`${c.slug}`);
    for (const [path, a, b2] of c.diff) {
      const [x, y] = shortPair(a, b2);
      console.log(`  ${path}: ${x} → ${y}`);
    }
  }
  for (const s of missing) console.log(`${s}: no doc in KV — row kept as is`);
  console.log(`\n${index.length} row(s): ${changes.length} to rewrite, ${missing.length} without a doc.`);
  if (!changes.length) return;
  if (!YES) { console.log('Dry run. Run with --yes to write the index.'); return; }

  const now = kvGet(INDEX_KEY) || [];
  if (JSON.stringify(now) !== JSON.stringify(index)) {
    console.log('The index changed while this ran (an /admin Save?) — nothing written, run again.');
    process.exit(1);
  }
  mkdirSync(backupDir, { recursive: true });
  const f = join(backupDir, `articles-index-before-reindex-${Date.now()}.json`);
  writeFileSync(f, JSON.stringify(index, null, 2));
  kvPut(INDEX_KEY, next);
  console.log(`Wrote the index (${changes.length} row(s) rewritten); the old one is in ${f}.`);
  console.log('The feed updates within 300 s (edge cache).');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
