// Product cards ← GitHub, live (v4.13.0). The cards of the homepage «Свои
// проекты» and of /privacy «Мои инструменты» follow their repos by
// themselves: the edge keeps a small record in KV, `stats:products`
// (LIVE_KEY), with the version and the description of every repo a card
// names, and refreshes it from raw.githubusercontent.com at most once an hour,
// after the response (stale-while-revalidate). No GitHub API (rate-limited,
// needs a token), nothing on the client, no cookies.
//
// The rule lives here once; scripts/sync-products.mjs imports it for the seed
// (the fallback, the static twins and the /uz/privacy build), so the seed and
// the live card are computed by the same function from the same files:
// - description: EN = README.md, RU = README.ru.md, each the H1's part after
//   «—» and then the first paragraph, emoji and markdown stripped; taken only
//   when BOTH exist, so the two languages never drift apart;
// - version: the highest of the first numbered CHANGELOG.md heading,
//   pyproject.toml and package.json, shown as vMAJOR.MINOR.
// Order, names, tags, buttons and links stay the doc's.
//
// Fallback order: the live entry → the KV doc → the seed. Without KV or
// network the page renders exactly as the doc says. Only the public render
// (_middleware.js) applies the live entries: /admin loads, previews and saves
// the doc as it is.
import { ORIGIN } from './site.js';

export const LIVE_KEY = 'stats:products';
export const LOCK_KEY = 'stats:products:lock';
// A record younger than this is fresh: no refresh.
export const MAX_AGE = 3600; // seconds
// One refresh holds the lock this long, so the requests that find the record
// stale at the same time do not all fetch GitHub (KV's minimum TTL is 60 s).
export const LOCK_TTL = 300; // seconds
export const PRODUCT_FILES = ['README.md', 'README.ru.md', 'CHANGELOG.md', 'pyproject.toml', 'package.json'];

const RAW = 'https://raw.githubusercontent.com/';
const BRANCH = 'main'; // the branch the card's CHANGELOG link names (render.js)
// CHANGELOG.md is read from its head only: the newest version is its first
// numbered heading, and the files run to 140 KB.
const CHANGELOG_BYTES = 16384;
const TIMEOUT_MS = 10000;
// owner/name as GitHub spells them; never «.» or «..», which a URL would resolve.
const REPO = /^[A-Za-z0-9-]+\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;
const LIVE_VERSION = /^v\d+\.\d+$/;
// The doc sections whose items are product cards: home and /privacy.
const CARD_SECTIONS = ['products', 'tools'];

