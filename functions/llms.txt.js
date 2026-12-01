// /llms.txt with live subscriber counters. The committed llms.txt is the
// template ({total}, {telegram}, {linkedin}, {youtube}; {years} from facts.js);
// the numbers come from the same counters() and facts() the homepage renders,
// so the AI-facing file can never disagree with the page.
import { loadDoc, loadSubscribers } from './_lib/content.js';
import { counters } from './_lib/render.js';
import { loadArticleIndex, publishedSorted } from './_lib/articles.js';
import { notesList } from './_lib/notes-feed.js';
import { cached } from './_lib/cache.js';
import { facts, fillFacts } from './_lib/facts.js';

export async function onRequest(ctx) {
  const { env, request } = ctx;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  return cached(ctx, () => render(env, request));
}

async function render(env, request) {
  const [asset, doc, subs, index, notesDoc] = await Promise.all([
    env.ASSETS.fetch(new URL('/llms.txt', request.url)),
    loadDoc(env, 'home'),
    loadSubscribers(env),
    loadArticleIndex(env),
    loadDoc(env, 'notes'),
  ]);
  let text = await asset.text();
  text = text.replace('{notes}\n', notesList(publishedSorted(index), notesDoc));
  if (doc) {
    if (subs) doc._live = { subscribers: subs };
    const c = counters(doc, 'en');
    text = text.replace(/\{(telegram|linkedin|youtube|instagram|total)\}/g, (m, k) => (c[k] != null ? c[k] : m));
    // «{years} in tech» — the homepage's counted figures (facts.js, v4.13.0).
    text = fillFacts(text, facts(doc), 'en');
  }
  return new Response(request.method === 'HEAD' ? null : text, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=300, stale-while-revalidate=86400',
    },
  });
}
