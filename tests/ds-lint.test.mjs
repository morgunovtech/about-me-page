// kit/v1/ds-lint.mjs — the rules of the design system a stylesheet can be checked for. The
// services take the file from here, so its tests live here. That the layer itself and this
// site's stylesheet keep the rules is the first test of «8. one voice» in composition.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMOJI, SIZES, WEIGHTS, findings, lintCss, lintText, parseCss, splitTop } from '../kit/v1/ds-lint.mjs';

test('parseCss: a flat list of rules, a query kept as `media`, @keyframes and @font-face skipped', () => {
  const css = `/* a { color: red } */
.a, .b:is(:hover, :focus) { color: var(--v4-fg); font-size: 16px }
@font-face { font-family: X; src: url(x.woff2) }
@keyframes pulse { from { opacity: 1 } to { opacity: 0 } }
@media (max-width: 640px) { .a { font-size: 14px } @supports (text-wrap: balance) { .c { text-wrap: balance } } }
@supports (display: grid) { .d { display: grid } }`;
  assert.deepEqual(parseCss(css), [
    { media: '', selectors: ['.a', '.b:is(:hover, :focus)'], decls: { color: 'var(--v4-fg)', 'font-size': '16px' } },
    { media: '@media (max-width: 640px)', selectors: ['.a'], decls: { 'font-size': '14px' } },
    { media: '@media (max-width: 640px) @supports (text-wrap: balance)', selectors: ['.c'], decls: { 'text-wrap': 'balance' } },
    { media: '@supports (display: grid)', selectors: ['.d'], decls: { display: 'grid' } },
  ]);
});

test('a stylesheet that keeps the rules has no findings', () => {
  const css = `.x-title { font-size: 18px; font-weight: 600 }
.x-label { font-size: var(--v4-label-size); letter-spacing: var(--v4-label-tracking); text-transform: uppercase; font-weight: var(--v4-label-weight) }
.x-date { font-family: var(--v4-mono); font-size: 13px }
.x-card { border: 1px solid var(--v4-line); border-radius: 0; box-shadow: none; font: inherit }
@media (max-width: 640px) { .x-title { font-size: 16px } }`;
  assert.deepEqual(lintCss(css, 'x.css'), []);
  assert.ok(SIZES.includes('16px') && !SIZES.includes('12px') && !SIZES.includes('15px'));
  assert.deepEqual(WEIGHTS.filter((w) => /^\d+$/.test(w)), ['400', '500', '600']);
});

