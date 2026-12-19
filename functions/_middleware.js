// Pages middleware: edge-renders managed HTML pages by overlaying KV content
// onto the static template, blocks internal repo files from being served as
// static assets, and back-fills security headers on Function-generated
// responses (_headers only covers static assets). Heavy static paths never
// reach here — they're excluded in _routes.json and served straight from the
// asset layer / CDN cache.

import { COUNTS_UNAVAILABLE, loadDoc, loadSubscribers } from './_lib/content.js';
import { HOME_PAGES } from './_lib/facts.js';
import { loadLiveProducts, reposOf, scheduleRefresh, withLiveProducts } from './_lib/products.js';
import { loadKitCheck, scheduleKitRefresh } from './_lib/kit.js';
import { loadHomeFeed, loadPublishedArticles } from './_lib/render-notes.js';
import { overlay, overlayAudience } from './_lib/overlay.js';
import { renderPageJsonLd } from './_lib/jsonld.js';
import { boundedRead, cached } from './_lib/cache.js';
import { buildOf, ORIGIN, TECHNICAL_HOST } from './_lib/site.js';
import { noindexOnTechnicalHost, technicalHostRedirect, withSecurityHeaders } from './_lib/http.js';
import { notFound } from './_lib/render-article.js';

// Keys are the clean URLs Pages actually serves (it 308-redirects /foo.html → /foo,
// /index.html → /). The .html paths never reach here as HTML.
const ROUTES = {
  '/': { page: 'home', lang: 'ru' },
  '/en/': { page: 'home', lang: 'en' },
  '/collaborate': { page: 'collaborate', lang: 'ru' },
  '/en/collaborate': { page: 'collaborate', lang: 'en' },
  '/consulting': { page: 'consulting', lang: 'ru' },
  '/en/consulting': { page: 'consulting', lang: 'en' },
  '/uses': { page: 'uses', lang: 'ru' },
  '/en/uses': { page: 'uses', lang: 'en' },
  '/privacy': { page: 'privacy', lang: 'ru' },
  '/en/privacy': { page: 'privacy', lang: 'en' },
};

// v4.0.0: «Принципы» became a section of /uses; the old addresses answer with a
// permanent redirect to it (the fragment rides in Location).
export const MOVED = {
  '/about': '/uses#principles',
  '/en/about': '/en/uses#principles',
};

// The deploy output IS the repo root, so tracked internal files ship as
// static assets. None of them belong on the public origin. Entries ending
// with '/' block the whole prefix. LICENSE, NOTICE and fonts/OFL.txt are
// served on purpose (_headers types them text/plain).
const BLOCKED = [
  '/content.seed.json', // internal render fallback, not a public endpoint
  '/CLAUDE.md',
  '/CHANGELOG.md',
  '/README.md',
  '/wrangler.toml',
  '/.gitignore',
  '/.sonarcloud.properties', // SonarQube Cloud analysis settings
  '/.github/', // CI workflows, Dependabot config
  '/docs/', // the reference files CLAUDE.md points to
  '/scripts/',
  '/tests/',
];

const blocked = (pathname) =>
  BLOCKED.some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p));

// The asset layer decodes a path before it looks the file up, so «/%64ocs/cms.md»,
// «/CLAUDE%2Emd» and «/docs%2Fcms.md» were answered with the files BLOCKED names, and
// «/%70rivacy» with the raw template (v4.25.3). A path is matched in one spelling:
// an escape of a character that needs none — a letter, a digit, «-», «.», «_», «~» —
// or of «/» is written out, and duplicate slashes collapse. Any other escape stays
// («%25», non-ASCII, a space), so decoding happens once and cannot loop.
export function canonicalPath(rawPath) {
  return rawPath
    .replace(/%([0-9A-Fa-f]{2})/g, (escape, hex) => {
      const ch = String.fromCharCode(Number.parseInt(hex, 16));
      return /[A-Za-z0-9\-._~/]/.test(ch) ? ch : escape;
    })
    .replace(/\/{2,}/g, '/');
}

export async function onRequest(context) {
  const moved = technicalHostRedirect(context.request, { site: ORIGIN, host: TECHNICAL_HOST });
  if (moved) return withSecurityHeaders(moved);
  return noindexOnTechnicalHost(await handle(context), context.request.url);
}

