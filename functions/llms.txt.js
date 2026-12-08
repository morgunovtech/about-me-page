// /llms.txt with live subscriber counters — the text is built in _lib/llms.js,
// shared with /llms-full.txt.
import { cached } from './_lib/cache.js';
import { llmsText, TEXT_HEADERS } from './_lib/llms.js';

export async function onRequest(ctx) {
  const { env, request } = ctx;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  return cached(ctx, async () => {
    const { text } = await llmsText(env, request);
    return new Response(request.method === 'HEAD' ? null : text, { status: 200, headers: TEXT_HEADERS });
  });
}
