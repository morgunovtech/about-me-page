// What the KV scripts share (kv-push.mjs writes a page's doc, kv-drift.mjs
// only reads, kv-reindex-notes.mjs and kv-delete-notes.mjs keep the notes):
// the production KV through `npx wrangler` (your wrangler login),
// and the field-by-field comparison of a doc with the seed.
import { readFileSync, writeFileSync, mkdtempSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join, relative, sep } from 'node:path';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SITE = 's.morgunov.tech';
// The pages the CMS manages (functions/_lib/content.js) and the seed-only notes doc.
export const PAGES = ['home', 'collaborate', 'consulting', 'uses', 'privacy'];

// npx by its full path — the one that ships with the Node running this script —
// not whatever a PATH entry happens to resolve first (as kv-patch-notes.mjs).
const NPX = join(dirname(process.execPath), process.platform === 'win32' ? 'npx.cmd' : 'npx');

export const wrangler = (...a) =>
  execFileSync(NPX, ['wrangler', 'kv', 'key', ...a, '--binding', 'CONTENT', '--remote'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });

// Writes a value as JSON through a temp file (`--path`: no size or quoting limits of argv).
let putDir = null;
export function kvPut(key, value) {
  putDir = putDir || mkdtempSync(join(tmpdir(), 'kv-put-'));
  const f = join(putDir, key.replace(/[^a-z0-9.-]/gi, '_') + '.json');
  writeFileSync(f, JSON.stringify(value));
  wrangler('put', key, '--path', f);
}

// The names of the keys that start with `prefix` (wrangler prints a JSON list).
export const kvList = (prefix) => JSON.parse(wrangler('list', '--prefix', prefix)).map((k) => k.name);

// A KV value as JSON, or null when the key does not exist.
export function kvGet(key) {
  try {
    return JSON.parse(wrangler('get', key));
  } catch (e) {
    if (/404|not found/i.test(String(e.stderr || e.message))) return null;
    throw new Error(`could not read ${key} from KV (is \`npx wrangler whoami\` logged in?)\n${e.stderr || e.message}`);
  }
}

// Where a KV script backs up what it overwrites or deletes: `--backup <dir>`, else
// ~/ClaudeContext/about-me-page/backup-<date>/. Never inside the repo — its root is
// the public site, and a backup holds drafts and revisions. Checked through
// symlinks on the nearest folder that exists.
export function backupBase(args) {
  const b = args.indexOf('--backup');
  const base = b >= 0 ? resolve(args[b + 1] || '') : join(homedir(), 'ClaudeContext', 'about-me-page', `backup-${new Date().toISOString().slice(0, 10)}`);
  let near = base;
  while (!existsSync(near)) near = dirname(near);
  const real = join(realpathSync(near), relative(near, base));
  const root = realpathSync(ROOT);
  if (real === root || real.startsWith(root + sep)) throw new Error(`--backup ${base} is inside the repo (the public site): pick a folder outside it`);
  return base;
}

export const readSeed = () => JSON.parse(readFileSync(resolve(ROOT, 'content.seed.json'), 'utf8'));

// The bookkeeping an /admin Save or a push writes: never a difference of content.
export const META = new Set(['rev', 'updatedAt', 'dateModified']);
export function leaves(o, p = '', out = {}) {
  if (o && typeof o === 'object') for (const k of Object.keys(o)) leaves(o[k], p ? `${p}.${k}` : k, out);
  else out[p] = o;
  return out;
}
export const short = (v) => (v === undefined ? '—' : JSON.stringify(v).slice(0, 140));

// Two long strings that differ deep inside: each from a little before the
// first difference, so a dry run shows the change, not the shared start.
export function shortPair(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return [short(a), short(b)];
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const from = Math.max(0, i - 40);
  const cut = (s) => (from ? '…' : '') + JSON.stringify(s.slice(from)).slice(0, 140);
  return [cut(a), cut(b)];
}

// The leaf paths where two docs differ, bookkeeping aside, as [path, a, b].
export function fieldDiff(a, b) {
  const la = leaves(a || {});
  const lb = leaves(b || {});
  return [...new Set([...Object.keys(la), ...Object.keys(lb)])]
    .filter((k) => !META.has(k) && JSON.stringify(la[k]) !== JSON.stringify(lb[k]))
    .map((k) => [k, la[k], lb[k]]);
}
