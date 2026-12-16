// Edge cache for Function-rendered GET responses. Pages never caches Function
// output at the CDN by itself, so every visit paid a worker run + KV reads.
// caches.default keeps a rendered copy per URL for EDGE_TTL seconds — but it
// is per data center, so a purge only reaches the colo that ran it. Global
// invalidation comes from a content version in KV (bumped on every write,
// part of the cache key): other colos pick the new version up as KV
// propagates (~60 s), and old entries simply age out.
import { ORIGIN } from './site.js';

export const EDGE_TTL = 300;
export const VERSION_KEY = 'content:version';

// A page still has its committed HTML when an optional KV read stalls.
export async function boundedRead(promise, ms = 1500) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// A successful read of an absent version uses the bare URL. If we could
// not check the version, that URL might refer to a different publication.
async function contentVersion(env) {
  if (!env?.CONTENT) return '';
  try {
    return await boundedRead(Promise.resolve(env.CONTENT.get(VERSION_KEY)).then(value => value ?? ''));
  } catch {
    return null;
  }
}

// URLs a page's content feeds (purged together on save).
// /consulting and /privacy show the homepage's own content (v4.13.0): the
// years in tech it counts (facts.js) and its product cards («Мои инструменты»).
export const PAGE_PATHS = {
  home: ['/', '/en/', '/llms.txt', '/llms-full.txt', '/sitemap.xml', '/consulting', '/en/consulting', '/privacy', '/en/privacy'],
  collaborate: ['/collaborate', '/en/collaborate', '/sitemap.xml'],
  consulting: ['/consulting', '/en/consulting', '/sitemap.xml'],
  uses: ['/uses', '/en/uses', '/sitemap.xml'],
  privacy: ['/privacy', '/en/privacy', '/sitemap.xml'],
};
// The homepage shows the three newest feed entries and /privacy lists some notes
// by slug («Статьи»), so a notes change purges them too.
export const NOTES_PATHS = ['/notes', '/en/notes', '/', '/en/', '/privacy', '/en/privacy', '/llms.txt', '/llms-full.txt', '/sitemap.xml', '/notes/feed.xml', '/en/notes/feed.xml'];
export const articlePaths = (slug) => ['/notes/' + slug, '/en/notes/' + slug, ...NOTES_PATHS];
// The pages of a note's topics (/notes/topics/<key>, both languages) — purged with the note.
export const topicPaths = (tags) => (tags || []).flatMap((k) => ['/notes/topics/' + k, '/en/notes/topics/' + k]);

const edge = () => {
  try {
    return caches.default || null;
  } catch {
    return null;
  }
};

// Cache key: origin + collapsed pathname (+ content version), no query and no
// method — so purges by path always hit, ?utm= variants share one copy and
// «//uses» can't grow its own never-purged entry.
export function cacheKey(request, path, version = '') {
  const u = new URL(request.url);
  const p = (path || u.pathname).replace(/\/{2,}/g, '/');
  return new Request(u.origin + p + (version ? `?cv=${encodeURIComponent(version)}` : ''), { method: 'GET' });
}

// Serve from the edge cache when possible, else render and store the copy.
// Only GET 200s without Set-Cookie are stored. The route's own Cache-Control
// is kept and gains s-maxage; both the stored copy and the returned response
// carry the same headers plus x-edge-cache: HIT | MISS.
export async function cached(ctx, render) {
  const { request, env } = ctx;
  const cache = request.method === 'GET' ? edge() : null;
  const version = cache ? await contentVersion(env) : '';
  if (version === null) {
    const fresh = await render();
    if (!fresh) return fresh;
    const copy = new Response(fresh.body, fresh);
    copy.headers.set('cache-control', 'no-store');
    return copy;
  }
  const key = cache && cacheKey(request, null, version);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) {
      const h = new Headers(hit.headers);
      h.set('x-edge-cache', 'HIT');
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: h });
    }
  }
  const res = await render();
  if (!cache || !res || res.status !== 200 || res.headers.has('set-cookie') || /\bno-store\b/i.test(res.headers.get('cache-control') || '')) return res;
  const headers = new Headers(res.headers);
  const cc = headers.get('cache-control') || 'public, max-age=60, stale-while-revalidate=600';
  headers.set('Cache-Control', /s-maxage=/i.test(cc) ? cc : cc.replace(/^public,?\s*/i, `public, s-maxage=${EDGE_TTL}, `));
  headers.set('x-edge-cache', 'MISS');
  const copy = new Response(res.clone().body, { status: res.status, statusText: res.statusText, headers });
  const put = cache.put(key, copy);
  if (ctx.waitUntil) ctx.waitUntil(put);
  else await put;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// Invalidate: bump the content version (global, via KV) and drop the local
// colo's copies for the given paths (immediate where the write happened).
export async function purge(request, paths, env) {
  if (env && env.CONTENT) {
    try {
      await env.CONTENT.put(VERSION_KEY, String(Date.now()));
    } catch {
      /* KV unavailable: local delete below still runs */
    }
  }
  const cache = edge();
  if (!cache) return;
  const origins = new Set([ORIGIN]);
  try {
    origins.add(new URL(request.url).origin);
  } catch {
    /* no request origin */
  }
  const version = await contentVersion(env);
  const keys = [...origins].flatMap((o) => paths.flatMap((p) => [o + p, version ? `${o}${p}?cv=${encodeURIComponent(version)}` : null].filter(Boolean)));
  await Promise.all(keys.map((k) => cache.delete(new Request(k, { method: 'GET' })).catch(() => false)));
}
