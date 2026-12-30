#!/usr/bin/env node
// Did the pages change between two commits? Prints `true` or `false`; the
// Visual workflow takes pictures only on `true` — an Argos build counts all 40
// pictures against the month's quota, whether or not one of them moved.
//
//   node scripts/pages-changed.mjs <base> <head>
//
// A release stamps its version into every page (scripts/version-stamp.py), so a
// path filter would see a change in each of them. Here a file counts only when
// something is left of its diff without the stamps. A doubt is a `true`: a
// commit git does not know, a file this list does not name, a binary file.

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// What no page shows. Everything else is taken for a part of a page.
const UNSEEN = [
  /\.md$/, /^(docs|tests|\.claude|\.well-known)\//, /^\.github\/(?!workflows\/visual\.yml$)/,
  /^functions\/(admin|api)\//, /^admin-app\./,
  /^scripts\/(?!shots\.mjs$)/, /^kit\/v1\/(?!(shots\.mjs|edge\.js)$)/,
  /^(LICENSE|NOTICE|llms\.txt|robots\.txt|\.gitignore|\.sonarcloud\.properties)$/,
];

// The release's marks: `?v=` hashes, the version in the footer, BUILD and VERSION.
const unstamped = (line) => line
  .replace(/\?v=[0-9a-zA-Z]+/g, '?v=')
  .replace(/(class="v4-build"[^>]*>)v[\d.]+/g, '$1v')
  .replace(/^(export const (?:BUILD|VERSION) = ')[^']*/, '$1');

export function changedPages(diff) {
  return diff.split(/^diff --git /m).slice(1).filter((part) => {
    const file = part.slice(0, part.indexOf('\n')).replace(/^.* b\//, '');
    if (UNSEEN.some((rule) => rule.test(file))) return false;
    const at = part.indexOf('\n@@');
    if (at < 0) return true; // binary, renamed, a mode: no lines to compare
    // Hunk by hunk: a block moved down the page is the same lines in two places.
    return part.slice(at + 1).split(/^@@ .*$/m).some((hunk) => {
      const side = (sign) => hunk.split('\n').filter((l) => l[0] === sign).map((l) => unstamped(l.slice(1))).join('\n');
      return side('-') !== side('+');
    });
  }).map((part) => part.slice(0, part.indexOf('\n')).replace(/^.* b\//, ''));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  let files = ['(git could not compare the commits)'];
  try {
    files = changedPages(execFileSync('/usr/bin/git', ['diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', base, head, '--'], {
      encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
    }));
  } catch (e) {
    console.error(e.message);
  }
  if (files.length) console.error(`pages changed: ${files.slice(0, 10).join(', ')}`);
  console.log(files.length > 0);
}
