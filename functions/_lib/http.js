// Cloudflare Pages applies _headers only to static-asset responses — anything
// a Function generates (admin pages, sitemap, notes, API errors) ships bare
// unless it sets these itself. Applied centrally in functions/_middleware.js;
// only fills headers the response doesn't already carry, so route-specific
// values (e.g. the sandbox CSP on /assets/*) always win.
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

export function withSecurityHeaders(response, { csp = true } = {}) {
  const wrapped = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!csp && name === 'Content-Security-Policy') continue;
    if (!wrapped.headers.has(name)) wrapped.headers.set(name, value);
  }
  return wrapped;
}

// <project>.pages.dev and its preview hosts are technical addresses of the
// site and must stay out of search. _headers marks their static files
// noindex, but it never reaches what Functions build (/notes, RSS,
// /sitemap.xml, /llms.txt, the rendered pages), so the middleware passes
// every response through this. Set, not append: the value stays a plain
// `noindex` whatever the response carried.
export function noindexOnTechnicalHost(response, url) {
  if (!new URL(url).hostname.endsWith('.pages.dev')) return response;
  const marked = new Response(response.body, response);
  marked.headers.set('X-Robots-Tag', 'noindex');
  return marked;
}

// What every service of the family does the same way lives in the layer's kit/v1/edge.js and is
// handed on from here, so the routes import one file as before: the redirect of the technical
// host (the exact name is TECHNICAL_HOST in site.js), `json`, the same-origin guard of a mutation
// (with the SameSite=Strict session cookie it keeps the admin API to this origin's own pages; a
// request that names no origin at all is refused since v4.19.0), and `getOrHead`.
//
// The redirect, v4.9.1: noindex alone drops a URL from an index only when its crawler comes back,
// and points nowhere — on 2026-11-27 a web index that AI assistants answer from still ranked
// about-me-page-cr2.pages.dev/en/ first for the owner's name and knew no page of s.morgunov.tech.
// A 301 makes the next visit move the entry to the canonical address. Static files never reach a
// Function (_routes.json), so they keep _headers' noindex on the technical host.
export { getOrHead, json, sameOrigin, technicalHostRedirect } from '../../kit/v1/edge.js';
