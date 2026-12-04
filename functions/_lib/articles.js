// Article store. KV keys: `<site>:article:<slug>` for each article doc and
// `<site>:articles` for the lightweight index used by the feed/sitemap.
import { readingOf } from './reading-time.js';

const SITE = 's.morgunov.tech';

// Slugs become URL segments and KV keys, so keep them strict.
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function validSlug(s) {
  return typeof s === 'string' && s.length >= 1 && s.length <= 80 && SLUG_RE.test(s);
}

export const articleKey = (slug) => `${SITE}:article:${slug}`;
export const INDEX_KEY = `${SITE}:articles`;

export async function loadArticle(env, slug) {
  if (!validSlug(slug) || !env || !env.CONTENT) return null;
  try {
    return await env.CONTENT.get(articleKey(slug), 'json');
  } catch {
    return null;
  }
}

// Index entries: { slug, title:{ru,en}, excerpt:{ru,en}, date, status, tags,
// cover, readingMinutes:{ru,en}, updatedAt } — see indexEntry().
export async function loadArticleIndex(env) {
  if (!env || !env.CONTENT) return [];
  try {
    return (await env.CONTENT.get(INDEX_KEY, 'json')) || [];
  } catch {
    return [];
  }
}

// Published, newest first — what the public feed/sitemap/index show.
export function publishedSorted(index) {
  return (index || [])
    .filter((a) => a && a.status === 'published')
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

const today = () => new Date().toISOString().slice(0, 10);
const loc = () => ({ ru: '', en: '' });

// Single source of truth for the article doc shape — used by create (blank),
// t.me import, and archive import, so the three paths can't drift.
export function makeArticleDoc(p = {}) {
  return {
    slug: p.slug,
    status: p.status || 'draft',
    date: p.date || today(),
    title: p.title || loc(),
    excerpt: p.excerpt || loc(),
    cover: p.cover || { src: '', alt: loc() },
    body: p.body || loc(),
    meta: p.meta || { title: loc(), description: loc() },
    share: p.share || { image: loc(), title: loc(), description: loc() },
    tags: cleanTags(p.tags),
    ...(p.source ? { source: p.source } : {}),
    rev: 0,
  };
}

// Topic keys of a note (the `notes` doc names the topics): lowercase slugs,
// no duplicates, at most five. Anything else is dropped, not rejected.
export function cleanTags(tags) {
  const out = [];
  for (const t of Array.isArray(tags) ? tags : []) {
    const k = String(t || '').trim().toLowerCase();
    if (SLUG_RE.test(k) && k.length <= 40 && !out.includes(k)) out.push(k);
  }
  return out.slice(0, 5);
}

// The feed/sitemap index row derived from a doc. One definition for every write
// path — /admin save, create, the t.me and archive imports, a restored revision
// (saved through save.js) and scripts/kv-patch-notes.mjs. `readingMinutes` lives
// here so the /notes feed shows it without reading 50 bodies (reading-time.js).
export function indexEntry(doc) {
  return {
    slug: doc.slug,
    title: doc.title,
    excerpt: doc.excerpt || loc(),
    date: doc.date || '',
    status: doc.status || 'draft',
    tags: cleanTags(doc.tags),
    cover: doc.cover && doc.cover.src ? { src: doc.cover.src } : null,
    readingMinutes: readingOf(doc),
    updatedAt: doc.updatedAt || new Date().toISOString(),
  };
}

// Public URL of a note in the given language.
export const noteUrl = (slug, lang) => (lang === 'en' ? '/en' : '') + '/notes/' + slug;
