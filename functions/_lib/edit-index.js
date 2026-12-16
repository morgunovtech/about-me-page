// Strict reads for mutations. The public feed may fall back to an empty list,
// but a writer must distinguish an empty store from an unavailable one.
import { INDEX_KEY, articleKey } from './articles.js';
import { json } from './http.js';

export async function readIndexForEdit(env) {
  try {
    const index = await env.CONTENT.get(INDEX_KEY, 'json');
    if (index === null) {
      // The first note on a new installation is the only legitimate bootstrap.
      const { keys } = await env.CONTENT.list({ prefix: articleKey(''), limit: 1 });
      return keys.length ? null : [];
    }
    return Array.isArray(index) && index.every((row) => row && typeof row.slug === 'string') ? index : null;
  } catch {
    return null;
  }
}

export const unreadableIndex = () =>
  json({ error: 'Не удалось прочитать список статей. Изменения не записаны.' }, 503);

// Re-read before committing a possibly long import. Apply only the touched
// slugs to the latest visible list. KV offers no cross-key transaction.
export async function updateIndex(env, before, entries, remove = null) {
  if (!entries.length && remove === null) return true;
  try {
    const current = await env.CONTENT.get(INDEX_KEY, 'json');
    if (current === null && before.length) return false;
    const next = current === null ? [] : current;
    if (!Array.isArray(next)) return false;
    const changes = new Map(entries.map((entry) => [entry.slug, entry]));
    const updated = [];
    for (const row of next) {
      if (!row || typeof row.slug !== 'string') return false;
      if (row.slug !== remove) updated.push(changes.get(row.slug) ?? row);
      changes.delete(row.slug);
    }
    await env.CONTENT.put(INDEX_KEY, JSON.stringify([...changes.values()].reverse().concat(updated)));
    return true;
  } catch {
    return false;
  }
}
