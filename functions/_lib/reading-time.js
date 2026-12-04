// Reading time of an own note: an editorial estimate shown next to its date
// («6 мин» in the feed, «6 мин чтения» in the byline) so a reader can pick a
// piece by the time they have. Not a measurement: words of the visible text
// over a fixed pace — 200 a minute in Russian, 230 in English. Pure functions
// only (no I/O, no dependencies): the edge, the /admin write paths and the KV
// scripts all compute it the same way.
//
// What counts is the text a reader reads: paragraphs, headings, lists, quotes,
// a link's own words. What does not: tags and their attributes, the addresses
// behind links, code, pictures with their captions, and the service footer every
// imported note ends with — the italic paragraph «Впервые опубликовано… / First
// published…», the cover's credit.
export const WPM = { ru: 200, en: 230 };

// The trailing paragraph made only of <em> lines (the footer described above).
// A line's text never crosses its own </em>: one way to match each line, so a
// long italic paragraph in the middle of a note cannot make it backtrack.
const FOOTER = /<p>\s*(?:<em>(?:(?!<\/em>)[\s\S])*<\/em>\s*(?:<br\s*\/?>\s*)?)+<\/p>\s*$/i;
const DROP = /<(pre|code|figure|script|style|iframe|svg)\b[\s\S]*?<\/\1>/gi;
const ENTITY = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", mdash: '—', ndash: '–', laquo: '«', raquo: '»', hellip: '…' };

// The visible words of a note's body (HTML from the editor or the importers;
// a stray piece of the markdown subset reads the same).
export function readableText(body) {
  let s = String(body || '');
  s = s.replace(FOOTER, ' ').replace(DROP, ' ');
  s = s.replace(/\]\([^)]*\)/g, '] '); // [text](url) → text
  s = s.replace(/<[^>]*>/g, ' ');
  s = s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? ' ' + String.fromCodePoint(code) + ' ' : ' ';
    }
    return ENTITY[e.toLowerCase()] ?? ' ';
  });
  s = s.replace(/https?:\/\/\S+/g, ' '); // a bare address is not read as words
  return s.replace(/[\s\u00a0\u2009\u202f]+/g, ' ').trim();
}

// A word is a run without spaces that has a letter or a digit in it: «—», «·»,
// «*» and the like are not words; «e-com» and «18-летний» are one word each.
export function wordCount(text) {
  let n = 0;
  for (const w of String(text || '').split(' ')) if (/[\p{L}\p{N}]/u.test(w)) n++;
  return n;
}

// Whole minutes, at least one, for a body with any readable text; null for an
// empty one (or one that is only code, pictures and the footer).
export function readingMinutes(body, lang) {
  const words = wordCount(readableText(body));
  if (!words) return null;
  return Math.max(1, Math.ceil(words / (lang === 'en' ? WPM.en : WPM.ru)));
}

// Both languages of a note, for its index row. English only when the note is
// translated (an English title and body) — never the Russian text's time under
// the English page.
export function readingOf(doc) {
  const body = (doc && doc.body) || {};
  const title = (doc && doc.title) || {};
  const has = (v) => !!(v && String(v).trim());
  return {
    ru: readingMinutes(body.ru, 'ru'),
    en: has(title.en) && has(body.en) ? readingMinutes(body.en, 'en') : null,
  };
}

// «6 мин» / «6 min» — the feed's short form; `long` gives the byline's
// «6 мин чтения» / «6 min read». The number and its word never part (U+00A0).
export function readingLabel(min, lang, long = false) {
  const n = Number(min);
  if (!Number.isFinite(n) || n < 1) return '';
  const en = lang === 'en';
  return `${n}\u00a0${en ? 'min' : 'мин'}${long ? (en ? ' read' : ' чтения') : ''}`;
}
