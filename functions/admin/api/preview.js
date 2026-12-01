import { overlay } from '../../_lib/overlay.js';
import { json, sameOrigin } from '../../_lib/http.js';
import { loadSubscribers, loadDoc, isArticlePage } from '../../_lib/content.js';
import { renderArticlePage } from '../../_lib/render-article.js';
import { loadHomeFeed, loadPublishedArticles } from '../../_lib/render-notes.js';
import { renderPageJsonLd } from '../../_lib/jsonld.js';
import { HOME_PAGES } from '../../_lib/facts.js';
import { loadKitCheck } from '../../_lib/kit.js';

// Maps a page+lang to its static template. The raw template (fetched via the
// ASSETS binding, bypassing the public middleware) is overlaid with the DRAFT
// doc, so the preview is the exact production render of unsaved edits.
const TEMPLATES = {
  home: { ru: '/index.html', en: '/en/index.html' },
  about: { ru: '/about.html', en: '/en/about.html' },
  collaborate: { ru: '/collaborate.html', en: '/en/collaborate.html' },
  consulting: { ru: '/consulting.html', en: '/en/consulting.html' },
  uses: { ru: '/uses.html', en: '/en/uses.html' },
  privacy: { ru: '/privacy.html', en: '/en/privacy.html' },
};

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: 'cross-origin blocked' }, 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }

  const { page = 'home', lang = 'ru', doc } = body || {};
  if (!doc) return json({ error: 'bad page/lang/doc' }, 400);

  // Articles render from the embedded shell, with edit anchors + draft gates off.
  if (isArticlePage(page)) {
    const slug = page.slice('article:'.length);
    const res = await renderArticlePage(env, slug, lang, request, { doc, preview: true, edit: true });
    return res || json({ error: 'article render failed' }, 500);
  }

  const tmplPath = TEMPLATES[page] && TEMPLATES[page][lang];
  if (!tmplPath || !doc) return json({ error: 'bad page/lang/doc' }, 400);

  const template = await env.ASSETS.fetch(new URL(tmplPath, request.url));
  if (page === 'home') {
    const [subs, feed] = await Promise.all([loadSubscribers(env), loadHomeFeed(env, lang)]);
    if (subs) doc._live = { subscribers: subs };
    doc._feed = feed;
  }
  if (page === 'collaborate') {
    // «Аудитория» shows the live counts; «Примеры работ» picks notes and external materials.
    const [subs, articles, notesDoc] = await Promise.all([loadSubscribers(env), loadPublishedArticles(env), loadDoc(env, 'notes')]);
    if (subs) doc._live = { subscribers: subs };
    doc._articles = articles;
    doc._notes = notesDoc;
  }
  if (page === 'privacy') {
    doc._articles = await loadPublishedArticles(env);
    const kit = await loadKitCheck(env);
    if (kit.record) doc._kit = kit.record;
  }
  if (HOME_PAGES.has(page)) doc._home = await loadDoc(env, 'home');
  // Same per-page JSON-LD as the public render (_middleware.js) — the preview
  // must not show the home graph on /collaborate.
  const rendered = overlay(template, doc, lang, true, (d, l) => renderPageJsonLd(d, l, page));
  return new Response(rendered.body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}