async function handle(context) {
  const { request, next, env } = context;
  // HEAD must see the same guards and rendering as GET — otherwise
  // `curl -I` reaches blocked files and reports the untransformed template.
  // Other methods (admin API POSTs) skip the route table but still get the
  // security-header back-fill.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return withSecurityHeaders(await next());
  }

  // One spelling BEFORE matching: //content.seed.json and /content.seed%2Ejson must
  // hit the same guard as /content.seed.json, //en/ and /%65n/ the same route as /en/.
  const rawPath = new URL(request.url).pathname;
  const u = new URL(request.url);
  // The setter resolves what the written-out path now holds («/x/..%2Fdocs/» → «/docs/»).
  u.pathname = canonicalPath(rawPath);
  const pathname = u.pathname;
  // «//uses», «/%75ses» and friends: canonicalise instead of rendering (and caching) a twin.
  if (pathname !== rawPath) {
    return Response.redirect(u.toString(), 308);
  }

  // The old address in any spelling a link may carry: /about, /about/, /about.html.
  const moved = MOVED[pathname] || MOVED[pathname.replace(/(?:\.html|\/)$/, '')];
  if (moved) {
    return withSecurityHeaders(Response.redirect(new URL(moved, request.url).toString(), 301));
  }

  if (blocked(pathname)) {
    return withSecurityHeaders(new Response('Not Found', { status: 404 }));
  }

  const route = ROUTES[pathname];
  if (!route) {
    // Function-generated responses (admin, notes, sitemap, APIs) don't get
    // _headers — back-fill the security set. Skip CSP for the /admin editor
    // shell: its srcdoc preview iframe needs a dedicated policy (login sets
    // its own strict CSP inline).
    // Route-specific CSPs (admin shell, login, /assets) are set by the route
    // and win — withSecurityHeaders only fills what is missing.
    const res = await next();
    // An unknown path gets Pages' static 404.html as is: the stamped build and
    // the site-wide `index, follow`. Serve it the way /404 does — deployed
    // build, noindex — unless a Function already built its own 404 page.
    if (res.status === 404 && (res.headers.get('content-type') || '').includes('text/html')
        && res.headers.get('x-robots-tag') !== 'noindex') {
      return withSecurityHeaders(await notFound(env, request));
    }
    return withSecurityHeaders(res);
  }

  // Edge-cached: a rendered copy per URL, purged by admin save / ingest.
  return cached(context, async () => {
    // The template fetch and the KV reads are independent — run them in
    // parallel. The home page renders the live subscribers stat and the
    // «Публикации» block (the three newest /notes feed entries); /collaborate
    // its «Аудитория» figures (v4.6.0) and «Примеры работ», picked from the
    // published notes and the `notes` doc's external materials (v4.7.0).
    // /consulting names the years in tech (`{years}`), /privacy shows the
    // homepage's product cards: both read the home doc (facts.js, v4.13.0).
    const isHome = route.page === 'home';
    const isCollab = route.page === 'collaborate';
    // The product cards (home «Свои проекты»; /privacy shows the same cards from
    // the home doc) follow GitHub by themselves (v4.14.0, _lib/products.js): the
    // live record in KV gives every card with a `repo` its version and description.
    const hasCards = isHome || route.page === 'privacy';
    // /privacy's kit says when its links were last checked (v4.15.0, _lib/kit.js).
    const isPrivacy = route.page === 'privacy';
    const [response, records] = await Promise.all([
      next(),
      boundedRead(Promise.all([
        loadDoc(env, route.page),
        isHome || isCollab ? loadSubscribers(env) : null,
        isHome ? loadHomeFeed(env, route.lang) : null,
        route.page === 'privacy' || isCollab ? loadPublishedArticles(env) : null,
        isCollab ? loadDoc(env, 'notes') : null,
        HOME_PAGES.has(route.page) ? loadDoc(env, 'home') : null,
        hasCards ? loadLiveProducts(env) : null,
        isPrivacy ? loadKitCheck(env) : null,
      ])),
    ]);
    if (!records) {
      // A late KV read must neither hold up the template nor pin a stale
      // static fallback in the edge cache after the store has recovered.
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('X-Build', buildOf(env));
      // A full-page timeout cannot establish the live channel selection either.
      let fallback = response;
      if ((isHome || isCollab) && headers.get('content-type')?.includes('text/html')) {
        const doc = await loadDoc(null, route.page);
        doc._live = { subscribers: COUNTS_UNAVAILABLE };
        fallback = overlayAudience(response, doc, route.lang);
      }
      return withSecurityHeaders(new Response(request.method === 'HEAD' ? null : fallback.body, {
        status: response.status, statusText: response.statusText, headers,
      }));
    }
    const [loaded, subs, feed, articles, notesDoc, homeLoaded, live, kit] = records;
    if (live) {
      // A missing or hour-old record is refreshed after the response; this page
      // renders with what the record holds now (the edge cache needs no purge:
      // the next render picks the new record up).
      void scheduleRefresh(context, live, async () => reposOf(await loadDoc(env, 'home')));
    }
    if (kit) void scheduleKitRefresh(context, kit);
    if (!(response.headers.get('content-type') || '').includes('text/html')) {
      return response;
    }
    if (!loaded) return response; // no content anywhere → serve the static template
    // The live cards go into copies of the paths they change; the loaded doc keeps its own.
    const doc = live ? withLiveProducts(loaded, live.record) : loaded;
    const homeDoc = live && homeLoaded ? withLiveProducts(homeLoaded, live.record) : homeLoaded;
    if (subs) doc._live = { subscribers: subs };
    if (feed) doc._feed = feed;
    if (articles) doc._articles = articles;
    if (notesDoc) doc._notes = notesDoc;
    if (homeDoc) doc._home = homeDoc;
    if (kit && kit.record) doc._kit = kit.record;
    doc._build = buildOf(env);

    const transformed = overlay(response, doc, route.lang, false, (d, l) => renderPageJsonLd(d, l, route.page));
    const headers = new Headers(transformed.headers);
    // A page may be served stale for 10 minutes while the browser fetches the new one (v4.10.4;
    // it was a day, and the first visit after a release or an /admin Save showed yesterday's page).
    headers.set('Cache-Control', subs?.unavailable ? 'no-store' : 'public, max-age=60, stale-while-revalidate=600');
    // The deployed commit: the footer shows the version, so a deploy is checked by this header.
    headers.set('X-Build', doc._build);
    return withSecurityHeaders(
      new Response(request.method === 'HEAD' ? null : transformed.body, {
        status: transformed.status,
        statusText: transformed.statusText,
        headers,
      })
    );
  });
}
