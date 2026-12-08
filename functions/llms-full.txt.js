// /llms-full.txt (v4.18.0): /llms.txt plus the full text of every published note
// (_lib/llms-full.js formats; the notes are read here, one KV get each, and the
// result sits in the edge cache like every rendered page).
import { cached } from './_lib/cache.js';
import { llmsText, TEXT_HEADERS } from './_lib/llms.js';
import { loadArticle } from './_lib/articles.js';
import { renderLlmsFull } from './_lib/llms-full.js';

export async function onRequest(ctx) {
  const { env, request } = ctx;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  return cached(ctx, async () => {
    const { text, published, notesDoc } = await llmsText(env, request);
    const docs = await Promise.all(published.map((a) => loadArticle(env, a.slug)));
    // A note the index lists but KV did not return: answer 503 rather than cache a
    // file with a hole in it for the next five minutes (cached() stores only 200s).
    if (docs.some((d) => !d)) {
      return new Response('llms-full.txt is temporarily incomplete; try again in a minute.\n', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '60' },
      });
    }
    const body = renderLlmsFull(text, docs, notesDoc);
    return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers: TEXT_HEADERS });
  });
}
