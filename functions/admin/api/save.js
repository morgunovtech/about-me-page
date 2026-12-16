import { json, sameOrigin } from '../../_lib/http.js';
import { validPageKey, isArticlePage, readForEdit } from '../../_lib/content.js';
import { readIndexForEdit, unreadableIndex, updateIndex } from '../../_lib/edit-index.js';
import { indexEntry, cleanTags } from '../../_lib/articles.js';
import { sanitizeHtml, sanitizeButtons } from '../../_lib/sanitize.js';
import { purge, PAGE_PATHS, articlePaths, topicPaths } from '../../_lib/cache.js';
import { announce } from '../../_lib/indexnow.js';

const SITE = 's.morgunov.tech';
// v0.31.1: help → /collaborate, publications → the /notes feed; projects (tier
// labels) and notes (the homepage block) are new.
const SECTION_IDS = ['about', 'career', 'projects', 'products', 'ventures', 'notes', 'contact'];
const HISTORY_MAX = 20; // keep the last N revisions per page

// Structural validation so a malformed import can't break the public page.
// Mirrors what render.js/jsonld.js dereference without guards: every list the
// renderers .map() over and the seo block the JSON-LD graph is built from.
function validateHome(doc) {
  const e = [];
  if (!doc || typeof doc !== 'object') return ['doc is not an object'];
  if (!doc.meta || !doc.meta.title) e.push('missing meta.title');
  if (!doc.hero || typeof doc.hero !== 'object') e.push('missing hero');
  else if (!Array.isArray(doc.hero.ctas)) e.push('hero.ctas must be an array');
  if (!Array.isArray(doc.stats)) e.push('stats must be an array');
  if (!doc.seo || typeof doc.seo !== 'object') e.push('missing seo');
  else if (!doc.seo.worksFor || typeof doc.seo.worksFor !== 'object') e.push('missing seo.worksFor');
  if (!doc.sections || typeof doc.sections !== 'object') e.push('missing sections');
  else {
    for (const id of SECTION_IDS) if (!doc.sections[id]) e.push('missing section: ' + id);
    const lists = [
      ['career', 'items'],
      ['ventures', 'items'],
      ['products', 'items'],
      ['contact', 'ctas'],
    ];
    for (const [id, key] of lists) {
      const sec = doc.sections[id];
      if (sec && !Array.isArray(sec[key])) e.push(`sections.${id}.${key} must be an array`);
    }
    const links = doc.sections.contact && doc.sections.contact.links;
    if (links != null && !Array.isArray(links)) e.push('sections.contact.links must be an array');
  }
  return e;
}

function validateArticle(doc, slug) {
  const e = [];
  if (!doc || typeof doc !== 'object') return ['doc is not an object'];
  for (const field of ['title', 'body']) {
    const values = doc[field];
    if (!values || typeof values !== 'object' || Array.isArray(values)) e.push('missing ' + field);
    else if (['ru', 'en'].some(l => l in values && typeof values[l] !== 'string')) e.push('invalid ' + field);
  }
  if (!['draft', 'needs-review', 'published'].includes(doc.status)) e.push('status must be draft|needs-review|published');
  if (doc.slug && doc.slug !== slug) e.push('slug mismatch');
  return e;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!sameOrigin(request)) return json({ error: 'cross-origin blocked' }, 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }

  const { page, doc } = body || {};
  if (!page || !doc) return json({ error: 'missing page or doc' }, 400);
  if (!validPageKey(page)) return json({ error: 'unknown page' }, 400);

  const article = isArticlePage(page);
  const slug = article ? page.slice('article:'.length) : null;
  const errors = page === 'home' ? validateHome(doc) : article ? validateArticle(doc, slug) : [];
  if (errors.length) return json({ error: 'validation failed', details: errors }, 400);

  // Article body HTML is the trust boundary: sanitize both languages
  // server-side before persisting (editor output / imported t.me HTML).
  if (article) {
    doc.slug = slug;
    doc.tags = cleanTags(doc.tags);
    if (doc.body && typeof doc.body === 'object') {
      for (const l of ['ru', 'en']) {
        if (typeof doc.body[l] === 'string') doc.body[l] = await sanitizeHtml(doc.body[l]);
      }
    }
  }

  // uses/collaborate/consulting/privacy section leaves are a markdown subset escaped at
  // render time by renderInline/renderProse — stored verbatim. Only hero.ctas
  // is styled <a> markup, so it gets the button-aware sanitizer (keeps class,
  // strips scripts/handlers).
  if (page === 'uses' || page === 'collaborate' || page === 'consulting' || page === 'privacy') {
    const ctas = doc.hero && doc.hero.ctas;
    if (ctas && typeof ctas === 'object') {
      for (const l of ['ru', 'en']) {
        if (typeof ctas[l] === 'string') ctas[l] = await sanitizeButtons(ctas[l]);
      }
    }
  }

  // baseRev stays the last loaded revision when an old historical document
  // is restored. Only the server decides the new revision.
  if (!Number.isSafeInteger(body.baseRev)) {
    return json({ error: 'Обновите редактор перед сохранением.' }, 428);
  }
  const index = article ? await readIndexForEdit(env) : null;
  if (article && !index) return unreadableIndex();
  let current;
  try {
    current = await readForEdit(env, page);
  } catch {
    return json({ error: 'Не удалось проверить текущую версию. Повторите сохранение.' }, 503);
  }
  if (!current.doc || current.baseRev !== body.baseRev) {
    return json({ error: 'Версия изменилась. Скопируйте свои правки и откройте актуальную страницу.' }, 409);
  }
  const wasPublished = current.doc.status === 'published';
  if (article && current.doc.distribution) doc.distribution = current.doc.distribution;
  doc.rev = (current.doc.rev ?? 0) + 1;
  doc.updatedAt = new Date().toISOString();
  doc.dateModified = doc.updatedAt.slice(0, 10);

  const entry = article ? indexEntry(doc) : null;
  await env.CONTENT.put(`${SITE}:${page}`, JSON.stringify(doc));
  const indexed = !article || await updateIndex(env, index, [entry]);
  // The edge cache holds rendered copies of every URL this doc feeds.
  const paths = article ? [...articlePaths(page.slice('article:'.length)), ...topicPaths(doc.tags)] : PAGE_PATHS[page] || [];
  await purge(request, paths, env);
  // Bing and Yandex hear of the change at once (IndexNow); a draft is not
  // public, so only a published note — or one just taken down — is announced.
  if (!article || doc.status === 'published' || wasPublished) void announce(context, paths);

  // Archive this revision for version history (best-effort — never fail a save).
  try {
    await env.CONTENT.put(`${SITE}:${page}:rev:${doc.rev}`, JSON.stringify(doc));
    const idxKey = `${SITE}:${page}:revs`;
    let idx = (await env.CONTENT.get(idxKey, 'json')) || [];
    idx.unshift({ rev: doc.rev, updatedAt: doc.updatedAt });
    const pruned = idx.slice(HISTORY_MAX);
    idx = idx.slice(0, HISTORY_MAX);
    await env.CONTENT.put(idxKey, JSON.stringify(idx));
    for (const old of pruned) await env.CONTENT.delete(`${SITE}:${page}:rev:${old.rev}`);
  } catch (e) {
    /* history is best-effort; the save itself already succeeded */
  }

  if (!indexed) {
    return json({ savedRev: doc.rev, updatedAt: doc.updatedAt, error: 'Текст записан, список статей не обновлён. Повторите сохранение.' }, 503);
  }
  return json({ ok: true, rev: doc.rev, updatedAt: doc.updatedAt });
}
