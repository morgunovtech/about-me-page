// Component renderers. Each entry in `renderers` returns the inner HTML for a
// container marked with data-cms-list in the template. Markup mirrors the
// static templates exactly so the rendered page is visually identical.
//
// Edit mode: when called with edit=true (only from the admin preview), each
// renderer also emits invisible edit anchors so the inline editor can map a
// clicked element back to a doc path:
//   data-cms-text="path"   → plaintext leaf (contenteditable)
//   data-cms-md="path"     → inline-markdown leaf
//   data-edit-item="path"  → a list item (reorder / delete handle)
// The list container itself gets data-edit-list (set in overlay.js).
// edit=false (the public render) emits none of these → output is byte-identical.

import { pick, NEW_TAB, outMark, fmtDate, pluralRu } from './i18n.js';
import { sampleStatus } from './ingest.js';
import { factsOf, fillFacts } from './facts.js';
import { kitCheckedDay } from './kit.js';
import { viewsLabel, noteKind } from './notes-feed.js';
import { noteUrl } from './articles.js';
import { escapeHtml, escapeAttr, isExternal, safeHref, renderInline, renderCtx, renderProse } from './markdown.js';

// Edit-anchor emitters — all yield '' unless edit is true.
const eItem = (edit, path) => (edit ? ` data-edit-item="${path}"` : '');
const eText = (edit, path) => (edit ? ` data-cms-text="${path}"` : '');
const eMd = (edit, path) => (edit ? ` data-cms-md="${path}"` : '');
// Wrap an inline run in an editable span (edit only); pass-through otherwise so
// the public render keeps the exact original markup. eWrap = plaintext leaf,
// eWrapMd = inline-markdown leaf (renderInline output → preserves links/bold).
const eWrap = (edit, path, html) => (edit ? `<span data-cms-text="${path}">${html}</span>` : html);
const eWrapMd = (edit, path, html) => (edit ? `<span data-cms-md="${path}">${html}</span>` : html);

// Doc paths for each list slot — used by overlay.js to mark the container with
// data-edit-list (the "+ add" target) and by the editor for reorder/delete.
export const LIST_PATHS = {
  heroCtas: 'hero.ctas',
  stats: 'stats',
  career: 'sections.career.items',
  ventures: 'sections.ventures.items',
  products: 'sections.products.items',
  contact: 'sections.contact.ctas',
  usesGear: 'sections.hardware.groups',
  usesProducts: 'sections.software.cards',
  usesPrinciples: 'sections.principles.groups',
};

// Subscribers stat channels: mono abbreviations, not icons — the design system
// keeps content icon-free. The abbreviation is visual; screen readers get the name.
const CHANNELS = [
  ['telegram', 'TG', 'Telegram'],
  ['linkedin', 'LI', 'LinkedIn'],
  ['youtube', 'YT', 'YouTube'],
  // v4.7.0: SocialTracker pushes every network it watches; the ingest kept
  // three of them, so the total missed Instagram (6 295 against the owner's 6 476).
  ['instagram', 'IG', 'Instagram'],
];

// A single CTA / button anchor. Labels are plaintext (no markdown) — they are
// data-cms-text leaves in the editor; primary styling and target/rel are derived.
// `path` points at the cta object; `asItem` marks it as a reorderable list item.
function btn(cta, lang, edit, path, asItem, primary) {
  const href = safeHref(pick(cta.href, lang) || cta.href);
  const label = escapeHtml(pick(cta.label, lang)); // labels are plaintext leaves (data-cms-text)
  const isPrimary = primary == null ? cta.primary === true : !!primary;
  const cls = 'v4-btn' + (isPrimary ? ' v4-btn-primary' : '');
  const ext = isExternal(href);
  return `<a class="${cls}" href="${escapeAttr(href)}"${
    ext ? ' target="_blank" rel="noopener noreferrer"' : ''
  }${asItem ? eItem(edit, path) : ''}${path ? eText(edit, path + '.label') : ''}>${label}</a>`;
}

// A "→ ..." footer link (always external in home content).
// A «more» link names what is behind it; the glyph is the renderer's, never
// the content's: «→» for a page of this site, «↗» for a link that leaves it.
// A glyph typed into the label is dropped, so a stored «→ …» cannot double it.
export function plainLabel(label) {
  return String(label == null ? '' : label).replace(/^\s*[→↗]\s*/, '').replace(/\s*[→↗]\s*$/, '');
}

function moreLink(more, lang, edit, path) {
  const href = safeHref(pick(more.href, lang));
  const label = escapeHtml(plainLabel(pick(more.label, lang)));
  const ext = isExternal(href);
  const mark = ext ? outMark(lang) : '<span aria-hidden="true">&nbsp;→</span>';
  return `<div class="v4-more"><a href="${escapeAttr(href)}"${
    ext ? ' target="_blank" rel="noopener noreferrer"' : ''
  }><span${path ? eText(edit, path + '.label') : ''}>${label}</span>${mark}</a></div>`;
}

