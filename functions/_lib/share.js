// «Поделиться» under a note's byline (v4.17.0): a text button, a status line
// read out politely, and the page's canonical address in a field for a manual
// copy. Rendered hidden — without JavaScript there is nothing to press;
// script.js (the block between share:start and share:end) shows it and does the
// work: the system share sheet, else the clipboard, else the selected field.
// A module of its own so tests can import it without the Worker's JSON imports.
import { escapeAttr } from './markdown.js';

export const SHARE = {
  ru: { label: 'Поделиться', copied: 'Ссылка скопирована', manual: 'Скопируйте ссылку — она выделена', field: 'Ссылка на статью' },
  en: { label: 'Share', copied: 'Link copied', manual: 'Copy the link — it is selected', field: 'Link to the article' },
};
export function shareHtml(url, title, lang) {
  const t = SHARE[lang === 'en' ? 'en' : 'ru'];
  return `<div class="v4-article-share" data-share hidden data-share-title="${escapeAttr(title || '')}" data-share-copied="${escapeAttr(t.copied)}" data-share-manual="${escapeAttr(t.manual)}">`
    + `<button type="button" class="v4-btn v4-btn--sm" data-share-btn>${t.label}</button>`
    + `<span class="v4-share-status" role="status" aria-live="polite" data-share-status></span>`
    + `<input class="v4-share-url" type="text" readonly value="${escapeAttr(url)}" aria-label="${escapeAttr(t.field)}" data-share-url hidden />`
    + `</div>`;
}

