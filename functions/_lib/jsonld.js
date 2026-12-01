// Regenerates the JSON-LD @graph from content + seo data, so the structured
// data is a projection of the same source of truth as the visible page and the
// share/meta tags. Mirrors the schema the site already publishes.

import { pick } from './i18n.js';
import { factsOf, fillFacts } from './facts.js';
import { ORIGIN } from './site.js';

const HERO_IMAGE = ORIGIN + '/images/Hero_Photo.webp';
// A product's address may be a page of this site (SocialTracker → /social-tracker, v4.4.0):
// the card links the path, structured data names the absolute URL.
const absUrl = (href) => (typeof href === 'string' && /^\/(?!\/)/.test(href) ? ORIGIN + href : href);
// First commit of the site (v0.1) — ProfilePage.dateCreated. Google's profile
// page markup takes a full ISO 8601 date-time with an offset: a bare date is
// reported in Search Console as an invalid date/time value.
const SITE_LAUNCHED = '2025-10-07T11:18:39+05:00';

// The doc's last change as a full date-time: `updatedAt` when the doc has one
// (save.js and kv-push.mjs write it), else midnight UTC of `dateModified`.
function modifiedAt(doc) {
  if (doc.updatedAt) return doc.updatedAt;
  return /^\d{4}-\d{2}-\d{2}$/.test(doc.dateModified || '') ? doc.dateModified + 'T00:00:00Z' : doc.dateModified;
}

// Serialize a JSON-LD graph and escape characters that could break out of the
// <script> element it's injected into (JSON.stringify escapes none of these).
export function serializeLd(graph) {
  return JSON.stringify(graph, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

// Alumni history is append-only and rarely changes — kept here as a constant.
const ALUMNI = [
  { '@type': 'Organization', name: 'Korzinka', url: 'https://korzinka.uz' },
  { '@type': 'Organization', name: 'Yandex Services', url: 'https://uslugi.yandex.ru/' },
  { '@type': 'Organization', name: 'Skyeng', url: 'https://skyeng.ru' },
  { '@type': 'Organization', name: 'Skysmart', url: 'https://skysmart.ru' },
];

export function renderJsonLd(doc, lang) {
  const url = lang === 'en' ? ORIGIN + '/en/' : ORIGIN + '/';
  const seo = doc.seo;

  const person = {
    '@type': 'Person',
    '@id': ORIGIN + '/#person',
    name: pick(doc.hero.name, lang),
    alternateName: pick(seo.alternateName, lang),
    jobTitle: seo.jobTitle,
    // «{years} in tech» — the figure the stats strip shows (facts.js).
    description: fillFacts(pick(seo.personDescription, lang), factsOf(doc), lang),
    // One entity, one canonical url — the RU homepage — on both languages
    // (the WebPage node carries the language-specific url).
    url: ORIGIN + '/',
    image: HERO_IMAGE,
    knowsLanguage: ['ru', 'en'],
    knowsAbout: seo.knowsAbout,
    sameAs: seo.sameAs,
    // The second contact after Telegram (owner's decision 2026-11-24); a doc
    // without one simply has no email (JSON.stringify drops undefined).
    email: seo.email || undefined,
    worksFor: { '@type': 'Organization', name: seo.worksFor.name, url: seo.worksFor.url },
    hasOccupation: [
      {
        '@type': 'Occupation',
        name: seo.jobTitle,
        occupationLocation: { '@type': 'City', name: 'Tashkent' },
        startDate: seo.occupationStartDate,
      },
    ],
    alumniOf: ALUMNI,
    address: {
      '@type': 'PostalAddress',
      addressLocality: pick(seo.addressLocality, lang),
      addressCountry: 'UZ',
    },
  };

  const products = {
    '@type': 'ItemList',
    '@id': url + '#products',
    name: lang === 'en' ? 'Products by Semyon Morgunov' : 'Продукты Семёна Моргунова',
    itemListElement: doc.sections.products.items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      // Per-item overrides live in `schema` (the two privacy web apps are the
      // default; e.g. the Telegram bot is a DeveloperApplication under MIT).
      // Every product is free unless `schema.free === false`.
      item: Object.assign(
        {
          '@type': (it.schema && it.schema.type) || 'WebApplication',
          name: it.name,
          url: absUrl(pick(it.cta.href, lang)),
          applicationCategory: (it.schema && it.schema.category) || 'PrivacyApplication',
          operatingSystem: (it.schema && it.schema.os) || 'Web',
          description: pick(it.desc, lang),
          isAccessibleForFree: !(it.schema && it.schema.free === false),
        },
        it.version ? { softwareVersion: String(it.version).replace(/^v/i, '') } : {},
        it.schema && it.schema.license ? { license: it.schema.license } : {}
      ),
    })),
  };

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': ORIGIN + '/#website',
        url: ORIGIN + '/',
        name: 'morgunov.tech',
        inLanguage: ['ru', 'en'],
        publisher: { '@id': ORIGIN + '/#person' },
      },
      {
        // ProfilePage: the page IS this person (Google's profile-page shape).
        '@type': ['WebPage', 'ProfilePage'],
        '@id': url + '#webpage',
        url,
        name: pick(doc.meta.title, lang),
        inLanguage: lang,
        isPartOf: { '@id': ORIGIN + '/#website' },
        primaryImageOfPage: HERO_IMAGE,
        about: { '@id': ORIGIN + '/#person' },
        mainEntity: { '@id': ORIGIN + '/#person' },
        dateCreated: SITE_LAUNCHED,
        dateModified: modifiedAt(doc),
      },
      person,
      products,
    ],
  };

  return serializeLd(graph);
}