test('each rule names the file, the selector, the query and what is wrong', () => {
  const one = (css, pattern, options) => {
    const out = lintCss(css, 'x.css', options);
    assert.equal(out.length, 1, out.join('\n'));
    assert.match(out[0], pattern);
  };
  one('.a { box-shadow: 0 1px 2px #000 }', /^x\.css: \.a \{ box-shadow: 0 1px 2px #000 \} — a surface is flat$/);
  one('.a { background: linear-gradient(#fff, #000) }', /no gradients/);
  one('.a { background-image: repeating-linear-gradient(45deg, red, blue) }', /no gradients/);
  one('.a { border-radius: 4px }', /^x\.css: \.a \{ border-radius: 4px \} — the only round shapes/);
  one('.a { border-top-left-radius: 50% }', /border-top-left-radius: 50%/);
  one('.a { font-weight: 700 }', /font-weight: 700/);
  one('.a { font-weight: bold }', /font-weight: bold/);
  one('.a { font-style: italic }', /no italics/);
  one('.a { font: 600 15px/1.2 sans-serif }', /a shorthand would carry a size past the scale/);
  one('@media (max-width: 640px) { .a { font-size: 15px } }', /^x\.css: \.a \(@media \(max-width: 640px\)\) \{ font-size: 15px \} is not a step of the scale$/);
  one('.a { font-size: 12px }', /is not a step of the scale/);
  one('.a { font-family: var(--v4-mono); text-transform: uppercase }', /caps are never mono/);
  one('.a { font-family: var(--v4-mono) } .a { text-transform: uppercase }', /\.a is mono in one rule and caps in another/);
});

// morgunovtech/about-me-page#159: three things a review of a service's copy found.
test('a statement at-rule before a rule does not hide the rule', () => {
  const css = `@charset "utf-8";
@import url("a;b.css") layer(base);
@layer reset, page;
.x { font-weight: 700 }
@media (max-width: 640px) { @layer page; .y { font-size: 15px } }`;
  assert.deepEqual(parseCss(css), [
    { media: '', selectors: ['.x'], decls: { 'font-weight': '700' } },
    { media: '@media (max-width: 640px)', selectors: ['.y'], decls: { 'font-size': '15px' } },
  ]);
  assert.deepEqual(lintCss('@layer reset, page; .x { font-weight: 700 }', 'x.css'), ['x.css: .x { font-weight: 700 } — 600 a title, 500 something to press, 400 text']);
  // A @layer with a block is still a grouping rule, and a statement after a rule is dropped too.
  assert.deepEqual(parseCss('@layer page { .a { color: red } } @layer late; .b { color: blue }').map((r) => [r.media, r.selectors[0]]), [['@layer page', '.a'], ['', '.b']]);
});

test('a value is compared without its !important and reported with it', () => {
  const allowed = `.a { font-weight: 600 !important; font-size: 16px !important; font: inherit !important }
.b { box-shadow: none !important; border-radius: 0 !important; border-top-left-radius: 0px!important }
.c { font-size: 9px !important }
.d { font-size: var(--v4-label-size); text-transform: uppercase !important }`;
  assert.deepEqual(lintCss(allowed, 'x.css', { only: { '9px': '.c' } }), []);
  assert.deepEqual(lintCss('.a { font-weight: 700 !important }', 'x.css'), ['x.css: .a { font-weight: 700 !important } — 600 a title, 500 something to press, 400 text']);
  assert.deepEqual(lintCss('.a { font-size: 15px !important }', 'x.css'), ['x.css: .a { font-size: 15px !important } is not a step of the scale']);
  assert.match(lintCss('.a { border-radius: 4px !important }', 'x.css')[0], /border-radius: 4px !important \} — the only round shapes/);
  assert.match(lintCss('.a { box-shadow: 0 0 1px #000 !important }', 'x.css')[0], /a surface is flat/);
  assert.match(lintCss('.a { font-family: var(--v4-mono); text-transform: uppercase !important }', 'x.css')[0], /caps are never mono/);
});

test('caps in a rule that sets a sans family itself are not «mono in one rule and caps in another»', () => {
  const mono = '.a { font-family: var(--v4-mono); font-size: 13px }';
  assert.deepEqual(lintCss(`${mono} .a { font-family: var(--v4-sans); text-transform: uppercase }`, 'x.css'), []);
  // `inherit` names no family: the parent's is unknown to a stylesheet read alone, and the mono
  // the selector was given elsewhere still stands (about-me-page#163).
  assert.deepEqual(lintCss(`${mono} @media (max-width: 640px) { .a { font-family: inherit; text-transform: uppercase } }`, 'x.css'), ['x.css: .a is mono in one rule and caps in another']);
  for (const word of ['inherit', 'unset', 'revert', 'INHERIT !important']) {
    assert.deepEqual(lintCss(`.p { font-family: monospace } .a { font-family: monospace } .a { font-family: ${word}; text-transform: uppercase }`, 'x.css'), ['x.css: .a is mono in one rule and caps in another'], word);
  }
  assert.deepEqual(lintCss('.a { font-family: inherit; text-transform: uppercase }', 'x.css'), [], 'no mono anywhere');
  // A mono that a later sans of the same selector overrides is not what the caps are drawn in,
  // wherever the caps rule stands and whatever its priority (about-me-page#163).
  assert.deepEqual(lintCss('.a { font-family: monospace } .a { font-family: sans-serif } .a { text-transform: uppercase !important }', 'x.css'), []);
  assert.deepEqual(lintCss('.a { text-transform: uppercase } .a { font-family: monospace } .a { font-family: var(--v4-sans) }', 'x.css'), []);
  assert.deepEqual(lintCss('.a { font-family: monospace !important } .a { font-family: sans-serif } .a { text-transform: uppercase }', 'x.css'), ['x.css: .a is mono in one rule and caps in another']);
  // A family given under a condition holds only there: a sans inside @media leaves the mono
  // caps outside it, a mono inside @media makes mono caps there.
  const narrow = (rule) => `@media (max-width: 640px) { ${rule} }`;
  assert.deepEqual(lintCss(`.a { font-family: monospace } .a { text-transform: uppercase } ${narrow('.a { font-family: sans-serif }')}`, 'x.css'), ['x.css: .a is mono in one rule and caps in another']);
  assert.deepEqual(lintCss(`.a { font-family: sans-serif } .a { text-transform: uppercase } ${narrow('.a { font-family: monospace }')}`, 'x.css'), ['x.css: .a is mono in one rule and caps in another']);
  // Caps that exist only under the condition are drawn in the family that wins under it.
  assert.deepEqual(lintCss(`.a { font-family: monospace } ${narrow('.a { font-family: sans-serif; text-transform: uppercase }')}`, 'x.css'), []);
  assert.deepEqual(lintCss(`.a { font-family: monospace } ${narrow('.a { font-family: sans-serif }')} ${narrow('.a { text-transform: uppercase }')}`, 'x.css'), []);
  assert.deepEqual(lintCss(`.a { font-family: monospace } ${narrow(`.a { font-family: sans-serif } @supports (gap: 1px) { .a { text-transform: uppercase } }`)}`, 'x.css'), [], 'a condition inside the condition');
  // Where the inner condition holds the outer one does too: its !important sans still wins.
  assert.deepEqual(lintCss(`.a { font-family: sans-serif; text-transform: uppercase } ${narrow('.a { font-family: sans-serif !important } @supports (display: grid) { .a { font-family: monospace } }')}`, 'x.css'), [], 'the enclosing condition holds with the nested one');
  assert.deepEqual(lintCss(`.a { font-family: sans-serif; text-transform: uppercase } ${narrow('.a { font-family: sans-serif } @supports (display: grid) { .a { font-family: monospace } }')}`, 'x.css'), ['x.css: .a is mono in one rule and caps in another'], 'a nested mono that wins there');
  // A query that only starts with the text of another is its own condition, not one inside it.
  for (const query of ['screen , print', 'screen, print', 'screen and (max-width: 640px)']) {
    assert.deepEqual(lintCss(`.a { font-family: sans-serif; text-transform: uppercase } @media screen { .a { font-family: sans-serif !important } } @media ${query} { .a { font-family: monospace } }`, 'x.css'), ['x.css: .a is mono in one rule and caps in another'], query);
  }
  assert.deepEqual(lintCss(`.a { font-family: sans-serif } ${narrow('.a { text-transform: uppercase }')} @media print { .a { font-family: monospace } }`, 'x.css'), ['x.css: .a is mono in one rule and caps in another'], 'two conditions can hold at once');
  // No family of its own: the mono of the other rule is what the caps are drawn in.
  assert.deepEqual(lintCss(`${mono} .a { text-transform: uppercase }`, 'x.css'), ['x.css: .a is mono in one rule and caps in another']);
  assert.match(lintCss(`${mono} .a { font-family: ui-monospace, monospace; text-transform: uppercase }`, 'x.css')[0], /caps are never mono/);
  // The family that wins the cascade is the one the caps are drawn in: a mono later in the file
  // wins over the sans of the caps rule, and an !important one wins from anywhere.
  const caps = '.a { font-family: var(--v4-sans); text-transform: uppercase }';
  const found = ['x.css: .a is mono in one rule and caps in another'];
  assert.deepEqual(lintCss(`${caps} ${mono}`, 'x.css'), found);
  assert.deepEqual(lintCss(`.a { font-family: var(--v4-mono) !important } ${caps}`, 'x.css'), found);
  assert.deepEqual(lintCss(`.a { font-family: var(--v4-sans) !important; text-transform: uppercase } ${mono}`, 'x.css'), []);
  assert.deepEqual(lintCss(`.a { font-family: var(--v4-sans) !important; text-transform: uppercase } .a { font-family: var(--v4-mono) !important }`, 'x.css'), found);
  assert.deepEqual(lintCss(`${caps} .b { font-family: var(--v4-mono) }`, 'x.css'), [], 'another selector');
});

// The review of about-me-page#165: `inherit` takes its place in the cascade. A sans that a later
// `inherit` beats answers for nothing — the caps may be the parent's mono.
test('mono caps: a sans that a later `inherit` beats suppresses nothing', () => {
  const found = ['x.css: .a is mono in one rule and caps in another'];
  const chain = (sans, inherit) => `.p { font-family: monospace } .a { font-family: monospace } .a { font-family: sans-serif${sans} } .a { font-family: inherit${inherit} } .a { text-transform: uppercase }`;
  assert.deepEqual(lintCss(chain('', ''), 'x.css'), found, 'the later inherit undoes the sans');
  assert.deepEqual(lintCss(chain(' !important', ''), 'x.css'), [], 'a plain inherit does not beat an !important sans');
  assert.deepEqual(lintCss(chain(' !important', ' !important'), 'x.css'), found);
  assert.deepEqual(lintCss('.a { font-family: monospace } .a { font-family: inherit } .a { font-family: sans-serif } .a { text-transform: uppercase }', 'x.css'), [], 'an inherit before the sans is beaten by it');
  assert.deepEqual(lintCss('.a { font-family: sans-serif } .a { font-family: revert-layer } .a { text-transform: uppercase }', 'x.css'), [], 'no mono of the selector: nothing to report');
  // A family under `screen` says nothing about caps under `print`: the two never hold at once
  // (the second review of about-me-page#165). A list of media, or a feature, may hold with either.
  const print = '@media print { .a { font-family: monospace } .a { font-family: sans-serif; text-transform: uppercase } }';
  assert.deepEqual(lintCss(`${print} @media screen { .a { font-family: inherit } }`, 'x.css'), []);
  assert.deepEqual(lintCss(`${print} @media only screen and (min-width: 700px) { .a { font-family: monospace } }`, 'x.css'), []);
  assert.deepEqual(lintCss(`${print} @media print { .a { font-family: inherit } }`, 'x.css'), found, 'the same medium');
  assert.deepEqual(lintCss(`${print} @media screen, print { .a { font-family: inherit } }`, 'x.css'), found, 'a list holds with print');
  assert.deepEqual(lintCss(`${print} @media (min-width: 700px) { .a { font-family: monospace } }`, 'x.css'), found, 'a feature holds with print');
  assert.deepEqual(lintCss(`${print} @media not screen { .a { font-family: monospace } }`, 'x.css'), found, '`not` is not read');
  // Under a query the inherit undoes the sans only there — and there the caps may be mono.
  assert.deepEqual(lintCss('.a { font-family: monospace } .a { font-family: sans-serif } .a { text-transform: uppercase } @media print { .a { font-family: unset } }', 'x.css'), found);
});

test('a «;» inside parentheses or a string ends neither a statement nor a declaration', () => {
  assert.deepEqual(splitTop('a;b(c;d);"e;f\\";g";\'h;i\'', ';'), ['a', 'b(c;d)', '"e;f\\";g"', "'h;i'"]);
  assert.deepEqual(splitTop(':is(.a, .b) , .c', ','), [':is(.a, .b) ', ' .c']);
  // FoundYou#128: the prelude lost everything up to «png;», the block was read as a plain rule
  // and its 700 went unseen.
  const supports = '@supports (background-image: url(data:image/png;base64,iVBORw0KGgo=)) { .x { font-weight: 700 } }';
  assert.deepEqual(parseCss(supports), [{ media: '@supports (background-image: url(data:image/png;base64,iVBORw0KGgo=))', selectors: ['.x'], decls: { 'font-weight': '700' } }]);
  assert.equal(lintCss(supports, 'x.css').length, 1);
  assert.deepEqual(parseCss('@layer a, b; @supports (background: url(data:image/png;base64,AA==)) { .y { color: red } }').map((r) => r.selectors[0]), ['.y'], 'a statement before it is still dropped');
  // The same «;» in a value: the declaration stays whole, so what follows it is still read.
  assert.deepEqual(parseCss('.z { background: url(data:image/png;base64,AA==), linear-gradient(#fff, #000); font-weight: 700 }')[0].decls, {
    background: 'url(data:image/png;base64,AA==), linear-gradient(#fff, #000)',
    'font-weight': '700',
  });
  assert.deepEqual(lintCss('.z { background: url(data:image/png;base64,AA==), linear-gradient(#fff, #000) }', 'x.css').map((l) => /no gradients/.test(l)), [true]);
  assert.deepEqual(parseCss('.q::after { content: "a;b"; color: red }')[0].decls, { content: '"a;b"', color: 'red' });
});

test('a service adds its own steps, a size of one selector, its round shapes', () => {
  assert.deepEqual(lintCss('.a { font-size: 28px } .dot { border-radius: 50% }', 'x.css', { sizes: ['28px'], round: ['.dot'] }), []);
  // Round for one selector of a list only: the other is named.
  assert.deepEqual(lintCss('.dot, .pill { border-radius: 50% }', 'x.css', { round: ['.dot'] }), ['x.css: .pill { border-radius: 50% } — the only round shapes are the ones «round» names']);
  const only = { '9px': '.map-attrib' };
  assert.deepEqual(lintCss('.map-attrib { font-size: 9px }', 'x.css', { only }), []);
  assert.deepEqual(lintCss('.note { font-size: 9px }', 'x.css', { only }), ["x.css: .note { font-size: 9px } — that size is .map-attrib's alone"]);
  // A size of the scale given to one selector is that selector's alone too.
  assert.match(lintCss('.lead { font-size: 18px }', 'x.css', { only: { '18px': '.title' } })[0], /that size is \.title's alone/);
});

test('emoji are found by line; arrows, typographic marks and the letters of every alphabet are not', () => {
  assert.deepEqual(lintText('ok\nработа ✅ готова\n', 'a.html'), ['a.html:2: «✅» — no emoji']);
  assert.deepEqual(lintText('→ ← ↗ · — « » № ⌄ × ✓ Oʻzbekcha ўзбекча', 'a.html').filter((l) => !/✓/.test(l)), []);
  assert.ok(EMOJI.test('🔒') && EMOJI.test('⭐') && !EMOJI.test('→'));
});

test('findings reads the manifest: the stylesheets, the files and folders of «text»', () => {
  const tree = { 'src/styles.css': '.a { font-size: 15px }', 'index.html': '<p>ok</p>', 'src/i18n/ru.js': "export default { a: '🔥' }", 'src/i18n/en.js': 'export default {}' };
  const read = (p) => tree[p] ?? null;
  const list = (p) => (p === 'src/i18n' ? ['src/i18n/en.js', 'src/i18n/ru.js'] : null);
  assert.deepEqual(findings({ lint: { css: ['src/styles.css', 'gone.css'], text: ['index.html', 'src/i18n'], sizes: ['15px'] } }, read, list), [
    'gone.css: missing',
    'src/i18n/ru.js:1: «🔥» — no emoji',
  ]);
  assert.match(findings({}, read)[0], /no «lint\.css»/);
});
