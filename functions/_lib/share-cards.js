// The share cards' addresses carry the hash of their bytes (v4.15.3).
//
// A card keeps its file name — the KV docs and the seed name it, `share.image`
// = "/images/og-card-ru.png" — and /images/* goes out `immutable` for a year.
// So a new picture under the same name stayed old wherever it had been read:
// on 2026-12-01 @WebpageBot re-read /en/social-tracker's title but not its card
// in four tries, and Telegram showed the old picture. With the hash in the
// address a new card is a new URL: the next time Telegram or LinkedIn reads the
// page, it fetches the picture again. The doc stays plain; the address is
// stamped where a page is written — the overlay's `data-cms-abs` (CMS pages and
// notes), the notes index shell, the static pages (version-stamp.py), the
// /uz/privacy build (translate-uz.mjs).
//
// CARD_HASHES is written by scripts/version-stamp.py: the first 8 hex of the
// file's sha1, the scheme of every other ?v= of the site. Do not edit by hand.

export const CARD_HASHES = {
  'og-card-en.png': '678313a0',
  'og-card-privacy-en.png': 'b2dffd10',
  'og-card-privacy-ru.png': 'fb6bcd13',
  'og-card-ru.png': '7e7cf3e9',
  'og-card-social-tracker-en.png': '0cb19902',
  'og-card-social-tracker-ru.png': '632e4a7d',
  'og-card-tofsdevops-en.png': 'd8c97a4e',
  'og-card-tofsdevops-ru.png': 'a63421f4',
};

const CARD = /(\/images\/)(og-card-[a-z0-9-]+\.png)(?:\?v=[0-9a-f]+)?/g;

// Every share-card address in a text gets its card's current hash (an old one
// is replaced); a card this list does not know is left as it was, and nothing
// else in the text is touched.
export function stampCards(text) {
  if (text == null) return text;
  return String(text).replace(CARD, (m, dir, name) => (CARD_HASHES[name] ? `${dir}${name}?v=${CARD_HASHES[name]}` : m));
}

// One address: the same rule.
export const cardUrl = stampCards;
