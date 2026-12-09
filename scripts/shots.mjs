#!/usr/bin/env node
// Full-page screenshots of the site, one PNG per page × theme × width — what
// the Visual workflow uploads to Argos (argos-ci.com) for a pixel diff against
// main, and what an agent runs locally instead of taking screenshots by hand.
//
//   node scripts/shots.mjs                      → ./.shots (gitignored)
//   node scripts/shots.mjs --out <dir>          another folder
//   node scripts/shots.mjs --only privacy       only the shots whose name has the text
//   node scripts/shots.mjs --base <origin>      a server that already runs (production too)
//   node scripts/shots.mjs --list               the names, nothing rendered
//
// This file is the site's half: which pages, widths and themes. The server,
// the browser and the shot itself are the family kit's, kit/v1/shots.mjs — the
// file every service of the family copies (its header says what keeps a shot
// from changing while the page did not). A service writes this list as the
// `shots` key of its ds.json; the origin has no manifest, so it hands the
// same object over in code.
//
// What is the site's own in «a shot must not change unless the page did»:
// the kit asks the server as `shots.test`, a name mayRefresh() in
// functions/_lib/products.js does not know — so the edge never fetches the
// live product cards or the kit's check date, and the page is the seed's.
// What stays outside: a note's own page (notes live only in KV), /admin.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expand, main } from '../kit/v1/shots.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Every Russian page in the light theme at three widths: a phone, the ~700px
// the owner reads at, a desktop. The other themes and languages share the
// stylesheets, so they are sampled: the colour sets on a few pages, the
// English and Uzbek text on one page each. An Argos build counts every
// picture against a monthly quota — add a row here knowingly.
const DARK = { themes: ['dark'], widths: [1280] };
export const SHOTS = {
  serve: '.',
  // The browser's language: /404 chooses its copy by navigator.language.
  lang: 'ru-RU',
  widths: [375, 700, 1280],
  pages: [
    { name: 'home', path: '/' },
    { name: 'consulting', path: '/consulting' },
    { name: 'collaborate', path: '/collaborate' },
    { name: 'uses', path: '/uses' },
    { name: 'privacy', path: '/privacy' },
    { name: 'thanks', path: '/thanks' },
    { name: 'social-tracker', path: '/social-tracker' },
    { name: 'tofsdevops', path: '/tofsdevops' },
    { name: 'notes', path: '/notes' },
    { name: '404', path: '/404' },
    { name: 'home', path: '/', themes: ['dark'], widths: [1280, 375] },
    { name: 'consulting', path: '/consulting', ...DARK },
    { name: 'privacy', path: '/privacy', ...DARK },
    { name: 'notes', path: '/notes', ...DARK },
    { name: 'home', path: '/', themes: ['high-contrast'], widths: [1280] },
    { name: 'en-home', path: '/en/', lang: 'en-US', widths: [1280, 375] },
    { name: 'uz-privacy', path: '/uz/privacy', widths: [1280, 375] },
  ],
};

export const matrix = () => expand(SHOTS);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), { root: ROOT, config: SHOTS }).then(
    (code) => process.exit(code),
    (e) => { console.error(`✗ ${e.message}`); process.exit(1); },
  );
}
