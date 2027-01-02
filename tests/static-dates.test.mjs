// The three static pages carry their date twice: `dateModified` in the page's JSON-LD and the
// `lastmod` typed in renderSitemap. v4.27.3 moved one and left the other (found 2027-01-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const sitemap = read('functions/_lib/render-notes.js');

for (const page of ['thanks', 'social-tracker', 'tofsdevops']) {
  for (const prefix of ['', 'en/']) {
    test(`/${prefix}${page}: dateModified is the sitemap's lastmod`, () => {
      const row = sitemap.split('\n').find((l) => l.includes(`{ loc: '/${prefix}${page}',`));
      const lastmod = row && row.match(/lastmod: '(\d{4}-\d{2}-\d{2})'/);
      assert.ok(lastmod, 'the page has a typed lastmod in renderSitemap');
      const dates = [...read(`${prefix}${page}.html`).matchAll(/"dateModified": "([^"]+)"/g)].map((m) => m[1]);
      assert.deepEqual(dates, [lastmod[1]]);
    });
  }
}
