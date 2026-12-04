#!/usr/bin/env node
// Deletes notes from production KV the way /admin's delete does
// (functions/admin/api/articles.js): the doc, every `:rev:<n>` copy and the
// `:revs` history, the note's row in the `articles` index, then the content
// version (the edge cache key) and an IndexNow ping for a published note, whose
// URL now answers 404. Made for the editorial cleanup of v4.17.0, when seven notes
// went at once; zero dependencies, KV through `npx wrangler` (your wrangler login).
//
//   node scripts/kv-delete-notes.mjs <slug> [<slug>…]         # dry run
//   node scripts/kv-delete-notes.mjs <slug> [<slug>…] --yes   # back up, then delete
//
// Before anything is written every slug's keys are backed up, as they are, to
// ~/ClaudeContext/about-me-page/backup-<date>/delete-<time>/, a new folder for
// every run, so a retry never overwrites the first copy (`--backup <dir>` for
// another place; never inside the repo — its root is the public site). A retry
// after a run that stopped half-way, with nothing left to delete, still bumps the
// content version (IndexNow is left to scripts/indexnow.mjs: a draft's slug is
// never announced). Backups are private: folders 0700, files 0600. The run refuses
// while anything still links to a note it deletes: another note's text, the
// seed (the «Избранное» list, a card's link) or a file of the site — remove the
// link first (a patch for kv-patch-notes.mjs), then delete.
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, wrangler, kvGet, kvPut, kvList, readSeed, backupBase } from './kv-lib.mjs';
import { articleKey, INDEX_KEY, validSlug } from '../functions/_lib/articles.js';
import { articlePaths, VERSION_KEY } from '../functions/_lib/cache.js';
import { indexNowUrls, pingIndexNow } from '../functions/_lib/indexnow.js';

// Does this text link to the note? Its path (/notes/<slug> or /en/notes/<slug>,
// any origin) and nothing longer: /notes/test does not match /notes/test2.
export function linksTo(text, slug) {
  const re = new RegExp(`/notes/${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`, 'i');
  return re.test(String(text || ''));
}

// Every string of a doc, depth-first — what a link could hide in (body, excerpt, cover, meta).
export function strings(o, out = []) {
  if (typeof o === 'string') out.push(o);
  else if (o && typeof o === 'object') for (const v of Object.values(o)) strings(v, out);
  return out;
}

// Files of the site that could carry a link to a note: what Cloudflare serves
// and what renders it. Internal folders and history are not the site.
const SKIP = new Set(['.git', '.claude', 'node_modules', 'docs', 'tests', 'scripts', '.shots', '.wrangler', 'ds']);
function siteFiles(dir = ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name === 'CHANGELOG.md' || name === 'CLAUDE.md') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) siteFiles(p, out);
    else if (/\.(html|js|json|txt|xml|md)$/.test(name)) out.push(p);
  }
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const YES = args.includes('--yes');
  const base = backupBase(args);
  const backupDir = join(base, `delete-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`);
  const slugs = [...new Set(args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--backup'))];
  if (!slugs.length || slugs.some((s) => !validSlug(s))) {
    console.error('usage: node scripts/kv-delete-notes.mjs <slug> [<slug>…] [--backup <dir>] [--yes]');
    process.exit(2);
  }

  const index = kvGet(INDEX_KEY) || [];
  const found = [];
  for (const slug of slugs) {
    const key = articleKey(slug);
    const doc = kvGet(key);
    const row = index.find((a) => a && a.slug === slug) || null;
    const extra = kvList(`${key}:`); // `:revs` and every `:rev:<n>`, listed or orphaned
    if (!doc && !row && !extra.length) { console.log(`${slug}: nothing in KV — skipped`); continue; }
    const title = (doc && doc.title && (doc.title.ru || doc.title.en)) || (row && row.title && (row.title.ru || row.title.en)) || '';
    console.log(`${slug} — ${doc ? doc.status : 'no doc'}${row ? ', in the index' : ''} — «${title}»`);
    console.log(`  keys: ${[doc ? key : null, ...extra].filter(Boolean).join(', ')}`);
    found.push({ slug, key, doc, row, extra });
  }
  if (!found.length) {
    if (!YES) return;
    // A retry of a run that stopped after its deletes: finish its tail.
    // No IndexNow here: with the docs gone a draft cannot be told from a published
    // note, and a draft's slug is not announced. `node scripts/indexnow.mjs --yes`.
    wrangler('put', VERSION_KEY, String(Date.now()));
    console.log('Nothing left to delete; content version bumped again. IndexNow: run node scripts/indexnow.mjs --yes.');
    return;
  }

  // Who still links to them: every other note, the seed, the site's files.
  const gone = new Set(found.map((f) => f.slug));
  const refs = [];
  for (const a of index) {
    if (!a || gone.has(a.slug)) continue;
    const d = kvGet(articleKey(a.slug));
    for (const s of gone) if (strings(d).some((t) => linksTo(t, s))) refs.push(`note ${a.slug} → ${s}`);
  }
  // «Избранное» names notes by slug, not by path.
  for (const s of readSeed().notes?.featured || []) if (gone.has(s)) refs.push(`content.seed.json notes.featured → ${s}`);
  for (const f of siteFiles()) {
    const text = readFileSync(f, 'utf8');
    for (const s of gone) if (linksTo(text, s)) refs.push(`${f.slice(ROOT.length + 1)} → ${s}`);
  }
  if (refs.length) {
    console.log('\nStill linked — remove these links first, nothing is deleted:');
    for (const r of refs) console.log('  ' + r);
    process.exit(1);
  }
  console.log(`\nNo note, seed entry or site file links to them.`);

  if (!YES) {
    console.log(`Dry run. With --yes: back up to ${backupDir}, then delete ${found.length} note(s).`);
    return;
  }

  mkdirSync(base, { recursive: true, mode: 0o700 });
  mkdirSync(backupDir, { mode: 0o700 }); // a new folder: throws rather than overwrite a backup
  for (const f of found) {
    const saved = { key: f.key, doc: f.doc, indexRow: f.row, keys: {} };
    for (const k of f.extra) saved.keys[k] = kvGet(k);
    writeFileSync(join(backupDir, `${f.slug}.json`), JSON.stringify(saved, null, 2), { mode: 0o600 });
  }
  writeFileSync(join(backupDir, 'articles-index.json'), JSON.stringify(index, null, 2), { mode: 0o600 });
  console.log(`Backed up to ${backupDir}.`);

  for (const f of found) {
    for (const k of f.extra) wrangler('delete', k);
    if (f.doc) wrangler('delete', f.key);
    console.log(`deleted ${f.slug} (${f.extra.length + (f.doc ? 1 : 0)} key(s))`);
  }
  // The index last, read again right before the write: one doc for all notes.
  const now = kvGet(INDEX_KEY) || [];
  kvPut(INDEX_KEY, now.filter((a) => !(a && gone.has(a.slug))));
  // As purge() does: a new content version is a new edge cache key everywhere.
  wrangler('put', VERSION_KEY, String(Date.now()));
  console.log(`The index has ${now.length} → ${now.filter((a) => !(a && gone.has(a.slug))).length} row(s); content version bumped.`);

  const published = found.filter((f) => (f.doc && f.doc.status === 'published') || (f.row && f.row.status === 'published'));
  if (!published.length) return;
  const urls = indexNowUrls(published.flatMap((f) => articlePaths(f.slug)));
  return pingIndexNow(urls).then((ok) => console.log(`IndexNow: ${urls.length} URL(s) — ${ok ? 'accepted' : 'NOT accepted; the engines learn the 404s on their next crawl'}`));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