// JSON-LD for a single article: schema.org/Article, authored by the same
// Person @id the rest of the site publishes, so an LLM/crawler links the piece
// to the author identity. `doc._url` is the canonical article URL (set by the
// route, language-specific).
export function renderArticleJsonLd(doc, lang) {
  const url = doc._url;
  const l = lang === 'en' ? 'en' : 'ru';
  const image = pick(doc.cover && doc.cover.src, lang) || HERO_IMAGE;
  const headline = pick(doc.title, lang);
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        '@id': url + '#article',
        headline,
        description: pick(doc.excerpt, lang),
        inLanguage: lang,
        url,
        mainEntityOfPage: url,
        datePublished: doc.date,
        dateModified: doc.dateModified || doc.date,
        ...(doc._keywords && doc._keywords.length ? { keywords: doc._keywords.join(', ') } : {}),
        image: /^https?:/i.test(image) ? image : ORIGIN + image,
        author: { '@id': ORIGIN + '/#person' },
        publisher: { '@id': ORIGIN + '/#person' },
        isPartOf: { '@id': ORIGIN + '/#website' },
      },
      // Home → Publications → the note: the trail a search result shows instead of the bare URL.
      breadcrumbList(url, l, [{ name: PUBLICATIONS[l], item: notesUrl(l) }, { name: headline, item: url }]),
      {
        '@type': 'Person',
        '@id': ORIGIN + '/#person',
        name: lang === 'en' ? 'Semyon Morgunov' : '\u0421\u0435\u043c\u0451\u043d \u041c\u043e\u0440\u0433\u0443\u043d\u043e\u0432',
        // One entity, one url — the RU homepage — as the homepage's own graph names it: a node
        // with the same @id and another url on the English notes made two values of one property.
        url: ORIGIN + '/',
      },
    ],
  };
  return serializeLd(graph);
}

// --- Sub-pages: WebPage + BreadcrumbList (+ Service/OfferCatalog on /consulting)
// regenerated from the page doc, so name/dateModified/prices follow
// KV edits and agree with the sitemap. Home keeps its own richer graph.
// The Service describes consulting only: angel investing and advisory stay off
// the structured data until there is an example to show (owner's decision
// 2026-11-24). Its description is the consulting section's lead phrase; the
// text here is the fallback for a doc without one.
const SERVICE = {
  ru: {
    name: 'Консалтинг по e-com и продукту',
    description: 'Помогаю e-com и ритейлу в Центральной Азии довести продукт до положительной юнит-экономики: e-grocery и доставка, рост и монетизация, продуктовая стратегия и команда; финтех — вне Узбекистана.',
    catalog: 'Консалтинговые услуги',
  },
  en: {
    name: 'E-com and product consulting',
    description: 'I help e-commerce and retail in Central Asia get products to positive unit economics: e-grocery and delivery, growth and monetization, product strategy and teams; FinTech outside Uzbekistan.',
    catalog: 'Consulting services',
  },
};
const HOME_NAME = { ru: 'Главная', en: 'Home' };
const PUBLICATIONS = { ru: 'Публикации', en: 'Publications' };
const homeUrl = (l) => ORIGIN + (l === 'en' ? '/en/' : '/');
const notesUrl = (l) => ORIGIN + (l === 'en' ? '/en' : '') + '/notes';

// BreadcrumbList for a page at `url`: Home, then `trail` ({name, item}) down to the page itself.
// Every sub-page, the notes and the topic pages included, carries one — the trail a search result
// shows in place of the bare address.
export function breadcrumbList(url, lang, trail) {
  const l = lang === 'en' ? 'en' : 'ru';
  return {
    '@type': 'BreadcrumbList',
    '@id': url + '#breadcrumb',
    itemListElement: [{ name: HOME_NAME[l], item: homeUrl(l) }, ...trail].map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: it.item,
    })),
  };
}

