import { readForEdit, validPageKey } from '../../_lib/content.js';
import { json } from '../../_lib/http.js';

export async function onRequestGet({ request, env }) {
  const page = new URL(request.url).searchParams.get('page') || 'home';
  if (!validPageKey(page)) return json({ error: 'unknown page: ' + page }, 404);
  try {
    const { doc, baseRev } = await readForEdit(env, page);
    if (!doc) return json({ error: 'unknown page: ' + page }, 404);
    return json(doc, 200, { 'X-Editor-Revision': String(baseRev) });
  } catch {
    return json({ error: 'Не удалось прочитать страницу. Повторите загрузку.' }, 503);
  }
}
