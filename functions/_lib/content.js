// Loads a page's content document: KV first (site-scoped key `site:page`),
// falling back to the committed seed when KV is empty or unavailable.

import seed from '../../content.seed.json';
import { boundedRead } from './cache.js';

const SITE = 's.morgunov.tech';

// The only page keys the CMS manages. Used to validate untrusted ?page params
// so an authed request can't probe arbitrary site-scoped KV keys.
export const PAGES = new Set(['home', 'collaborate', 'consulting', 'uses', 'privacy']);

// Articles are addressed as the page key `article:<slug>` (so the existing
// content/save/history machinery keys them at `<site>:article:<slug>` and
// archives revisions under `<site>:article:<slug>:rev:<n>` for free).
const ARTICLE_PAGE_RE = /^article:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function isArticlePage(page) {
  return typeof page === 'string' && ARTICLE_PAGE_RE.test(page);
}
// A page key the admin APIs accept (static page or an article).
export function validPageKey(page) {
  return PAGES.has(page) || isArticlePage(page);
}

// Code-side fixes for KV content live in migrations.js (no seed import there).
import { fixStaleContent, fillFromSeed } from './migrations.js';

// Wraps both return paths — the KV doc and the seed fallback — so a code-side
// fix in migrations.js reaches whichever one serves the page.
export async function loadDoc(env, page) {
  return fixStaleContent(fillFromSeed(await loadDocRaw(env, page), page, seed), page);
}


// An editor needs a successful read, even for a seed-only page. A missing
// key has its own base revision so a concurrent first save is detectable.
export async function readForEdit(env, page) {
  const current = await env.CONTENT.get(`${SITE}:${page}`, 'json');
  if (current === null) return { doc: seed[page] ?? null, baseRev: -1 };
  if (!current || typeof current !== 'object' || Array.isArray(current) ||
      !Number.isSafeInteger(current.rev ?? 0) || (current.rev ?? 0) < 0) {
    throw new Error('Invalid stored document');
  }
  const doc = fixStaleContent(fillFromSeed(current, page, seed), page);
  return { doc, baseRev: current.rev ?? 0 };
}

async function loadDocRaw(env, page) {
  const key = `${SITE}:${page}`;
  if (env && env.CONTENT) {
    try {
      const fromKv = await env.CONTENT.get(key, 'json');
      if (fromKv) return fromKv;
    } catch (e) {
      // KV unavailable — fall through to seed
    }
  }
  return seed[page] ? structuredClone(seed[page]) : null;
}

// A missing key allows editorial defaults. A failed read cannot establish
// which channels are enabled. Leave time for the rest of the page to render.
export const COUNTS_UNAVAILABLE = Object.freeze({ unavailable: true });
export async function loadSubscribers(env) {
  if (!env?.CONTENT) return null;
  try {
    const read = Promise.resolve(env.CONTENT.get('stats:subscribers', 'json')).then(value => ({ value }));
    const result = await boundedRead(read, 1200);
    return result ? result.value : COUNTS_UNAVAILABLE;
  } catch {
    return COUNTS_UNAVAILABLE;
  }
}