// --- text: the description from a README ---

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu;
export const plain = (s) =>
  String(s || '')
    .replace(EMOJI, '')
    .replace(/\[([^\]\n]{1,300})\]\([^)\s]{1,2000}\)/g, '$1') // [text](url) → text (bounded: no backtracking blow-up)
    .replace(/\*\*|__|`/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
export const sentence = (s) => (s && !/[.!?…]$/.test(s) ? s + '.' : s);

// The lead of a README, in either language: «H1 tail after —» + the first
// paragraph (a blockquote's «>» dropped). null when there is no H1 or no
// paragraph under it.
export function readmeLead(md) {
  const lines = String(md || '').split('\n');
  const h1 = lines.findIndex((l) => /^#\s/.test(l));
  if (h1 < 0) return null;
  const tail = (lines[h1].split(/\s—\s/)[1] || '').trim();
  const para = [];
  for (const l of lines.slice(h1 + 1)) {
    if (!l.trim()) { if (para.length) break; continue; }
    if (/^#{1,6}\s/.test(l)) break;
    para.push(l.replace(/^>\s?/, '').trim());
  }
  const body = plain(para.join(' '));
  if (!body) return null;
  const lead = tail ? sentence(plain(tail[0].toUpperCase() + tail.slice(1))) + ' ' : '';
  return sentence(lead + body);
}

// --- versions ---

const SEMVER = /v?(\d{1,9})\.(\d{1,9})(?:\.(\d{1,9}))?/;
export const parseVersion = (s) => {
  const m = SEMVER.exec(String(s || ''));
  return m ? [+m[1], +m[2], +(m[3] || 0)] : null;
};
export const cmpVersion = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// The highest version the files declare: `files` maps a file name to its text
// (null when missing); `extra` adds candidates of other sources as
// [{ src, raw }]. → { version: 'vX.Y', full: 'X.Y.Z', sources: [...] } | null.
export function versionFrom(files, extra = []) {
  const f = files || {};
  const found = [];
  const add = (src, raw) => { const v = parseVersion(raw); if (v) found.push({ src, v }); };
  for (const e of extra) add(e.src, e.raw);
  if (f['package.json']) { try { add('package.json', JSON.parse(f['package.json']).version); } catch { /* not JSON */ } }
  if (f['pyproject.toml']) add('pyproject.toml', (/^version\s*=\s*"([^"]+)"/m.exec(f['pyproject.toml']) || [])[1]);
  if (f['CHANGELOG.md']) add('CHANGELOG.md', (/^#{1,3}\s*\[?v?(\d+\.\d+(?:\.\d+)?)/m.exec(f['CHANGELOG.md']) || [])[1]);
  if (!found.length) return null;
  const best = found.reduce((a, b) => (cmpVersion(b.v, a.v) > 0 ? b : a), found[0]);
  return {
    version: `v${best.v[0]}.${best.v[1]}`,
    full: best.v.join('.'),
    sources: found.filter((x) => cmpVersion(x.v, best.v) === 0).map((x) => x.src),
  };
}

// What a card takes from its repo's files: { version?, desc?: { ru, en } }.
export function productFromFiles(files) {
  const f = files || {};
  const out = {};
  const v = versionFrom(f);
  if (v) out.version = v.version;
  const en = readmeLead(f['README.md']);
  const ru = readmeLead(f['README.ru.md']);
  if (en && ru) out.desc = { ru, en };
  return out;
}

// --- GitHub: raw files of the default branch, no API ---

async function fetchText(url, fetchImpl, bytes) {
  try {
    const init = { headers: bytes ? { range: `bytes=0-${bytes - 1}` } : {} };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetchImpl(url, init);
    if (!res || !res.ok) return null;
    const text = await res.text();
    // A range ends anywhere: drop the cut last line.
    return res.status === 206 ? text.slice(0, text.lastIndexOf('\n') + 1) : text;
  } catch {
    return null;
  }
}

// The files of one repo: { 'README.md': text | null, … } — a file that is
// missing or did not come is null.
export async function fetchProductFiles(repo, fetchImpl = fetch) {
  if (!REPO.test(String(repo || ''))) return Object.fromEntries(PRODUCT_FILES.map((f) => [f, null]));
  const base = `${RAW}${repo}/${BRANCH}/`;
  const texts = await Promise.all(
    PRODUCT_FILES.map((f) => fetchText(base + f, fetchImpl, f === 'CHANGELOG.md' ? CHANGELOG_BYTES : 0))
  );
  return Object.fromEntries(PRODUCT_FILES.map((f, i) => [f, texts[i]]));
}

// --- the live record ---

// Every repo a card names on these docs, once, in order.
export function reposOf(...docs) {
  const out = new Set();
  for (const doc of docs) {
    for (const key of CARD_SECTIONS) {
      const items = doc && doc.sections && doc.sections[key] && doc.sections[key].items;
      if (!Array.isArray(items)) continue;
      for (const it of items) if (it && typeof it.repo === 'string' && REPO.test(it.repo)) out.add(it.repo);
    }
  }
  return [...out];
}

const text = (s) => typeof s === 'string' && s.trim() !== '';

function liveItem(it, e) {
  if (!it || !it.repo || !e || typeof e !== 'object') return it;
  const out = { ...it };
  let changed = false;
  if (typeof e.version === 'string' && LIVE_VERSION.test(e.version) && e.version !== it.version) {
    out.version = e.version;
    changed = true;
  }
  // Both languages or neither: one side from GitHub and the other from the doc would drift.
  if (e.desc && text(e.desc.ru) && text(e.desc.en)) {
    out.desc = { ru: e.desc.ru, en: e.desc.en };
    changed = true;
  }
  return changed ? out : it;
}

// The doc with the live version and description on every card that names a
// repo. Pure: the doc is not changed (the seed fallback is a module object
// shared by every request), only the paths to the replaced cards are copied.
export function withLiveProducts(doc, live) {
  const entries = live && live.items;
  if (!doc || !doc.sections || !entries || typeof entries !== 'object') return doc;
  let sections = null;
  for (const key of CARD_SECTIONS) {
    const sec = doc.sections[key];
    if (!sec || !Array.isArray(sec.items)) continue;
    const items = sec.items.map((it) => liveItem(it, it && Object.prototype.hasOwnProperty.call(entries, it.repo) ? entries[it.repo] : null));
    if (items.some((it, i) => it !== sec.items[i])) {
      sections = sections || { ...doc.sections };
      sections[key] = { ...sec, items };
    }
  }
  return sections ? { ...doc, sections } : doc;
}

// → { record, ok }: ok is false when KV is absent or failed (then nothing is
// refreshed — a write would fail too, and every request would fetch GitHub).
export async function loadLiveProducts(env) {
  if (!env || !env.CONTENT) return { record: null, ok: false };
  try {
    return { record: await env.CONTENT.get(LIVE_KEY, 'json'), ok: true };
  } catch {
    return { record: null, ok: false };
  }
}

export function isFresh(record, now = Date.now(), maxAge = MAX_AGE) {
  const t = record && Date.parse(record.fetchedAt);
  return Number.isFinite(t) && now - t < maxAge * 1000;
}

// Fetch every repo and write the record. A repo that did not answer, or whose
// files no longer give a field, keeps that field of its previous entry: good
// data is never replaced by nothing. The record is written on every refresh —
// its fetchedAt is what keeps the next hour quiet (one write an hour).
export async function refreshProducts(env, repos, { fetchImpl = fetch, now = Date.now(), prev = null } = {}) {
  const before = (prev && prev.items) || {};
  const got = await Promise.all(
    repos.map((r) => fetchProductFiles(r, fetchImpl).then(productFromFiles, () => ({})))
  );
  const items = {};
  repos.forEach((repo, i) => {
    const old = (Object.prototype.hasOwnProperty.call(before, repo) && before[repo]) || {};
    const version = got[i].version || old.version;
    const desc = got[i].desc || old.desc;
    if (version || desc) items[repo] = Object.assign({}, version ? { version } : {}, desc ? { desc } : {});
  });
  const record = { fetchedAt: new Date(now).toISOString(), items };
  await env.CONTENT.put(LIVE_KEY, JSON.stringify(record));
  return record;
}

// Only production writes the record — previews deploy with the same KV
// namespace (wrangler.toml has one), and a branch's code must not rewrite what
// production shows — and local dev, whose KV is simulated.
export function mayRefresh(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.host === new URL(ORIGIN).host) return true;
  const h = u.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
}

// The shape every live record of the edge shares (the product cards; the
// date of the kit's link check, _lib/kit.js): from a public render, when the
// record is missing or stale, `run` refreshes it after the response
// (ctx.waitUntil), never before it, once per lock, and only where mayRefresh.
// `live` is what a load* function returned ({ record, ok }). → the job | null.
export function refreshLater(ctx, live, { maxAge, lockKey, lockTtl, now = Date.now(), run }) {
  const env = ctx && ctx.env;
  if (!live || !live.ok || !env || !env.CONTENT || isFresh(live.record, now, maxAge)) return null;
  if (typeof ctx.waitUntil !== 'function' || !mayRefresh(ctx.request && ctx.request.url)) return null;
  const job = (async () => {
    try {
      if (await env.CONTENT.get(lockKey)) return null;
      await env.CONTENT.put(lockKey, String(now), { expirationTtl: lockTtl });
      return await run();
    } catch {
      return null; // the page is served; the next stale render tries again
    }
  })();
  ctx.waitUntil(job);
  return job;
}

// The product cards' record. `getRepos` is called only when a refresh runs
// (it loads both card docs).
export function scheduleRefresh(ctx, live, getRepos, { fetchImpl = fetch, now = Date.now() } = {}) {
  return refreshLater(ctx, live, {
    maxAge: MAX_AGE, lockKey: LOCK_KEY, lockTtl: LOCK_TTL, now,
    run: async () => refreshProducts(ctx.env, await getRepos(), { fetchImpl, now, prev: live.record }),
  });
}
