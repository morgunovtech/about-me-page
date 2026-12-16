// Article management (session-gated by /admin middleware).
//   GET                      → { articles: <index> }
//   POST {op:'create',slug,title} → make a blank draft, return { slug }
//   POST {op:'delete',slug}       → remove doc, revisions, and index entry
// Editing/saving an article reuses /admin/api/{content,save,history} with the
// page key `article:<slug>`.
import { readIndexForEdit, unreadableIndex, updateIndex } from '../../_lib/edit-index.js';
import { json, sameOrigin } from '../../_lib/http.js';
import { articleKey, validSlug, makeArticleDoc, indexEntry } from '../../_lib/articles.js';
import { purge, articlePaths } from '../../_lib/cache.js';
import { announce } from '../../_lib/indexnow.js';

export async function onRequestGet({ env }) {
  const articles = await readIndexForEdit(env);
  return articles ? json({ articles }) : unreadableIndex();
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
  const op = body && body.op;
  const slug = body && body.slug;
  if (!validSlug(slug)) return json({ error: 'invalid slug' }, 400);

  if (op !== 'create' && op !== 'delete') return json({ error: 'unknown op' }, 400);
  const idx = await readIndexForEdit(env);
  if (!idx) return unreadableIndex();
  if (op === 'create') {
    const existing = await env.CONTENT.get(articleKey(slug));
    if (existing) return json({ error: 'slug already exists' }, 409);
    const doc = makeArticleDoc({ slug, title: { ru: body.title || '', en: '' } });
    await env.CONTENT.put(articleKey(slug), JSON.stringify(doc));
    if (!await updateIndex(env, idx, [indexEntry(doc)])) {
      return json({ error: 'Черновик сохранён, список статей не обновлён.', slug }, 503);
    }
    await purge(request, articlePaths(slug), env);
    return json({ ok: true, slug });
  }

  await env.CONTENT.delete(articleKey(slug));
  // Drop archived revisions too.
  try {
    const revsKey = `${articleKey(slug)}:revs`;
    const revs = (await env.CONTENT.get(revsKey, 'json')) || [];
    for (const r of revs) await env.CONTENT.delete(`${articleKey(slug)}:rev:${r.rev}`);
    await env.CONTENT.delete(revsKey);
  } catch {
    /* best-effort */
  }
  const gone = idx.find((a) => a && a.slug === slug);
  const indexed = await updateIndex(env, idx, [], slug);
  await purge(request, articlePaths(slug), env);
  // A published note that is gone: the engines learn it from IndexNow (its URL now answers 404).
  if (gone && gone.status === 'published') void announce(context, articlePaths(slug));
  if (!indexed) return json({ error: 'Статья удалена, список не обновлён. Повторите удаление.' }, 503);
  return json({ ok: true });
}
