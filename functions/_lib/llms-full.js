// /llms-full.txt (v4.18.0): llms.txt followed by the full text of every published
// note, so an assistant that reads one file can quote the owner's writing, not
// only the list of titles. A note goes in English where its translation exists
// (the same rule as the note's /en/ page), else in Russian, marked so. The body
// is the editor's sanitized HTML (p, h2, h3, ul/ol/li, a, strong, em, s, u, code,
// br, hr, blockquote, figure/img/figcaption); it is written out as plain
// markdown. Pure functions only: the route reads KV, this file only formats.
import { ORIGIN } from './site.js';
import { pickL, topicsOf } from './notes-feed.js';

const ENTITY = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", mdash: '—', ndash: '–', laquo: '«', raquo: '»', hellip: '…' };
const decode = (s) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
const attr = (tag, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return m ? m[1] : '';
};
const abs = (href) => (href.startsWith('/') && !href.startsWith('//') ? ORIGIN + href : href);
const inner = (s) => s.replace(/\s+/g, ' ').trim();

// The body of a note as markdown. Headings of the note sit two levels below the
// note's own («#### » for h2), so the file keeps one outline.
export function htmlToMarkdown(html) {
  let s = String(html || '').replace(/\r\n?/g, '\n');
  // Pictures: the caption (else the alt text) in words; the image itself is not text.
  s = s.replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (m, body) => {
    const cap = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(body);
    const img = /<img\b[^>]*>/i.exec(body);
    const text = inner((cap && cap[1].replace(/<[^>]*>/g, '')) || (img && attr(img[0], 'alt')) || '');
    return text ? `\n\n[Image: ${text}]\n\n` : '\n\n';
  });
  s = s.replace(/<img\b[^>]*>/gi, (m) => {
    const alt = inner(attr(m, 'alt'));
    return alt ? `[Image: ${alt}]` : '';
  });
  // Inline marks.
  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (m, a, text) => {
    const href = attr(a, 'href');
    const t = inner(text);
    if (!href) return t;
    return t ? `[${t}](${abs(href)})` : abs(href);
  });
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (m, t, x) => (inner(x) ? `**${inner(x)}**` : ''));
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (m, t, x) => (inner(x) ? `*${inner(x)}*` : ''));
  s = s.replace(/<s\b[^>]*>([\s\S]*?)<\/s>/gi, (m, x) => (inner(x) ? `~~${inner(x)}~~` : ''));
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (m, x) => '`' + x + '`');
  s = s.replace(/<\/?u\b[^>]*>/gi, '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  // Blocks.
  s = s.replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (m, x) => `\n\n#### ${inner(x)}\n\n`);
  s = s.replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (m, x) => `\n\n##### ${inner(x)}\n\n`);
  s = s.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (m, x) => `\n\n${x.trim()}\n\n`);
  s = s.replace(/<hr\b[^>]*>/gi, '\n\n---\n\n');
  // Lists, innermost first: a nested list ends up indented under its item.
  const LIST = /<(ul|ol)\b[^>]*>((?:(?!<(?:ul|ol)\b)[\s\S])*?)<\/\1>/i;
  for (let guard = 0; LIST.test(s) && guard < 200; guard++) {
    s = s.replace(LIST, (m, kind, body) => {
      const items = [...body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((x) => x[1]);
      const out = items.map((it, i) => {
        const lines = it.replace(/\n{2,}/g, '\n').trim().split('\n').map((l) => l.trim()).filter(Boolean);
        const mark = kind.toLowerCase() === 'ol' ? `${i + 1}. ` : '- ';
        return mark + lines.map((l, k) => (k ? '  ' + l : l)).join('\n');
      });
      return `\n\n${out.join('\n')}\n\n`;
    });
  }
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, x) => {
    const lines = x.replace(/<[^>]*>/g, '').trim().split('\n').map((l) => l.trim());
    return '\n\n' + lines.map((l) => (l ? '> ' + l : '>')).join('\n') + '\n\n';
  });
  s = s.replace(/<[^>]*>/g, '');
  s = decode(s).replace(/[  ]/g, ' ');
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, '').replace(/^([ \t]+)(.*)$/, (m, sp, rest) => (/^(?:- |\d+\. )/.test(rest) ? sp + rest : rest)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

// One note as a section of the file.
export function noteSection(doc, notesDoc) {
  const en = nonEmpty(doc.title && doc.title.en) && nonEmpty(doc.body && doc.body.en);
  const lang = en ? 'en' : 'ru';
  const title = pickL(doc.title, lang).trim();
  const url = ORIGIN + (en ? '/en' : '') + '/notes/' + doc.slug;
  const names = new Map(topicsOf(notesDoc).map((t) => [t.key, pickL(t.name, 'en')]));
  const topics = (doc.tags || []).map((k) => names.get(k)).filter(Boolean);
  const head = [
    `### ${title}${en ? '' : ' (in Russian)'}`,
    '',
    `- URL: ${url}` + (en ? ` (Russian original: ${ORIGIN}/notes/${doc.slug})` : ''),
    `- Published: ${doc.date || ''}` + (doc.dateModified && doc.dateModified !== doc.date ? ` · updated ${String(doc.dateModified).slice(0, 10)}` : ''),
  ];
  if (topics.length) head.push(`- Topics: ${topics.join(', ')}`);
  return head.join('\n') + '\n\n' + htmlToMarkdown(pickL(doc.body, lang)) + '\n';
}

// The whole file: the rendered llms.txt, then the notes newest first.
export function renderLlmsFull(llmsText, docs, notesDoc) {
  const notes = (docs || []).filter((d) => d && d.status === 'published' && d.slug);
  const intro =
    '## Own notes — full text\n\n' +
    `The ${notes.length} published notes of the feed above, newest first, each with its address. ` +
    'Written by Semyon Morgunov; quote with a link to the note.\n';
  return String(llmsText).trimEnd() + '\n\n' + intro + notes.map((d) => '\n' + noteSection(d, notesDoc)).join('');
}