// Text leaves are inline markdown (legacy KV docs may still carry HTML) —
// JSON-LD wants plain text.
const plain = (md) =>
  String(md == null ? '' : md)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/\u00a0/g, ' ')
    .trim();

// /notes and a topic page (/notes/topics/<key>): the CollectionPage, its breadcrumb
// (Home → Publications → the topic) and the feed as an ItemList, its main entity.
// `items` are the feed's rows as {url, name}; `topic` is the topic's name or null.
export function renderNotesIndexJsonLd({ url, lang, name, topic, items }) {
  const l = lang === 'en' ? 'en' : 'ru';
  return serializeLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': url + '#webpage',
        url,
        name,
        inLanguage: l,
        isPartOf: { '@id': ORIGIN + '/#website' },
        about: topic ? { '@type': 'Thing', name: topic } : { '@id': ORIGIN + '/#person' },
        breadcrumb: { '@id': url + '#breadcrumb' },
        mainEntity: { '@id': url + '#feed' },
      },
      breadcrumbList(url, l, [{ name: PUBLICATIONS[l], item: notesUrl(l) }, ...(topic ? [{ name: topic, item: url }] : [])]),
      {
        '@type': 'ItemList',
        '@id': url + '#feed',
        itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, url: it.url, name: it.name })),
      },
    ],
  });
}

export function renderPageJsonLd(doc, lang, page) {
  if (page === 'home') return renderJsonLd(doc, lang);
  const l = lang === 'en' ? 'en' : 'ru';
  const url = ORIGIN + (l === 'en' ? '/en' : '') + '/' + page;
  const title = plain(pick(doc.meta && doc.meta.title, l)).replace(/\s*\|\s*morgunov\.tech\s*$/i, '');
  const webpage = {
    '@type': 'WebPage',
    '@id': url + '#webpage',
    url,
    name: title,
    inLanguage: l,
    isPartOf: { '@id': ORIGIN + '/#website' },
    about: { '@id': ORIGIN + '/#person' },
    dateModified: doc.dateModified,
  };
  const graph = [webpage];
  if (page === 'consulting') {
    const consulting = (doc.sections && doc.sections.consulting) || {};
    const tiers = consulting.tiers || [];
    const priceOf = (t) => {
      const m = plain(pick(t.price, l)).replace(/[\s\u00a0]/g, '').match(/(\d[\d,]*(?:\.\d+)?)/);
      return m ? m[1].replace(/,/g, '') : undefined;
    };
    graph.push({
      '@type': 'Service',
      '@id': url + '#service',
      name: SERVICE[l].name,
      description: plain(pick(consulting.prose, l)) || SERVICE[l].description,
      url,
      provider: { '@id': ORIGIN + '/#person' },
      areaServed: ['Uzbekistan', 'Kyrgyzstan', 'Russia'],
      serviceType: ['Product consulting', 'Strategic consulting'],
      hasOfferCatalog: {
        '@type': 'OfferCatalog',
        name: SERVICE[l].catalog,
        // A tier priced «по договорённости» (strategic consulting, v4.6.0)
        // is an Offer without a price — and then without a currency.
        itemListElement: tiers.map((t) => {
          const price = priceOf(t);
          return {
            '@type': 'Offer',
            name: plain(pick(t.name, l)),
            description: plain(pick(t.features && t.features[0], l)),
            ...(price ? { price, priceCurrency: 'USD' } : {}),
          };
        }),
      },
    });
  }
  // /consulting too (it had none until v4.9.1): Home → the page.
  webpage.breadcrumb = { '@id': url + '#breadcrumb' };
  graph.push(breadcrumbList(url, l, [{ name: plain(pick(doc.hero && doc.hero.name, l)) || title, item: url }]));
  // /privacy: the kit as an ItemList of the recommended apps — each by its
  // official site, the same link the card's button carries.
  if (page === 'privacy') {
    const kit = (doc.sections && doc.sections.kit) || {};
    const items = (kit.groups || []).flatMap((g) => g.items || []);
    if (items.length) {
      webpage.mainEntity = { '@id': url + '#kit' };
      graph.push({
        '@type': 'ItemList',
        '@id': url + '#kit',
        name: plain(pick(kit.title, l)),
        itemListElement: items.map((it, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: {
            '@type': 'SoftwareApplication',
            name: plain(it.name),
            url: it.cta ? String(pick(it.cta.href, l) || it.cta.href) : undefined,
            applicationCategory: plain(pick(it.tag, l)),
          },
        })),
      });
    }
  }
  return serializeLd({ '@context': 'https://schema.org', '@graph': graph });
}
