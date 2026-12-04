// Builds the public (or preview) Response for a single article: precompute the
// scalar helper fields, then overlay the doc onto the embedded shell using the
// Article JSON-LD renderer.
import { pick, fmtDate } from './i18n.js';
import { escapeAttr, escapeHtml } from './markdown.js';
import { renderArticleJsonLd } from './jsonld.js';
import { overlay } from './overlay.js';
import { articleShell, thanksLine } from './article-template.js';
import { loadArticle } from './articles.js';
import { loadDoc } from './content.js';
import { topicsOf, topicUrl, pickL, isEssay } from './notes-feed.js';
import { ORIGIN, buildOf, withName } from './site.js';
import { readingMinutes, readingLabel } from './reading-time.js';
import { shareHtml } from './share.js';

const nonEmpty = (v) => !!(v && String(v).trim());
// A no-break space goes into HTML as the entity, never as the character itself.
const nbsp = (s) => s.replace(/\u00a0/g, '&nbsp;');

// _headers never applies to Function responses, so the 404 page's headers
// are set here (cacheable at the browser, explicitly noindex).
export async function notFound(env, request) {
  try {
    const r = await env.ASSETS.fetch(new URL('/404.html', request.url));
    if (!r.ok) throw new Error('404 template unavailable');
    return new Response(request.method === 'HEAD' ? null : r.body, {
      status: 404,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=300, stale-while-revalidate=600',
        'x-robots-tag': 'noindex',
      },
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}

// opts: { doc?, preview? }. Returns a Response, or null when the article is
// missing / unpublished / not available in the requested language.
export async function renderArticlePage(env, slug, lang, request, opts = {}) {
  const [doc, notesDoc] = await Promise.all([opts.doc || loadArticle(env, slug), loadDoc(env, 'notes')]);
  if (!doc) return null;
  if (doc.status !== 'published' && !opts.preview) return null;

  // EN is translated on demand; if a piece has no EN yet, the EN URL 404s
  // rather than serving the RU body under an English URL (avoids duplicate).
  if (lang === 'en' && !opts.preview && !(nonEmpty(doc.title && doc.title.en) && nonEmpty(doc.body && doc.body.en))) {
    return null;
  }

  doc._url = ORIGIN + (lang === 'en' ? '/en' : '') + '/notes/' + slug;
  doc._urlRu = ORIGIN + '/notes/' + slug;
  doc._urlEn = ORIGIN + '/en/notes/' + slug;
  doc._pathRu = '/notes/' + slug;
  doc._pathEn = '/en/notes/' + slug;
  // No EN text yet → the EN URL 404s, so the shell drops the hreflang="en"
  // alternate and the English menu item (data-cms-omit="_noEn").
  doc._noEn = !(nonEmpty(doc.title && doc.title.en) && nonEmpty(doc.body && doc.body.en));
  doc._dateDisplay = fmtDate(doc.date, lang);
  doc._build = buildOf(env);
  // <time> needs a machine-readable datetime next to the localized text.
  doc._dateHtml = doc.date
    ? `<time datetime="${escapeAttr(doc.date)}">${escapeHtml(doc._dateDisplay)}</time>`
    : '';
  // How long it reads, after the date — counted from the body this page shows
  // (reading-time.js; the feed takes the same number from the index row).
  const minutes = readingMinutes(pick(doc.body, lang), lang);
  doc._readingHtml = minutes ? '&nbsp;· ' + nbsp(escapeHtml(readingLabel(minutes, lang, true))) : '';
  // The note's topics after the date, each a link to its page; their names are
  // the JSON-LD keywords. A tag the notes doc does not name is skipped. The «·»
  // is tied to the date (&nbsp;), as the one after the name is in the shell:
  // a line of the byline never starts with a separator.
  const known = new Map(topicsOf(notesDoc).map((t) => [t.key, pickL(t.name, lang)]));
  const topics = (Array.isArray(doc.tags) ? doc.tags : []).filter((k) => known.has(k));
  doc._keywords = topics.map((k) => known.get(k));
  doc._topicsHtml = topics.length
    ? '&nbsp;· ' + topics.map((k) => `<a href="${escapeAttr(topicUrl(k, lang))}">${escapeHtml(known.get(k))}</a>`).join(', ')
    : '';

  // «Поделиться»: one quiet button under the byline, for the public page only —
  // never on the /admin preview, where the address is not the note's. It shares
  // the canonical address of this language, nothing added (no query, no hash).
  // Hidden until script.js finds a way to share (no button that does nothing
  // without JavaScript); the status line speaks the outcome; the field is the
  // last resort — the address, selected, to copy by hand.
  doc._shareHtml = opts.preview ? '' : shareHtml(doc._url, pick(doc.title, lang), lang);

  // The cover is a note's LCP element: fetched first, as the homepage's portrait is (v4.9.1).
  // An essay ends with its own thanks line; a note keeps the shell's (v4.10.0).
  if (isEssay(doc)) doc._thanksHtml = thanksLine(lang, true);

  const coverSrc = pick(doc.cover && doc.cover.src, lang);
  const coverAlt = pick(doc.cover && doc.cover.alt, lang) || pick(doc.title, lang) || '';
  doc._coverHtml = coverSrc
    ? `<img src="${escapeAttr(coverSrc)}" alt="${escapeAttr(coverAlt)}" loading="eager" fetchpriority="high" />`
    : '';

  // Resolve share/meta to scalars for the rendered language, with sensible
  // fallbacks so the og/twitter/title tags are never empty.
  const share = doc.share || {};
  doc.share = {
    title: pick(share.title, lang) || pick(doc.title, lang) || '',
    description: pick(share.description, lang) || pick(doc.excerpt, lang) || '',
    image: pick(share.image, lang) || coverSrc || `${ORIGIN}/images/og-card-${lang === 'en' ? 'en' : 'ru'}.png`,
    imageAlt: pick(share.imageAlt, lang) || coverAlt || pick(doc.title, lang) || '',
  };
  const meta = doc.meta || {};
  doc.meta = {
    title: withName(pick(meta.title, lang) || pick(doc.title, lang) || '', lang),
    description: pick(meta.description, lang) || pick(doc.excerpt, lang) || '',
  };

  const res = new Response(articleShell(lang), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  const transformed = overlay(res, doc, lang, !!opts.edit, renderArticleJsonLd);
  const headers = new Headers(transformed.headers);
  headers.set('Cache-Control', opts.preview ? 'no-store' : 'public, max-age=120, stale-while-revalidate=600');
  if (opts.preview) headers.set('x-robots-tag', 'noindex');
  return new Response(transformed.body, { status: 200, headers });
}
