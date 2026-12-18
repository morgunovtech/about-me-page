// /llms-full.txt (v4.18.0): llms.txt + the full text of the published notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { htmlToMarkdown, noteSection, renderLlmsFull } from '../functions/_lib/llms-full.js';
import { NOTES_PATHS, PAGE_PATHS } from '../functions/_lib/cache.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const notesDoc = JSON.parse(read('content.seed.json')).notes;

test('the editor HTML becomes plain markdown: headings, marks, links, lists, quotes, pictures', () => {
  const html = [
    '<p>Hello <strong>bold</strong> and <em>it</em>, <s>gone</s>, <u>u</u>, <code>x &lt; y</code>.</p>',
    '<h2>Part</h2><h3>Sub</h3>',
    '<p><a href="https://example.com/a" target="_blank" rel="noopener noreferrer">a link</a> and <a href="/notes/x">a note</a></p>',
    '<ol><li>one<ul><li>inner</li><li>two lines</li></ul></li><li>second</li></ol>',
    '<blockquote><p>quoted</p></blockquote>',
    '<figure><img src="/assets/articles/a.jpg" alt="alt text" loading="lazy" /><figcaption>The caption</figcaption></figure>',
    '<p>line<br />break&nbsp;&mdash; end</p><hr />',
  ].join('\n');
  const md = htmlToMarkdown(html);
  assert.doesNotMatch(md, /<[a-z/]/i, 'no tag survives');
  assert.match(md, /^Hello \*\*bold\*\* and \*it\*, ~~gone~~, u, `x < y`\.$/m);
  assert.match(md, /^#### Part$/m);
  assert.match(md, /^##### Sub$/m);
  assert.match(md, /\[a link\]\(https:\/\/example\.com\/a\) and \[a note\]\(https:\/\/s\.morgunov\.tech\/notes\/x\)/);
  assert.match(md, /^1\. one\n {3}- inner\n {3}- two lines\n2\. second$/m);
  assert.match(md, /^> quoted$/m);
  assert.match(md, /^\[Image: The caption\]$/m);
  assert.match(md, /^line\nbreak — end$/m);
  assert.match(md, /^---$/m);
});

const doc = (slug, en = true, extra = {}) => ({
  slug,
  status: 'published',
  date: '2026-11-08',
  dateModified: '2026-12-06',
  title: { ru: 'Заголовок ' + slug, en: en ? 'Title ' + slug : '' },
  body: { ru: '<p>Текст</p>', en: en ? '<p>Text</p>' : '' },
  tags: ['management'],
  ...extra,
});

test('relative links resolve against the note; three list levels; preformatted code keeps its spaces', () => {
  const base = 'https://s.morgunov.tech/en/notes/x';
  const md = htmlToMarkdown(
    [
      '<p><a href="other">rel</a> <a href="mailto:ask@morgunov.tech">mail</a> <a href="#part">anchor</a></p>',
      '<ol><li>one<ul><li>mid<ol><li>deep</li></ol></li></ul></li></ol>',
      '<pre><code>if ready:\n    work() &amp;&amp; x &lt; 1</code></pre>',
      '<pre>if imported:<br>    run()</pre>',
    ].join('\n'),
    base,
  );
  assert.match(md, /\[rel\]\(https:\/\/s\.morgunov\.tech\/en\/notes\/other\)/);
  assert.match(md, /\[mail\]\(mailto:ask@morgunov\.tech\)/);
  assert.match(md, /\[anchor\]\(https:\/\/s\.morgunov\.tech\/en\/notes\/x#part\)/);
  assert.match(md, /^1\. one\n {3}- mid\n {5}1\. deep$/m);
  assert.match(md, /^```\nif ready:\n {4}work\(\) && x < 1\n```$/m);
  assert.match(md, /^```\nif imported:\n {4}run\(\)\n```$/m, 'a Telegram import writes <br> inside <pre>');
});

test('the route answers 503, not a cached file with a hole, when a listed note is missing', () => {
  const src = read('functions/llms-full.txt.js');
  assert.match(src, /docs\.some\(\(d\) => !d\)/);
  assert.match(src, /status: 503/);
});

test('a note goes in English with both addresses, else in Russian, marked so', () => {
  const en = noteSection(doc('a'), notesDoc);
  assert.match(en, /^### Title a$/m);
  assert.match(en, /^- URL: https:\/\/s\.morgunov\.tech\/en\/notes\/a \(Russian original: https:\/\/s\.morgunov\.tech\/notes\/a\)$/m);
  assert.match(en, /^- Published: 2026-11-08 · updated 2026-12-06$/m);
  assert.match(en, /^- Topics: Team management$/m);
  assert.match(en, /\n\nText\n$/);
  const ru = noteSection(doc('b', false), notesDoc);
  assert.match(ru, /^### Заголовок b \(in Russian\)$/m);
  assert.match(ru, /^- URL: https:\/\/s\.morgunov\.tech\/notes\/b$/m);
  assert.match(ru, /\n\nТекст\n$/);
});

test('the file is llms.txt, then the published notes only, in the order given', () => {
  const out = renderLlmsFull('# Semyon\n\n> lead\n', [doc('new'), null, doc('draft', true, { status: 'draft' }), doc('old')], notesDoc);
  assert.ok(out.startsWith('# Semyon\n\n> lead\n\n## Own notes — full text\n'));
  assert.match(out, /The 2 published notes/);
  assert.ok(out.indexOf('### Title new') < out.indexOf('### Title old'));
  assert.doesNotMatch(out, /draft/);
});

test('llms.txt links the full file; a notes or home save purges it', () => {
  assert.match(read('llms.txt'), /^- Full text of every own note in one file: https:\/\/s\.morgunov\.tech\/llms-full\.txt$/m);
  assert.ok(NOTES_PATHS.includes('/llms-full.txt'));
  assert.ok(PAGE_PATHS.home.includes('/llms-full.txt'));
  assert.match(read('functions/llms-full.txt.js'), /renderLlmsFull\(text, docs, notesDoc\)/);
});
