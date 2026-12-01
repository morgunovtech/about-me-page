// Figures the site counts instead of storing (v4.13.0). A figure typed into a
// doc goes stale on its own: «10 лет в IT» stayed 10 through a new year, and
// «8 своих проектов» had to be retyped with every card. Here each one is read
// from the list it counts, on every render:
//
//   years    — this year minus the earliest year of the career list (the
//              first job, Skyeng, 2017); whole years, no months (owner,
//              2026-12-01: «можно просто год брать»)
//   itSince  — that earliest year
//   projects — the rows of «Ранние проекты» plus the cards of «Свои проекты»
//   since    — the earliest year of «Ранние проекты»
//   live     — the cards of «Свои проекты»
//
// Text anywhere in a doc may name them as placeholders — `{years}` («9 лет»,
// «9 years»: the number with its noun), `{projects}`, `{since}`, `{live}` —
// and `fillFacts` puts the figures in: the homepage stats, the Person JSON-LD,
// /consulting's lead, llms.txt. The editor shows the placeholder itself.
//
// «Now» is the render's clock at the edge; the static twins pass the date of
// the release (scripts/render-static.mjs), so a twin does not drift on the
// 1st of January and `render-static.mjs --check` stays deterministic.
//
// Pure, no imports beyond i18n: Node tests load it directly.

import { pick, pluralRu } from './i18n.js';

const YEAR = /\b(?:19|20)\d{2}\b/g;

// The earliest four-digit year in a field of a list's items, read in every
// language the field has (a period «2017 — 2022», a year «2009»).
export function firstYear(items, field) {
  let min = null;
  for (const it of Array.isArray(items) ? items : []) {
    const v = it && it[field];
    const texts = v && typeof v === 'object' ? Object.values(v) : [v];
    for (const t of texts) {
      for (const m of String(t == null ? '' : t).match(YEAR) || []) {
        const y = Number(m);
        if (min == null || y < min) min = y;
      }
    }
  }
  return min;
}

function yearOf(now) {
  const d = now instanceof Date ? now : new Date(now == null ? Date.now() : now);
  return Number.isNaN(d.getTime()) ? new Date().getUTCFullYear() : d.getUTCFullYear();
}

// The figures of a home doc. A doc without the lists yields nulls, and a
// placeholder whose figure is null stays as it is (fillFacts).
export function facts(home, now) {
  const s = (home && home.sections) || {};
  const career = (s.career && s.career.items) || [];
  const ventures = (s.ventures && s.ventures.items) || [];
  const products = (s.products && s.products.items) || [];
  const year = yearOf(now);
  const itSince = firstYear(career, 'period');
  return {
    year,
    itSince,
    years: itSince == null ? null : Math.max(0, year - itSince),
    projects: ventures.length + products.length || null,
    since: firstYear(ventures, 'year'),
    live: products.length || null,
  };
}

// The facts a renderer uses: a page that shows the homepage's content
// (HOME_PAGES) carries the home doc as `_home` (_middleware.js, the /admin
// preview, the static twins); the homepage counts its own.
export function factsOf(doc) {
  if (!doc) return facts(null);
  return facts(doc._home || doc, doc._now);
}

const YEARS_RU = ['год', 'года', 'лет'];
export function yearsPhrase(n, lang) {
  if (n == null) return null;
  return lang === 'en' ? `${n} ${n === 1 ? 'year' : 'years'}` : `${n} ${pluralRu(n, YEARS_RU)}`;
}

const PLACEHOLDER = /\{(years|projects|since|live)\}/g;
export function fillFacts(text, f, lang) {
  if (text == null || !f) return text;
  if (typeof text === 'object') return fillFacts(pick(text, lang), f, lang);
  return String(text).replace(PLACEHOLDER, (m, k) => {
    const v = k === 'years' ? yearsPhrase(f.years, lang) : f[k];
    return v == null ? m : String(v);
  });
}

// The pages that show the homepage's own content and so get the home doc
// attached as `_home`: /consulting names the years in tech, /privacy shows the
// homepage's product cards as «Мои инструменты» — the same cards, not copies.
export const HOME_PAGES = new Set(['consulting', 'privacy']);