function group(n, sep) {
  return String(Math.floor(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}
export function fmtNum(n, lang) {
  return group(n, lang === 'en' ? ',' : '\u00a0');
}

// Subscriber counters — THE single source for every number on the page that
// mentions followers (the stats strip, the /notes channel panel, llms.txt).
// Live SocialBot numbers win when the subscribers stat is on auto; otherwise
// the doc's own channel values. Formatted per language (RU nbsp / EN comma).
// Sample age is re-evaluated on each render, including days with no push.
// A legacy delivery date is not evidence of when a network was read.
function sampleNote(live, ch, lang) {
  const sample = live.samples?.[ch];
  const at = Date.parse(sample?.collectedAt);
  const status = sampleStatus(live, ch);
  if (!Number.isFinite(at) || status === 'future') {
    if (!live.updatedAt && live.schema !== 2) return '';
    return lang === 'ru' ? 'дата замера неизвестна' : 'measurement date unknown';
  }
  const day = new Date(at).toISOString().slice(0, 10);
  if (status !== 'fresh') {
    return (lang === 'ru' ? 'данные за ' : 'as of ') + day;
  }
  return '';
}

export function counters(doc, lang) {
  const stat = (doc.stats || []).find((x) => x && x.kind === 'subscribers');
  const live = doc._live && doc._live.subscribers;
  const useLive = !!live && (!stat || stat.auto !== false);
  if (useLive && live.unavailable) {
    const note = lang === 'ru' ? 'Данные временно недоступны' : 'Counts temporarily unavailable';
    return { total: '—', note, telegramNote: note };
  }
  const out = {};
  let sum = 0;
  const notes = [];
  for (const [ch, , name] of CHANNELS) {
    if (useLive && live[ch] != null) {
      out[ch] = fmtNum(live[ch], lang);
      sum += Number(live[ch]) || 0;
      const note = sampleNote(live, ch, lang);
      if (note) {
        notes.push(name + ' — ' + note);
        if (ch === 'telegram') out.telegramNote = note;
      }
    } else if (useLive && live.schema === 2) {
      // Explicitly disabled or still awaiting a first reading: never invent
      // a live number from the template, even if it contains this channel.
      continue;
    } else if (stat && stat.channels && stat.channels[ch] != null) {
      const v = pick(stat.channels[ch], lang);
      out[ch] = escapeHtml(v);
      sum += Number(String(v).replace(/\D/g, '')) || 0;
    }
  }
  if (useLive) {
    const count = CHANNELS.filter(([ch]) => out[ch] != null).length;
    out.total = count ? fmtNum(sum, lang) : '—';
    if (live.schema === 2 && count < CHANNELS.length) {
      notes.unshift(lang === 'ru' ? 'Данные неполные' : 'Partial data');
    }
    if (notes.length) out.note = notes.join(' · ');
  } else if (stat && stat.value != null) out.total = escapeHtml(pick(stat.value, lang));
  // A doc that stores the channels but no total of its own (/collaborate's
  // `audience.channels`): the total is their sum, as the live one is.
  else if (sum) out.total = fmtNum(sum, lang);
  return out;
}

// pluralRu lives in i18n.js (facts.js declines «лет» with it); re-exported for
// the callers that import it from here.
export { pluralRu };

// The subscribers total is live, so its RU unit must agree with whatever
// number arrives («6 069 подписчиков», «5 772 подписчика»). Recognised nouns
// are declined from the stored unit; anything else (and EN) passes through.
// The counted figures (v4.13.0) decline too: «лет в IT» (21 год, 22 года),
// «своих проектов» (1 свой проект, 3 своих проекта) — a form may be a phrase.
const RU_PLURALS = [
  ['подписчик', 'подписчика', 'подписчиков'],
  ['подписка', 'подписки', 'подписок'],
  ['год', 'года', 'лет'],
  ['свой проект', 'своих проекта', 'своих проектов'],
];
export function unitFor(unit, lang, total) {
  if (lang !== 'ru' || total == null) return unit;
  const n = Number(String(total).replace(/\D/g, ''));
  if (!Number.isFinite(n) || !String(total).replace(/\D/g, '')) return unit;
  // The counted noun opens the unit: «подписчиков в Telegram» (/collaborate)
  // declines «подписчиков» and keeps the rest. Words may be joined by a no-break space.
  const text = String(unit).trim();
  const words = text.replace(/\u00a0/g, ' ');
  for (const forms of RU_PLURALS) {
    const form = forms.find((f) => words === f || words.startsWith(f + ' '));
    if (form) return pluralRu(n, forms) + text.slice(form.length);
  }
  return unit;
}

// A figure the site counts (v4.13.0, facts.js): «лет в IT» from the career,
// «своих проектов» from the two project lists. The number is never typed, so
// the editor offers no leaf for it; the unit and the aside stay editable, and
// the aside may name the figures ({since}, {live}).
const COUNTED = { years: 'years', projects: 'projects' };

function statBlock(s, lang, doc, edit, path) {
  if (s.kind === 'subscribers') {
    const c = counters(doc, lang);
    // The total/channel numbers are auto/live (managed via the Settings drawer),
    // so only the unit label is inline-editable here.
    return `<div class="v4-stat"${eItem(edit, path)}>
        <div class="v4-stat-value">${c.total || ''}</div>
        <div class="v4-stat-unit"${eText(edit, path + '.unit')}>${escapeHtml(edit ? pick(s.unit, lang) : unitFor(pick(s.unit, lang), lang, c.total))}</div>
        <div class="v4-stat-aside">${CHANNELS.filter(([ch]) => c[ch])
          .map(([ch, abbr, name]) => `<span class="v4-stat-channel"><span aria-hidden="true">${abbr}</span><span class="sr-only">${name}:</span>&nbsp;${c[ch]}</span>`)
          .join('<span aria-hidden="true"> · </span>')}</div>${c.note ? `<div class="v4-stat-aside">${escapeHtml(c.note)}</div>` : ''}
      </div>`;
  }
  // A figure may lead to the section that holds what it counts («8 своих
  // проектов» → #projects, v4.6.0): the figure and its words are one link.
  const href = !edit && s.href ? safeHref(pick(s.href, lang) || s.href) : '';
  const counted = COUNTED[s.kind];
  const f = counted ? factsOf(doc) : null;
  const n = f ? f[counted] : null;
  const value = n != null ? fmtNum(n, lang) : escapeHtml(pick(s.value, lang));
  const unit = pick(s.unit, lang);
  const aside = pick(s.aside, lang);
  const figure = `<div class="v4-stat-value"${n != null ? '' : eText(edit, path + '.value')}>${value}</div>
        <div class="v4-stat-unit"${eText(edit, path + '.unit')}>${escapeHtml(edit || n == null ? unit : unitFor(unit, lang, n))}</div>`;
  return `<div class="v4-stat"${eItem(edit, path)}>
        ${href ? `<a class="v4-stat-link" href="${escapeAttr(href)}">${figure}</a>` : figure}
        <div class="v4-stat-aside"${eText(edit, path + '.aside')}>${escapeHtml(edit ? aside : fillFacts(aside, factsOf(doc), lang))}</div>
      </div>`;
}

function careerRow(it, lang, edit, path) {
  // «Now» is said once, by the period («2026 — сейчас») and the first place in
  // the list: no live dot and no sr-only «current role» beside the company.
  const company = eWrapMd(edit, path + '.company', renderInline(pick(it.company, lang)));
  return `<div class="v4-career-row"${eItem(edit, path)}>
            <div class="period"${eText(edit, path + '.period')}>${escapeHtml(pick(it.period, lang))}</div>
            <div>
              <div class="company">${company}</div>
              <div class="role"${eText(edit, path + '.role')}>${escapeHtml(pick(it.role, lang))}</div>
            </div>
            <div class="ctx"${eMd(edit, path + '.ctx')}>${renderCtx(pick(it.ctx, lang))}</div>
          </div>`;
}

function helpBlock(b, lang, edit, path) {
  if (b.type === 'subhead')
    return `<h3 class="v4-h3"${eItem(edit, path)}${eText(edit, path + '.text')}>${escapeHtml(pick(b.text, lang))}</h3>`;
  if (b.type === 'list') {
    return `<ul class="v4-list"${eItem(edit, path)}${edit ? ` data-edit-list="${path}.items"` : ''}>${b.items
      .map((i, j) => `<li${eItem(edit, path + '.items.' + j)}${eMd(edit, path + '.items.' + j)}>${renderInline(pick(i, lang))}</li>`)
      .join('')}</ul>`;
  }
  return '';
}

function ventureRow(it, lang, edit, path) {
  return `<div class="v4-venture"${eItem(edit, path)}>
            <div class="year"${eText(edit, path + '.year')}>${escapeHtml(it.year)}</div>
            <div>
              <div class="name">${eWrapMd(edit, path + '.name', renderInline(pick(it.name, lang)))} <span class="role-aside">· ${eWrap(edit, path + '.role', escapeHtml(pick(it.role, lang)))}</span></div>
              <div class="arc"${eText(edit, path + '.arc')}>${escapeHtml(pick(it.arc, lang))}</div>
            </div>
          </div>`;
}

// One card for every card-shaped thing on the site (home products, /uses
// software, /consulting tiers): head row (the caption · a fact), name, body,
// CTA. Every text leaf is inline markdown → renderInline escapes it.
// No «live» mark: a product under «Работает» says so by standing there (the
// pulsing dot beside every card of the list told nothing, owner 2026-11-25);
// a doc's `live` flag is simply not read.
function card({ id, item, cls, tag, meta, metaClass, metaPath, name, nameTag = 'h3', body, cta, edit, path }) {
  // metaPath: the meta's own edit leaf; null when the meta carries its own anchors.
  const metaLeaf = metaPath === undefined ? path + '.version' : metaPath;
  return `<article${id ? ` id="${escapeAttr(id)}"` : ''} class="v4-product${cls ? ' ' + cls : ''}"${item ? eItem(edit, path) : ''}>
          <div class="v4-product-head">
            <span class="v4-tag"${eText(edit, path + '.tag')}>${tag}</span>
            <span${metaClass ? ` class="${metaClass}"` : ''}${metaLeaf ? eText(edit, metaLeaf) : ''}>${meta}</span>
          </div>
          <${nameTag} class="v4-product-name"${eText(edit, path + '.name')}>${name}</${nameTag}>
          ${body}${cta ? `\n          ${cta}` : ''}
        </article>`;
}

// The kind of a product, read in a line of text: the doc keeps the caption
// word («BOT», «WEB», «CLAUDE», «AI»); the card says it in the line's own case.
const KIND = { BOT: { ru: 'Telegram-бот', en: 'Telegram bot' }, WEB: { ru: 'Веб', en: 'Web' }, CLAUDE: { ru: 'Для Claude Code', en: 'For Claude Code' }, AI: { ru: 'Для ИИ-ассистента', en: 'For an AI assistant' } };
function kindLabel(tag, lang) {
  const t = String(tag || '').trim();
  const k = KIND[t.toUpperCase()];
  return k ? k[lang === 'en' ? 'en' : 'ru'] : renderInline(t);
}

// A product of mine (the homepage, /privacy «Мои инструменты»), v4.2.0: one
// line — the name, which is the link to the product, and after it, quieter,
// what it is and its version («Бот · v3.13»); then the description. No
// button: the name is the action (owner, 2026-11-26). The version and the
// description follow GitHub: on the public render from the live record
// (_lib/products.js, v4.13.0), in the seed through scripts/sync-products.mjs;
// the doc's `cta` gives the address.
// The version links the product's CHANGELOG.md on GitHub (v4.6.0), the way the
// footer's build mark links this site's: a word of the line, no arrow; a screen
// reader hears what is behind it.
// A card with a `repo` takes its version and description from GitHub
// (v4.14.0, _lib/products.js) on the public page, whatever the doc says: in
// the editor those two are no leaves to type into, and the pointer says where
// they are edited (v4.15.0). The name, the caption and the link stay the doc's.
const FROM_GITHUB = 'Из GitHub: правится в README и CHANGELOG репозитория';
const fromGitHub = (edit) => (edit ? ` title="${FROM_GITHUB}"` : '');

function productCard(it, lang, edit, path) {
  const synced = !!it.repo;
  const href = it.cta ? safeHref(pick(it.cta.href, lang) || it.cta.href) : '';
  const name = renderInline(it.name);
  const link = !edit && href
    ? `<a href="${escapeAttr(href)}"${isExternal(href) ? ` target="_blank" rel="noopener noreferrer">${name}${outMark(lang)}` : `>${name}`}</a>`
    : name;
  const kind = edit ? renderInline(it.tag) : kindLabel(it.tag, lang);
  const version = it.version ? renderInline(it.version) : '';
  const log = !edit && version && it.repo ? `https://github.com/${it.repo}/blob/main/CHANGELOG.md` : '';
  const what = lang === 'en'
    ? `What’s new in ${plainLabel(it.name)} ${plainLabel(it.version)}`
    : `Что нового в ${plainLabel(it.name)} ${plainLabel(it.version)}`;
  const ver = log
    ? `<a href="${escapeAttr(log)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeAttr(what + NEW_TAB[lang === 'en' ? 'en' : 'ru'])}">${version}</a>`
    : `<span${synced ? fromGitHub(edit) : eText(edit, path + '.version')}>${version}</span>`;
  // The whole card is the way in (v4.13.0, owner: a reader who does not see
  // where to press still lands on the product): the name's link reaches over
  // the card (.v4-product--link in styles.css), the version stays its own link.
  const whole = !edit && href ? ' v4-product--link' : '';
  return `<article class="v4-product${whole}"${eItem(edit, path)}>
          <div class="v4-product-head">
            <h3 class="v4-product-name"${eText(edit, path + '.name')}>${link}</h3>
            <span class="v4-product-meta"><span${eText(edit, path + '.tag')}>${kind}</span>${
      version ? `&nbsp;· ${ver}` : ''}</span>
          </div>
          <p class="v4-product-desc"${synced ? fromGitHub(edit) : eText(edit, path + '.desc')}>${renderInline(pick(it.desc, lang))}</p>
        </article>`;
}

// The Telegram channel block on /notes: a panel that says what the channel is
// and how it differs from the notes here (posts are more frequent and looser),
// how many read it — the live counter with its noun declined — and one small
// «Подписаться» button. It replaced a «CHANNEL» tag with a counter floating at
// the other end of the row (owner, 2026-11-25).
const SUBSCRIBERS_RU = ['подписчик', 'подписчика', 'подписчиков'];
export function channelItem(it, lang, doc) {
  const l = lang === 'en' ? 'en' : 'ru';
  const c = counters(doc, l);
  const n = Number(String(c.telegram == null ? '' : c.telegram).replace(/\D/g, ''));
  const count = c.telegram && n > 0
    ? `${c.telegram}&nbsp;${l === 'ru' ? pluralRu(n, SUBSCRIBERS_RU) : n === 1 ? 'subscriber' : 'subscribers'}`
    : '';
  const since = pick(it.since, l) ? escapeHtml(pick(it.since, l)) : '';
  const more = it.more ? extLink({ label: plainLabel(pick(it.more.label, l)), href: it.more.href }, l) : '';
  const meta = [count, c.telegramNote, since, more].filter(Boolean).join(' · ');
  const href = it.cta ? safeHref(pick(it.cta.href, l) || it.cta.href) : '';
  const cta = href
    ? `\n          <a class="v4-btn v4-btn--sm" href="${escapeAttr(href)}"${
      isExternal(href) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escapeHtml(pick(it.cta.label, l))}</a>`
    : '';
  return `<section class="v4-channel" aria-labelledby="channel-title">
          <div>
            <h2 class="v4-channel-title" id="channel-title">${renderInline(pick(it.title, l))}</h2>
            <p class="v4-channel-desc">${renderInline(pick(it.prose, l))}</p>${
      meta ? `\n            <p class="v4-channel-meta">${meta}</p>` : ''}
          </div>${cta}
        </section>`;
}

// --- /privacy (structured) ---
// «Мои инструменты» are the homepage's product cards themselves (v4.13.0): the
// section names them by repo, and the cards come from the home doc — one card
// per product, its version and description following GitHub (_lib/products.js,
// v4.14.0), never a copy to keep in step. (Until v4.11.0 a tool that was not
// ready, Good Pass, stood there as a pale «скоро» card; until v4.13.0 the cards
// were copies in this doc.)

// An off-site link inside a block of facts or a line of meta. `mark: false`
// leaves the «↗» out where every link of the block leaves the site (the kit's
// facts: six arrows a row said nothing); the new-tab note for screen readers
// stays either way.
function extLink(l, lang, { mark = true } = {}) {
  const href = safeHref(pick(l.href, lang) || l.href);
  const tail = mark ? outMark(lang) : `<span class="sr-only">${NEW_TAB[lang === 'en' ? 'en' : 'ru']}</span>`;
  return `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">${renderInline(pick(l.label, lang))}${tail}</a>`;
}

// The words of a kit row's facts (v4.13.0, owner: «Платформа», «Аналоги»).
const KIT_TERMS = {
  ru: { audit: 'Аудит', none: 'публичного нет', code: 'Код', os: 'Платформа', alt: 'Аналоги' },
  en: { audit: 'Audit', none: 'none published', code: 'Code', os: 'Platform', alt: 'Alternatives' },
};

// The newest audit of an app (v4.13.0, owner: the latest one is enough): the
// one whose label names the latest year; of two from the same year, the one
// listed first. The doc keeps them all.
export function latestAudit(audits) {
  let best = null;
  let bestYear = -1;
  for (const a of audits || []) {
    const years = String(pick(a && a.label, 'en') || '').match(/\b(?:19|20)\d{2}\b/g) || [];
    const year = years.length ? Math.max(...years.map(Number)) : 0;
    if (year > bestYear) { best = a; bestYear = year; }
  }
  return best;
}

// «Проверенные приложения»: one ROW per app — everything about it on one line
// of the page. Left: the name, what it is and what it costs, and the one way
// in — a small button to the official site («Скачать →», the action is the
// doc's `cta.label`). Middle: why this one. Right: the proof as links — the
// latest independent audit, the source code, the platforms, the alternatives.
// The section's lead says every button leads to the official site (v4.13.0:
// the site's address beside each button was dropped, owner). An app with no
// public audit says so in its own row — `unaudited: true` on the item; until
// v4.13.0 it stood alone in a group of its own with a note.
function kitRow(it, lang) {
  const l = lang === 'en' ? 'en' : 'ru';
  const t = KIT_TERMS[l];
  const href = it.cta ? safeHref(pick(it.cta.href, lang) || it.cta.href) : '';
  const name = renderInline(it.name);
  const kind = [pick(it.tag, lang), pick(it.price, lang)].filter(Boolean).map((x) => renderInline(x)).join(' · ');
  const link = (x) => extLink(x, lang, { mark: false });
  const rows = [];
  const audit = latestAudit(it.audits);
  rows.push([t.audit, audit ? link(audit) : t.none]);
  if (it.source) rows.push([t.code, link(it.source)]);
  if (it.platforms) rows.push([t.os, renderInline(pick(it.platforms, lang))]);
  if ((it.alternatives || []).length) rows.push([t.alt, it.alternatives.map(link).join(', ')]);
  // The button reads as every button that leaves the site, «Скачать →»; a
  // screen reader hears which app it is for and that a new tab opens, not
  // «Скачать» twelve times (the visible label is the start of that name).
  const label = href ? String(pick(it.cta.label, lang) || '') : '';
  const named = `${plainLabel(label)} ${plainLabel(it.name)}${NEW_TAB[l]}`;
  const get = href
    ? `\n              <p class="v4-kit-get"><a class="v4-btn v4-btn--sm" href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeAttr(named)}">${escapeHtml(label)}</a></p>`
    : '';
  return `<article class="v4-kit-row">
            <div class="v4-kit-id">
              <h4 class="v4-kit-name">${name}</h4>${
      kind ? `\n              <p class="v4-kit-kind">${kind}</p>` : ''}${get}
            </div>
            <p class="v4-kit-desc">${renderInline(pick(it.desc, lang))}</p>
            <dl class="v4-kit-facts">${rows.map(([dt, dd]) => `<div><dt>${dt}</dt> <dd>${dd}</dd></div>`).join('')}</dl>
          </article>`;
}

// --- /uses cards (structured) ---
// Text leaves are inline markdown (**bold**, `code`, literal NBSP) — the same
// contract as the home page; alt/href/image are attribute-escaped.
function gearCard(c, lang) {
  return `<article class="v4-use">
                <div class="v4-use-image">
                  <img src="${escapeAttr(c.image)}" alt="${escapeAttr(pick(c.alt, lang))}" loading="lazy" width="800" height="800" />
                </div>
                <span class="v4-tag">${renderInline(pick(c.tag, lang))}</span>
                <h4 class="v4-use-name">${renderInline(pick(c.name, lang))}</h4>
                <p class="v4-use-desc">${renderInline(pick(c.desc, lang))}</p>
              </article>`;
}
function gearGroup(g, lang) {
  return `<h3 class="v4-h3">${renderInline(pick(g.heading, lang))}</h3>
            <div class="v4-uses">
              ${g.cards.map((c) => gearCard(c, lang)).join('\n              ')}
            </div>`;
}
function softCard(c, lang) {
  return card({
    tag: renderInline(pick(c.tag, lang)),
    meta: renderInline(pick(c.price, lang)),
    name: renderInline(pick(c.name, lang)),
    body: `<p class="v4-product-desc">${renderInline(pick(c.desc, lang))}</p>`,
    cta: btn(c.cta, lang, false, '', false),
    edit: false, path: '',
  });
}

// --- /collaborate (structured) ---
// Multi-paragraph prose is block markdown (\n\n-joined paragraphs, "- " lists).
const liList = (items, lang, cls = 'v4-list') => `<ul class="${cls}">${(items || []).map((i) => `<li>${renderInline(pick(i, lang))}</li>`).join('')}</ul>`;
function tierCard(t, lang) {
  return card({
    id: t.id,
    tag: renderInline(pick(t.tag, lang)),
    meta: renderInline(pick(t.price, lang)),
    metaClass: 'v4-pricing',
    name: renderInline(pick(t.name, lang)),
    body: liList(t.features, lang),
    cta: btn(t.cta, lang, false, '', false),
    edit: false, path: '',
  });
}

// Where a feed entry lives, in one word: the platform of an external material
// (derived from its address, so it cannot be mistyped) or «Заметка» for a note
// of this site — «Эссе» for one tagged `essays` (noteKind, v4.10.0). It replaces the free-text tag (TALK / VIDEO / ARTICLE).
export function feedSource(e, lang) {
  if (e.kind === 'note') return noteKind(e.item, lang);
  let host = '';
  try { host = new URL(e.item.href).hostname.replace(/^www\./, ''); } catch { host = ''; }
  if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'YouTube';
  return host;
}

// «06.2025»: the month is enough in a list of links; <time> keeps the full date.
export function feedMonth(date) {
  const m = /^(\d{4})-(\d{2})/.exec(String(date || ''));
  return m ? `${m[2]}.${m[1]}` : '';
}

// One homepage «Публикации» row (also /privacy «Статьи»): «date · source» in mono, then the title. Own
// notes stay on the site; external materials open in a new tab with «↗». On
// the English page an external material is in Russian unless it says otherwise
// (`lang: 'en'`), and the row says so — as its row on /en/notes does.
export function feedRow(e, lang) {
  const it = e.item;
  const date = it.date ? `<time datetime="${escapeAttr(it.date)}">${escapeHtml(feedMonth(it.date))}</time>` : '';
  const foreign = e.kind !== 'note' && lang === 'en' && (it.lang || 'ru') !== 'en' ? 'in Russian' : '';
  const meta = [date, escapeHtml(feedSource(e, lang)), foreign].filter(Boolean).join(' · ');
  const title = escapeHtml(pick(it.title, lang));
  const link = e.kind === 'note'
    ? `<a class="v4-feed-title" href="${noteUrl(it.slug, lang)}">${title}</a>`
    : `<a class="v4-feed-title" href="${escapeAttr(safeHref(it.href))}" target="_blank" rel="noopener noreferrer">${title}${outMark(lang)}</a>`;
  return `<li class="v4-feed-row"><span class="v4-feed-meta">${meta}</span>${link}</li>`;
}

// /collaborate (v4.7.0): the counters of the page — live, with the doc's
// `audience.channels` as the fallback — and one figure of a stats strip: the
// total of the follows (`total: true`) or a channel's count (`channel`), the
// noun declined by the live number, or a snapshot `value` from the doc.
function collabCounters(doc, lang) {
  const a = (doc.sections && doc.sections.audience) || {};
  return counters({ stats: [{ kind: 'subscribers', channels: a.channels || {} }], _live: doc._live }, lang);
}
// An interest card's picture on /collaborate (v4.9.0): the owner's own photo
// in the frame of the site's pictures. It says something (his car, his
// server), so it carries `alt`. No picture, no frame.
function collabMedia(img, lang) {
  const src = img && (typeof img === 'string' ? img : img.src);
  if (!src) return '';
  const w = (img && img.width) || 1600;
  const h = (img && img.height) || 900;
  const alt = img && img.alt ? escapeAttr(pick(img.alt, lang)) : '';
  return `
            <div class="v4-card-photo"><img src="${escapeAttr(safeHref(src))}" alt="${alt}" loading="lazy" decoding="async" width="${w}" height="${h}" /></div>`;
}

function collabFigure(f, c, lang) {
  const live = f.total ? c.total : f.channel ? c[f.channel] : null;
  const value = f.total || f.channel ? live || '' : escapeHtml(pick(f.value, lang));
  const unit = f.total || f.channel ? unitFor(pick(f.unit, lang), lang, live) : pick(f.unit, lang);
  const aside = pick(f.aside, lang);
  return `<div class="v4-stat">
            <div class="v4-stat-value">${value}</div>
            <div class="v4-stat-unit">${escapeHtml(unit)}</div>${aside ? `
            <div class="v4-stat-aside">${renderInline(aside)}</div>` : ''}
          </div>`;
}

export const renderers = {
  heroCtas: (doc, lang, edit) =>
    doc.hero.ctas.map((c, i) => btn(c, lang, edit, 'hero.ctas.' + i, true)).join('\n          '),

  stats: (doc, lang, edit) =>
    doc.stats.map((s, i) => statBlock(s, lang, doc, edit, 'stats.' + i)).join('\n      '),

  career: (doc, lang, edit) => {
    const sec = doc.sections.career;
    const rows = sec.items.map((it, i) => careerRow(it, lang, edit, 'sections.career.items.' + i)).join('\n          ');
    return rows + '\n          ' + moreLink(sec.more, lang, edit, 'sections.career.more');
  },

  ventures: (doc, lang, edit) =>
    doc.sections.ventures.items.map((it, i) => ventureRow(it, lang, edit, 'sections.ventures.items.' + i)).join('\n          '),

  // The products: one grid (v4.2.0). The /privacy link that introduced the
  // privacy tools inside the grid is gone — the menu has «Приватность»
  // (owner, 2026-11-26).
  products: (doc, lang, edit) => {
    const sec = doc.sections.products;
    const cards = sec.items.map((it, i) => productCard(it, lang, edit, 'sections.products.items.' + i));
    return `<div class="v4-products">\n          ${cards.join('\n          ')}\n        </div>`;
  },

  // «Публикации»: the three newest feed entries (own notes + external materials),
  // attached to the doc as `_feed` by _middleware.js / the admin preview /
  // render-static. Not editable here — the feed has its own sources.
  notesFeed: (doc, lang, edit) => {
    const sec = doc.sections.notes || {};
    const rows = (doc._feed || []).slice(0, 3).map((e) => feedRow(e, lang)).join('\n            ');
    const cta = sec.cta ? moreLink(sec.cta, lang, edit, 'sections.notes.cta') : '';
    return `${rows ? `<ul class="v4-feed">\n            ${rows}\n          </ul>\n          ` : ''}${cta}`;
  },

  // «Связаться»: one panel (v4.2.0 order, owner 2026-11-26). Left — who
  // writes and why, and under it the pages to read first («Форматы и цены
  // консалтинга», «Партнёрства и медиа»). Right, on the panel's right edge —
  // ONE button (Telegram), under it the second channel as a line of text
  // («Или на почту»), never a second button, and last the reply time. A cta
  // whose href is mailto: is the second channel: it never renders as a button.
  contact: (doc, lang, edit) => {
    const sec = doc.sections.contact;
    const hrefOf = (c) => String(pick(c.href, lang) || c.href || '');
    const isMail = (c) => /^mailto:/i.test(hrefOf(c));
    const buttons = sec.ctas.map((c, i) => (isMail(c) ? '' : btn(c, lang, edit, 'sections.contact.ctas.' + i, true)))
      .filter(Boolean).join('\n              ');
    const reply = sec.reply ? `\n            <p class="v4-contact-reply"${eText(edit, 'sections.contact.reply')}>${escapeHtml(pick(sec.reply, lang))}</p>` : '';
    const mails = sec.ctas.map((c, i) => (isMail(c)
      ? `<a href="${escapeAttr(safeHref(hrefOf(c)))}"${eText(edit, 'sections.contact.ctas.' + i + '.label')}>${escapeHtml(pick(c.label, lang))}</a>`
      : '')).filter(Boolean);
    const alt = mails.length ? `\n            <p class="v4-contact-alt">${lang === 'en' ? 'Or e-mail ' : 'Или на почту '}${mails.join(', ')}</p>` : '';
    const links = (sec.links || []).map((l, i) => moreLink(l, lang, edit, 'sections.contact.links.' + i)).join('\n              ');
    return `<div class="v4-contact">
          <div class="v4-contact-text">
            <p class="v4-contact-note"${eText(edit, 'sections.contact.note')}>${escapeHtml(pick(sec.note, lang))}</p>${
      links ? `\n            <div class="v4-contact-links">\n              ${links}\n            </div>` : ''}
          </div>
          <div class="v4-contact-act">
            <div class="v4-cta-row">
              ${buttons}
            </div>${alt}${reply}
          </div>
        </div>`;
  },

  // «Как устроен этот сайт» on /uses (v4.0.0, the former /about «Принципы»):
  // a few short parts, each a caption and markdown prose.
  usesPrinciples: (doc, lang) => {
    const s = doc.sections.principles;
    if (!s) return '';
    return (s.groups || [])
      .map((g) => `<h3 class="v4-h3">${escapeHtml(pick(g.title, lang))}</h3>\n            ${renderProse(pick(g.body, lang))}`)
      .join('\n            ');
  },

  usesGear: (doc, lang) =>
    ((doc.sections.hardware && doc.sections.hardware.groups) || []).map((g) => gearGroup(g, lang)).join('\n\n            '),

  usesProducts: (doc, lang) => {
    const sec = doc.sections.software || {};
    return `<div class="v4-prose">
              <p>${renderInline(pick(sec.intro, lang))}</p>
            </div>
            <div class="v4-products v4-products--after">
              ${(sec.cards || []).map((c) => softCard(c, lang)).join('\n              ')}
            </div>`;
  },

  // The lead opens with the years in tech: `{years}` (facts.js), the homepage's
  // figure: _middleware.js attaches the home doc to this one as `_home`.
  collabAbout: (doc, lang, edit) => {
    const s = doc.sections.about;
    const prose = pick(s.prose, lang);
    return `<div class="v4-body">
          <div class="v4-body-aside"></div>
          <div class="v4-prose">
            ${renderProse(edit ? prose : fillFacts(prose, factsOf(doc), lang))}
            ${liList(s.points, lang, 'v4-list v4-list--spaced')}
            <p class="v4-collab-clients">${renderInline(pick(s.clients, lang))}</p>
            ${s.proof ? `<p class="v4-collab-clients">${renderInline(pick(s.proof, lang))}</p>` : ''}
          </div>
        </div>`;
  },

  // The one phrase «с чем ко мне приходить» above the tiers, the reply time
  // under them, then who signs the contract (all optional: a doc saved before
  // v1.2.7 has none of them, before v2.2.2 no `legal`).
  collabConsulting: (doc, lang) => {
    const s = doc.sections.consulting;
    const lead = pick(s.prose, lang);
    const note = pick(s.note, lang);
    const legal = pick(s.legal, lang);
    return `${lead ? `<p class="v4-tagline v4-tagline--compact">${renderInline(lead)}</p>\n        ` : ''}<div class="v4-products">
          ${(s.tiers || []).map((t) => tierCard(t, lang)).join('\n          ')}
        </div>${note ? `\n        <p class="v4-terms">${renderInline(note)}</p>` : ''}${legal ? `\n        <p class="v4-terms">${renderInline(legal)}</p>` : ''}`;
  },

  // «Как работаю / Чего не делаю» — moved here from the homepage (v0.31.1).
  collabWork: (doc, lang) => {
    const s = doc.sections.work;
    if (!s) return '';
    return `<div class="v4-body">
          <div class="v4-body-aside"></div>
          <div>
            ${(s.blocks || []).map((b) => helpBlock(b, lang, false, '')).join('\n            ')}
          </div>
        </div>`;
  },

  // /collaborate (v4.9.0, the owner's brief v2 of 2026-11-27): the page of an
  // interesting person technology brands want to meet, not of one looking for
  // advertisers. Six parts: the hero (who, a portrait, the contact and /uses),
  // what he is into, what we can do together, selected work, the audience,
  // let's connect — the way to consulting a line at the end. The subscriber
  // counts come from the homepage's counters() (live; `audience.channels` the
  // fallback); every other figure is a dated snapshot in the doc.

  // «Что мне интересно»: four scenes of real use, each a card — its name and
  // one line; a card shows its photo once the doc has one (`image`), and is a
  // card of text until then — never an empty frame.
  collabInterests: (doc, lang) => {
    const s = doc.sections.interests;
    if (!s) return '';
    const cards = (s.items || []).map((it) => `<article class="v4-product">${collabMedia(it.image, lang)}
            <h3 class="v4-product-name">${escapeHtml(pick(it.title, lang))}</h3>
            <p class="v4-product-desc">${renderInline(pick(it.text, lang))}</p>
          </article>`).join('\n          ');
    return `<div class="v4-products">
          ${cards}
        </div>`;
  },

  // «Что можем сделать вместе» (#partnerships since v1.7.0): six short lines.
  collabPartnerships: (doc, lang) => {
    const s = doc.sections.partnerships;
    if (!s) return '';
    return `<div class="v4-prose">
          ${liList(s.items, lang, 'v4-list')}
        </div>`;
  },

  // «Избранные материалы»: one line of who the owner was before, then four
  // cards picked from the publications feed — a note by slug (`_articles`), an
  // external material by address (`_notes`) — with the feed's own title, date,
  // source and view count, never copied; then all the publications and the
  // projects. Cards of text: no pictures since v4.15.11 (owner — two covers
  // among four cards were noise).
  collabExamples: (doc, lang) => {
    const s = doc.sections.examples;
    if (!s) return '';
    const notes = new Map((doc._articles || []).map((a) => [a.slug, a]));
    const ext = new Map(((doc._notes && doc._notes.external) || []).map((x) => [x.href, x]));
    const en = lang === 'en';
    const titled = (t) => String((t && (en ? t.en : t.ru || t.en)) || '').trim();
    const cards = (s.items || []).map((r) => {
      const a = r.slug ? notes.get(r.slug) : null;
      const x = !a && r.href ? ext.get(r.href) : null;
      const it = a || x;
      if (!it || !titled(it.title)) return '';
      const href = a ? noteUrl(a.slug, lang) : safeHref(x.href);
      const out = a ? '' : ' target="_blank" rel="noopener noreferrer"';
      const kind = a ? noteKind(a, lang) : /youtu/.test(x.href) ? (en ? 'Video' : 'Видео') : (x.source || '');
      const date = it.date ? `<time datetime="${escapeAttr(it.date)}">${escapeHtml(fmtDate(it.date, lang))}</time>` : '';
      const meta = [escapeHtml(kind), date].filter(Boolean).join(' · ');
      const under = a ? '' : [x.source && x.source !== kind ? escapeHtml(x.source) : '', x.views ? viewsLabel(x.views, lang) : ''].filter(Boolean).join(' · ');
      return `<article class="v4-product v4-work">
            <p class="v4-work-meta">${meta}</p>
            <h3 class="v4-product-name"><a href="${escapeAttr(href)}"${out}>${escapeHtml(pick(it.title, lang))}${a ? '' : outMark(lang)}</a></h3>${
        under ? `\n            <p class="v4-work-meta">${under}</p>` : ''}
          </article>`;
    }).filter(Boolean);
    const lead = pick(s.prose, lang);
    const more = (s.more || []).map((m) => moreLink(m, lang, false, '')).join('\n        ');
    return `${lead ? `<p class="v4-tagline v4-tagline--compact">${renderInline(lead)}</p>\n        ` : ''}${
      cards.length ? `<div class="v4-products">\n          ${cards.join('\n          ')}\n        </div>\n        ` : ''}${more}`;
  },

  // «Аудитория и публикации»: the total of the follows (live) and two shares,
  // then one row a platform — its name the link to the profile, its follows
  // (live) where there are any, its own measure with the period — then the
  // demography folded into «Подробнее об аудитории» (closed by default; bars
  // on a 0–100% scale: 26% is a quarter of the width), then the sources.
  collabAudience: (doc, lang) => {
    const s = doc.sections.audience;
    if (!s) return '';
    const c = collabCounters(doc, lang);
    const nt = NEW_TAB[lang === 'en' ? 'en' : 'ru'];
    const figures = (s.figures || []).map((f) => collabFigure(f, c, lang)).join('\n          ');
    const rows = (s.platforms || []).map((p) => {
      const count = p.channel && c[p.channel] != null ? c[p.channel] : '';
      const note = pick(p.note, lang);
      return `<li class="v4-platform"><a class="v4-platform-name" href="${escapeAttr(safeHref(p.href))}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.name)}<span class="sr-only">${nt}</span></a><span class="v4-platform-count">${count}</span><span class="v4-platform-note">${note ? renderInline(note) : ''}</span></li>`;
    }).join('\n          ');
    const d = s.details || {};
    const groups = (d.groups || []).map((g) => {
      const bars = (g.rows || []).map((r) => {
        const share = Math.max(0, Math.min(100, Number(r.share) || 0));
        return `
              <li class="v4-meter-row"><span class="v4-meter-label">${escapeHtml(pick(r.label, lang))}</span><span class="v4-meter-value">${share}%</span><span class="v4-meter" aria-hidden="true"><span class="v4-meter-fill" style="width: ${share}%"></span></span></li>`;
      }).join('');
      const foot = pick(g.foot, lang);
      return `<div class="v4-aud-group">
              <h3 class="v4-h3">${escapeHtml(pick(g.title, lang))}</h3>
              <ul class="v4-meters">${bars}
              </ul>${foot ? `\n              <p class="v4-aud-foot">${renderInline(foot)}</p>` : ''}
            </div>`;
    }).join('\n            ');
    const notes = (d.notes || []).map((n) => `<p>${renderInline(pick(n, lang))}</p>`).join('\n            ');
    const details = groups || notes ? `
        <details class="v4-aud-details">
          <summary>${escapeHtml(pick(d.summary, lang))}</summary>
          <div class="v4-aud">
            ${groups}
          </div>${notes ? `\n          <div class="v4-aud-notes">\n            ${notes}\n          </div>` : ''}
        </details>` : '';
    const note = pick(s.note, lang);
    return `<div class="v4-stats v4-stats--three v4-stats--section">
          ${figures}
        </div>${c.note ? `<p class="v4-terms">${escapeHtml(c.note)}</p>` : ''}
        <ul class="v4-platforms">
          ${rows}
        </ul>${details}${note ? `\n        <p class="v4-terms">${renderInline(note)}</p>` : ''}`;
  },

  // «Давайте знакомиться»: the homepage's panel — a line on the left with where
  // the owner lives; two ways to write on the right, e-mail first (a company's
  // PR need not use Telegram), the address and the handle as text to copy; then
  // the editorial terms (#principles) and the way to consulting, a line
  // (#consulting). Neither of the old sections' anchors is lost.
  collabPitch: (doc, lang) => {
    const s = doc.sections.contact;
    if (!s || !s.email) return '';
    const subject = pick(s.subject, lang);
    const mail = `mailto:${s.email}${subject ? '?subject=' + encodeURIComponent(subject) : ''}`;
    const tg = s.telegram ? btn({ href: s.telegram.href, label: s.telegram.label }, lang, false, '', false, false) : '';
    const alt = pick(s.alt, lang);
    const place = pick(s.place, lang);
    const policy = pick(s.policy, lang);
    const k = s.consulting;
    return `<div class="v4-contact">
          <div class="v4-contact-text">
            <p class="v4-contact-note">${renderInline(pick(s.prose, lang))}</p>${
      place ? `\n            <p class="v4-contact-reply">${escapeHtml(place)}</p>` : ''}
          </div>
          <div class="v4-contact-act">
            <div class="v4-cta-row">
              <a class="v4-btn v4-btn-primary" href="${escapeAttr(mail)}">${escapeHtml(pick(s.label, lang))}</a>${tg ? `\n              ${tg}` : ''}
            </div>${alt ? `\n            <p class="v4-contact-alt">${renderInline(alt)}</p>` : ''}
          </div>
        </div>${policy ? `\n        <div class="v4-terms-block" id="principles">${renderProse(policy)}</div>` : ''}${
      k ? `\n        <p class="v4-terms" id="consulting">${escapeHtml(pick(k.text, lang))} <a href="${escapeAttr(safeHref(pick(k.href, lang)))}">${escapeHtml(pick(k.label, lang))}<span aria-hidden="true">&nbsp;→</span></a></p>` : ''}`;
  },

  // /privacy «Мои инструменты»: the homepage's product cards, named by repo in
  // `repos` (v4.13.0) — the home doc is attached as `_home` (_middleware.js,
  // the /admin preview, the static twins). No lead: the cards say it.
  privacyTools: (doc, lang) => {
    const s = doc.sections.tools || {};
    const home = doc._home && doc._home.sections && doc._home.sections.products;
    const all = (home && home.items) || [];
    const cards = (s.repos || [])
      .map((repo) => all.find((it) => it && it.repo === repo))
      .filter(Boolean)
      .map((it) => productCard(it, lang, false, ''));
    return `<div class="v4-products">
          ${cards.join('\n          ')}
        </div>`;
  },

  // /privacy «Проверенные приложения» (the kit): how the list is made (block
  // prose), the rows in groups by task, then the date its links were checked.
  privacyKit: (doc, lang) => {
    const s = doc.sections.kit || {};
    const groups = (s.groups || []).map((g) => `<h3 class="v4-h3">${renderInline(pick(g.heading, lang))}</h3>
        <div class="v4-kit">
          ${(g.items || []).map((it) => kitRow(it, lang)).join('\n          ')}
        </div>`).join('\n        ');
    // «Ссылки проверены {checked}» (v4.15.0): the day of the last green weekly
    // link check (_lib/kit.js), else the doc's own `checked`.
    const day = kitCheckedDay(doc);
    const when = day ? `<time datetime="${day}">${escapeHtml(fmtDate(day, lang))}</time>` : '';
    const note = renderInline(pick(s.note, lang) || '').replace('{checked}', when);
    return `<div class="v4-prose">${renderProse(pick(s.prose, lang))}</div>
        ${groups}${note ? `\n        <p class="v4-terms">${note}</p>` : ''}`;
  },

  // /privacy «Статьи»: the published notes of the doc's `topic` (newest first),
  // or — a doc saved before v2.2.0 — the notes it names by slug in `items`, in
  // that order; as rows of the publications feed («11.2025 · Заметка» + title →
  // /notes/<slug>), then «Все публикации →». `_articles` is attached by
  // _middleware.js / the admin preview; the English page lists a note only once
  // it has an English title — /en/notes/<slug> exists from then on.
  privacyArticles: (doc, lang) => {
    const s = doc.sections.articles || {};
    const all = doc._articles || [];
    const bySlug = new Map(all.map((a) => [a.slug, a]));
    const picked = s.topic
      ? all.filter((a) => Array.isArray(a.tags) && a.tags.includes(s.topic))
      : (s.items || []).map((slug) => bySlug.get(slug));
    const rows = picked
      .filter((a) => a && (lang !== 'en' || String((a.title && a.title.en) || '').trim()))
      .map((a) => feedRow({ kind: 'note', item: a }, lang))
      .join('\n            ');
    const lead = pick(s.prose, lang);
    const more = s.more ? moreLink(s.more, lang, false, '') : '';
    return `${lead ? `<p class="v4-tagline v4-tagline--compact">${renderInline(lead)}</p>\n        ` : ''}${
      rows ? `<ul class="v4-feed">\n            ${rows}\n          </ul>\n          ` : ''}${more}`;
  },

  // Shared by /consulting, /collaborate and /privacy: the same panel as the
  // homepage's — one line, one button.
  collabContact: (doc, lang) => {
    const s = doc.sections.contact;
    return `<div class="v4-contact">
          <p class="v4-contact-note">${renderInline(pick(s.note, lang))}</p>
          <div class="v4-contact-act">
            <div class="v4-cta-row">
              ${(s.ctas || []).map((c, i) => btn(c, lang, false, '', false, i === 0)).join('\n              ')}
            </div>
          </div>
        </div>`;
  },
};
