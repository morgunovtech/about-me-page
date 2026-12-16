// The text of /llms.txt with live numbers, shared by /llms.txt and
// /llms-full.txt (v4.18.0). The committed llms.txt is the template ({total},
// {telegram}, {linkedin}, {youtube}, {instagram}; {years} from facts.js; {notes}
// the list of own notes); the numbers come from the same counters() and facts()
// the homepage renders, so the AI-facing files can never disagree with the page.
import { loadDoc, loadSubscribers } from './content.js';
import { counters } from './render.js';
import { loadArticleIndex, publishedSorted } from './articles.js';
import { notesList } from './notes-feed.js';
import { facts, fillFacts } from './facts.js';

// → { text, published, notesDoc }: published is the index, newest first.
export async function llmsText(env, request) {
  const [asset, doc, subs, index, notesDoc] = await Promise.all([
    env.ASSETS.fetch(new URL('/llms.txt', request.url)),
    loadDoc(env, 'home'),
    loadSubscribers(env),
    loadArticleIndex(env),
    loadDoc(env, 'notes'),
  ]);
  const published = publishedSorted(index);
  let text = await asset.text();
  text = text.replace('{notes}\n', notesList(published, notesDoc));
  if (doc) {
    if (subs) doc._live = { subscribers: subs };
    const c = counters(doc, 'en');
    text = text.replace(/\{(telegram|linkedin|youtube|instagram|total)\}/g, (m, k) => {
      const note = k === 'total' ? c.note : k === 'telegram' ? c.telegramNote : '';
      if (c[k] == null) return c.note ? 'unavailable' : m;
      return note ? c[k] + ' (' + note + ')' : c[k];
    });
    if (c.note) text = text.replaceAll('follows across four platforms', 'follows across social channels');
    // «{years} in tech» — the homepage's counted figures (facts.js, v4.13.0).
    text = fillFacts(text, facts(doc), 'en');
  }
  const headers = subs?.unavailable ? { ...TEXT_HEADERS, 'cache-control': 'no-store' } : TEXT_HEADERS;
  return { text, published, notesDoc, headers };
}

export const TEXT_HEADERS = {
  'content-type': 'text/plain; charset=utf-8',
  'cache-control': 'public, max-age=300, stale-while-revalidate=86400',
};
