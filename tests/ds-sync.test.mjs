// kit/v1/ds-sync.mjs — the tool every service of the family keeps its copy of the layer with.
// The services take the file from here (their ds.json lists it), so its tests live here too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOWED_ORIGINS,
  CRITICAL_SELECTORS,
  alignCriticalBase,
  criticalLines,
  findings,
  freshUrl,
  localPath,
  manifestProblems,
  replaceCriticalLines,
  replacePins,
  shortHash,
  stalePins,
} from '../kit/v1/ds-sync.mjs';

const TOOL = fileURLToPath(new URL('../kit/v1/ds-sync.mjs', import.meta.url));
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const TOKENS = `/* header comment { with a brace } */
:root {
  --v4-bg: #edeae5;
  /* a comment between declarations */
  --v4-mono: "IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace;
  --v4-label-tracking: 0.1em;
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  [data-theme="auto"] {
    --v4-bg: #14130f;
  }
}

[data-theme="dark"] {
  --v4-bg: #14130f;
  color-scheme: dark;
}

[data-theme="high-contrast"] {
  --v4-bg: #000000;
  color-scheme: dark;
}

@media print {
  :root,
  [data-theme="dark"] {
    --v4-bg: #fff;
  }
}
`;

const PAGE = [
  '<style>',
  '      :root{--v4-bg:#old;--v4-label-tracking:.1em}',
  '      [data-theme="dark"]{--v4-bg:#old}',
  '      [data-theme="high-contrast"]{--v4-bg:#000}',
  '      [data-theme="high-contrast"] body.v4-page{font-size:16px}',
  '</style>',
].join('\n');

const treeOver = (files) => (relPath) => {
  const content = files[relPath];
  if (content === undefined) return null;
  return typeof content === 'string' ? Buffer.from(content) : content;
};

test('shortHash is the first 8 hex characters of the SHA-1 — the ?v= of version-stamp.py', () => {
  assert.equal(shortHash('abc'), createHash('sha1').update('abc').digest('hex').slice(0, 8));
  assert.equal(shortHash(Buffer.from('abc')), shortHash('abc'));
  // The two tools must agree on a real file of the layer, or a pin would never match.
  const py = execFileSync('python3', ['-c', 'import hashlib,sys;print(hashlib.sha1(open(sys.argv[1],"rb").read()).hexdigest()[:8])', fileURLToPath(new URL('../ds/v1/tokens.css', import.meta.url))], { encoding: 'utf8' }).trim();
  assert.equal(shortHash(readFileSync(new URL('../ds/v1/tokens.css', import.meta.url))), py);
});

test('criticalLines minifies the three top-level blocks, values as the canon writes them', () => {
  assert.deepEqual(criticalLines(TOKENS), {
    ':root': ':root{--v4-bg:#edeae5;--v4-mono:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;--v4-label-tracking:0.1em;color-scheme:light dark}',
    '[data-theme="dark"]': '[data-theme="dark"]{--v4-bg:#14130f;color-scheme:dark}',
    '[data-theme="high-contrast"]': '[data-theme="high-contrast"]{--v4-bg:#000000;color-scheme:dark}',
  });
  assert.ok(!criticalLines(TOKENS)[':root'].includes('#fff'), 'the @media copies are skipped');
  assert.throws(() => criticalLines(':root { --v4-bg: #fff; }'), /\[data-theme="dark"\]/);
  // The real tokens.css has the three blocks.
  assert.deepEqual(Object.keys(criticalLines(read('ds/v1/tokens.css'))), CRITICAL_SELECTORS);
});

test('replaceCriticalLines replaces the three lines, keeps the indentation and the other rules', () => {
  const next = replaceCriticalLines(PAGE, criticalLines(TOKENS), 'index.html');
  assert.ok(next.includes('\n      :root{--v4-bg:#edeae5;--v4-mono:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;--v4-label-tracking:0.1em;color-scheme:light dark}\n'));
  assert.ok(next.includes('\n      [data-theme="high-contrast"]{--v4-bg:#000000;color-scheme:dark}\n'));
  assert.ok(next.includes('\n      [data-theme="high-contrast"] body.v4-page{font-size:16px}\n'));
  assert.equal(next.split('\n').length, PAGE.split('\n').length);
  const lines = criticalLines(TOKENS);
  assert.throws(() => replaceCriticalLines('<style>\n:root{}\n</style>', lines, '404.html'), /404\.html.*dark/);
  assert.throws(() => replaceCriticalLines(`${PAGE}\n:root{}`, lines, 'index.html'), /found 2/);
});

const BASE = `/* base.css */
*, *::before, *::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--v4-bg);
  transition: background 0.2s ease, color 0.2s ease;
}

body.no-transition,
body.no-transition * {
  transition: none !important;
}

/* 16px on every device { and a brace } */
body.v4-page {
  font-family: var(--v4-sans);
  font-size: 16px;
  line-height: 1.6;
}

.v4-page .skip-link {
  padding: 8px 12px;
  font-size: 14px;
}

@media print {
  body.v4-page {
    font-size: 11pt;
  }
}
`;

const INLINE = [
  '<style>',
  '      :root{--v4-bg:#edeae5}',
  '      *,*::before,*::after{box-sizing:border-box}',
  '      body{margin:0}',
  '      body.no-transition,body.no-transition *{transition:none !important}',
  '      body.v4-page{background:var(--v4-bg);font-family:var(--v4-sans);font-size:14px;line-height:1.55}',
  '      [data-theme="high-contrast"] body.v4-page{font-size:16px}',
  '      .v4-page .skip-link{position:fixed;padding:6px 12px;font-size:13px}',
  '      .fy-404 h1{font-size:40px}',
  '</style>',
  '<p>body{margin:0} is not a line of its own here</p>',
].join('\n');

test('alignCriticalBase sets a declaration both sides carry to the value of base.css', () => {
  const { html, drift } = alignCriticalBase(INLINE, BASE);
  assert.deepEqual(drift, [
    { selector: 'body.v4-page', prop: 'font-size', page: '14px', base: '16px' },
    { selector: 'body.v4-page', prop: 'line-height', page: '1.55', base: '1.6' },
    { selector: '.v4-page .skip-link', prop: 'padding', page: '6px 12px', base: '8px 12px' },
    { selector: '.v4-page .skip-link', prop: 'font-size', page: '13px', base: '14px' },
  ]);
  // The page's own declarations (the background, position) and the indentation stay.
  assert.ok(html.includes('\n      body.v4-page{background:var(--v4-bg);font-family:var(--v4-sans);font-size:16px;line-height:1.6}\n'));
  assert.ok(html.includes('\n      .v4-page .skip-link{position:fixed;padding:8px 12px;font-size:14px}\n'));
  assert.equal(html.split('\n').length, INLINE.split('\n').length);
  // A rule base.css lacks, the @media copies and a page already in step are left alone.
  assert.ok(html.includes('[data-theme="high-contrast"] body.v4-page{font-size:16px}'));
  assert.ok(html.includes('.fy-404 h1{font-size:40px}'));
  assert.ok(!html.includes('11pt'));
  assert.deepEqual(alignCriticalBase(html, BASE), { html, drift: [] });
});

test('a copy lands at <root>/<file>, or where «paths» says', () => {
  const manifest = { root: 'public', paths: { 'kit/v1/ds-sync.mjs': 'scripts/ds-sync.mjs' } };
  assert.equal(localPath(manifest, 'ds/v1/tokens.css'), 'public/ds/v1/tokens.css');
  assert.equal(localPath(manifest, 'kit/v1/ds-sync.mjs'), 'scripts/ds-sync.mjs');
  assert.equal(localPath({ root: '.' }, 'ds/v1/tokens.css'), 'ds/v1/tokens.css');
});

const synced = {
  'public/ds/v1/tokens.css': TOKENS,
  'public/fonts/a.woff2': 'font-bytes',
  'index.html': replaceCriticalLines(PAGE, criticalLines(TOKENS)),
  '404.html': replaceCriticalLines(PAGE, criticalLines(TOKENS)),
};
const manifest = {
  origin: 'https://example.test',
  root: 'public',
  files: { 'ds/v1/tokens.css': shortHash(TOKENS), 'fonts/a.woff2': shortHash('font-bytes') },
  critical: ['index.html', '404.html'],
};

test('findings is empty when every copy hashes as the manifest says and the critical lines match', () => {
  assert.deepEqual(findings(manifest, treeOver(synced)), []);
  // A manifest of copies alone — no pages, no critical lines — is checked by the hashes.
  const { critical, ...plain } = manifest;
  assert.deepEqual(findings(plain, treeOver({ ...synced, 'index.html': PAGE, '404.html': undefined })), []);
});

test('findings names a changed copy with both hashes, a missing one, and a stale critical line', () => {
  assert.deepEqual(findings(manifest, treeOver({ ...synced, 'public/fonts/a.woff2': 'other', '404.html': PAGE })), [
    `fonts/a.woff2: manifest ${shortHash('font-bytes')}, file ${shortHash('other')} (run --write, or fix the manifest)`,
    '404.html: the critical :root line differs from ds/v1/tokens.css (run --write)',
    '404.html: the critical [data-theme="dark"] line differs from ds/v1/tokens.css (run --write)',
    '404.html: the critical [data-theme="high-contrast"] line differs from ds/v1/tokens.css (run --write)',
  ]);
  assert.ok(findings(manifest, treeOver({ ...synced, 'public/fonts/a.woff2': undefined })).includes('fonts/a.woff2: missing at public/fonts/a.woff2 (run --write)'));
  const moved = { ...manifest, files: { ...manifest.files, 'kit/v1/ds-sync.mjs': shortHash('tool') }, paths: { 'kit/v1/ds-sync.mjs': 'scripts/ds-sync.mjs' } };
  assert.deepEqual(findings(moved, treeOver({ ...synced, 'scripts/ds-sync.mjs': 'tool' })), []);
  assert.deepEqual(findings(moved, treeOver(synced)), ['kit/v1/ds-sync.mjs: missing at scripts/ds-sync.mjs (run --write)']);
});

test('findings names an inline base rule that says something else than base.css', () => {
  const withBase = { ...synced, 'public/ds/v1/base.css': BASE };
  assert.deepEqual(findings(manifest, treeOver(withBase)), []);
  const stale = `${synced['index.html']}\n      body.v4-page{font-size:14px;line-height:1.6}`;
  assert.deepEqual(findings(manifest, treeOver({ ...withBase, 'index.html': stale })), [
    'index.html: the inline body.v4-page says font-size:14px, ds/v1/base.css says 16px (run --write)',
  ]);
});

const LINKED = [
  '<link rel="stylesheet" href="https://s.morgunov.tech/ds/v1/tokens.css?v=aaaaaaaa">',
  '<link rel="stylesheet" href="https://s.morgunov.tech/ds/v1/base.css?v=bbbbbbbb">',
  '<script src="/chrome.js?v=cccccccc" defer></script>',
  '<script src="/ds/v1/chrome.js?v=dddddddd" defer></script>',
].join('\n');

test('a pin is <file>?v=<hash>, whatever stands before the path; a page-local name is not a pin', () => {
  const hashes = { 'ds/v1/tokens.css': 'aaaaaaaa', 'ds/v1/base.css': '11111111', 'ds/v1/chrome.js': '22222222' };
  assert.deepEqual(stalePins(LINKED, hashes), [
    { file: 'ds/v1/base.css', pin: 'bbbbbbbb', hash: '11111111' },
    { file: 'ds/v1/chrome.js', pin: 'dddddddd', hash: '22222222' },
  ]);
  const next = replacePins(LINKED, hashes);
  assert.ok(next.includes('ds/v1/base.css?v=11111111"'));
  assert.ok(next.includes('/ds/v1/chrome.js?v=22222222"'));
  assert.ok(next.includes('"/chrome.js?v=cccccccc"'), 'a file under another name keeps its own stamp');
  assert.deepEqual(stalePins(next, hashes), []);
  assert.equal(replacePins(next, hashes), next);
});

test('findings checks the pins of «pages» against «files» and «links»', () => {
  const linking = {
    origin: 'https://example.test',
    root: 'site',
    files: { 'ds/v1/chrome.js': shortHash('chrome') },
    links: { 'ds/v1/tokens.css': 'aaaaaaaa', 'ds/v1/base.css': '11111111' },
    pages: ['site/index.html'],
  };
  const tree = { 'site/ds/v1/chrome.js': 'chrome', 'site/index.html': LINKED };
  assert.deepEqual(findings(linking, treeOver(tree)), [
    `site/index.html: ds/v1/chrome.js?v=dddddddd, the manifest says ${shortHash('chrome')} (run --write)`,
    'site/index.html: ds/v1/base.css?v=bbbbbbbb, the manifest says 11111111 (run --write)',
  ]);
  assert.deepEqual(findings(linking, treeOver({ ...tree, 'site/index.html': replacePins(LINKED, { ...linking.files, ...linking.links }) })), []);
  // A link no page pins is a line of the manifest that keeps nothing in step.
  const orphan = { ...linking, links: { ...linking.links, 'ds/v1/fonts.css': '33333333' } };
  assert.ok(findings(orphan, treeOver(tree)).includes('ds/v1/fonts.css: in «links», but no page of «pages» pins it'));
  assert.ok(findings(linking, treeOver({ 'site/ds/v1/chrome.js': 'chrome' })).includes('site/index.html: missing'));
});

// morgunovtech/about-me-page#159: the example had tokens.css in «links» only and named the
// critical page from «root» — a service that copied it got «needs a copy» and «missing».
test('the manifest example of USAGE.md is a manifest the tool accepts', () => {
  const example = JSON.parse(/The manifest, with every key the kit reads[\s\S]*?```json\n([\s\S]*?)\n```/.exec(read('ds/v1/USAGE.md'))[1]);
  const tokens = read('ds/v1/tokens.css');
  const tree = {};
  const filled = { ...example, files: {}, links: {} };
  for (const file of Object.keys(example.files)) {
    tree[localPath(example, file)] = file === 'ds/v1/tokens.css' ? tokens : `copy of ${file}`;
    filled.files[file] = shortHash(tree[localPath(example, file)]);
  }
  for (const file of Object.keys(example.links)) filled.links[file] = shortHash(`origin's ${file}`);
  const pins = Object.entries(filled.links).map(([file, hash]) => `<link href="https://s.morgunov.tech/${file}?v=${hash}" />`);
  for (const page of example.pages) tree[page] = [...pins, ...Object.values(criticalLines(tokens))].join('\n');
  const over = (t) => (p) => (t[p] === undefined ? null : Buffer.from(t[p]));
  assert.ok(example.critical.length, 'the example shows «critical»');
  assert.deepEqual(manifestProblems(example), []);
  assert.deepEqual(findings(filled, over(tree)), []);
  // What the example said before: a pin is not a copy, and a page is named from the repo root.
  const { 'ds/v1/tokens.css': hash, ...rest } = filled.files;
  const linked = { ...tree, [localPath(example, 'ds/v1/tokens.css')]: undefined };
  for (const page of example.pages) linked[page] += `\n<link href="https://s.morgunov.tech/ds/v1/tokens.css?v=${hash}" />`;
  assert.ok(findings({ ...filled, files: rest, links: { ...filled.links, 'ds/v1/tokens.css': hash } }, over(linked)).includes('«critical» needs a copy of ds/v1/tokens.css in «files»'));
  assert.ok(findings({ ...filled, critical: ['index.html'] }, over(tree)).includes('index.html: missing'));
});

test('freshUrl asks for every file under a query the CDN has not cached', () => {
  assert.equal(freshUrl('https://s.morgunov.tech', 'ds/v1/tokens.css', 1764062400000), 'https://s.morgunov.tech/ds/v1/tokens.css?sync=1764062400000');
  assert.notEqual(freshUrl('https://s.morgunov.tech', 'ds/v1/tokens.css'), freshUrl('https://s.morgunov.tech', 'ds/v1/tokens.css', 1));
});

// A service's tree in a temp folder: ./ds.json, the copy under public/, and the service's own
// copy of the tool in scripts/ — the tool serves the tree it lives in.
function serviceTree(changes = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ds-sync-'));
  mkdirSync(path.join(dir, 'public/ds/v1'), { recursive: true });
  mkdirSync(path.join(dir, 'scripts'));
  writeFileSync(path.join(dir, 'public/ds/v1/tokens.css'), TOKENS);
  copyFileSync(TOOL, path.join(dir, 'scripts/ds-sync.mjs'));
  const manifest = { origin: 'https://s.morgunov.tech', root: 'public', files: { 'ds/v1/tokens.css': shortHash(TOKENS) }, ...changes };
  writeFileSync(path.join(dir, 'ds.json'), JSON.stringify(manifest));
  const run = (args, options = {}) => spawnSync(process.execPath, [path.join(dir, 'scripts/ds-sync.mjs'), ...args], { cwd: dir, encoding: 'utf8', ...options });
  return { dir, run };
}

test('the CLI checks the manifest it is given, from any directory, and exits 1 on a difference', () => {
  const { dir, run } = serviceTree();
  const ok = run(['--check']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /matches ds\.json/);
  writeFileSync(path.join(dir, 'public/ds/v1/tokens.css'), TOKENS + '\n/* a hand edit */\n');
  const bad = run(['--check', path.join(dir, 'ds.json')], { cwd: tmpdir() });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /ds\/v1\/tokens\.css: manifest [0-9a-f]{8}, file [0-9a-f]{8}/);
  assert.equal(run([]).status, 2);
});

// The manifest is data and --write puts bytes from the network on disk: what the Python twin of
// this tool refused (TofsDevOps, SocialProfile — scripts/ds_sync.py until 2026-12-09) is refused here.
const SOUND = { origin: 'https://s.morgunov.tech', root: 'web/s.morgunov.tech', files: { 'ds/v1/tokens.css': '00000000', 'kit/v1/ds-sync.mjs': '00000000' }, paths: { 'kit/v1/ds-sync.mjs': 'scripts/ds-sync.mjs' } };

test('a sound manifest has no problems; a root of «.» or one with a folder in it is sound', () => {
  assert.deepEqual(manifestProblems(SOUND), []);
  assert.deepEqual(manifestProblems({ ...SOUND, root: '.' }), []);
  assert.deepEqual(manifestProblems({ ...SOUND, root: 'copy/../public', links: {}, pages: ['public/index.html'], critical: [] }), []);
  assert.deepEqual(manifestProblems([]), ['the manifest is not an object']);
  assert.deepEqual(manifestProblems({}), ['no «origin»', 'no «root»', 'no «files»']);
  assert.deepEqual(ALLOWED_ORIGINS, ['https://s.morgunov.tech']);
});

test('only the allowed origin is a manifest origin, to the letter', () => {
  for (const origin of ['http://s.morgunov.tech', 'https://example.com', 'https://s.morgunov.tech:8443', 'https://s.morgunov.tech@example.com',
    'https://s.morgunov.tech.example.com', 'file:///etc', 'https://169.254.169.254', 'https://s.morgunov.tech/ds/..', 'https://s.morgunov.tech/',
    'https://S.morgunov.tech', '', null, ['https://s.morgunov.tech']]) {
    const problems = manifestProblems({ ...SOUND, origin });
    assert.equal(problems.length, 1, String(origin));
    assert.match(problems[0], /^origin «.*»: expected https:\/\/s\.morgunov\.tech, to the letter$/);
  }
});

test('a listed file is plain names: it cannot leave the root or the origin', () => {
  for (const file of ['../../../outside.css', '/etc/cron.d/x', 'ds/../../x.css', 'ds//x.css', '', 'ds/./x.css', '..', 'ds\\x.css',
    'ds/x.css?v=1', 'ds/x.css#a', '.hidden/x.css', '//example.com/x', 'ds/x y.css', 'ds/%2e%2e/x.css']) {
    for (const key of ['files', 'links', 'paths']) {
      const problems = manifestProblems({ ...SOUND, [key]: { ...SOUND[key], [file]: key === 'paths' ? 'scripts/x' : '00000000' } });
      assert.deepEqual(problems, [`«${key}»: file «${file}» — a relative path of plain names is expected (ds/v1/tokens.css)`]);
    }
  }
  assert.deepEqual(manifestProblems({ ...SOUND, files: ['ds/v1/tokens.css'] }), ['«files» is not an object']);
});

test('the root, a place of «paths» and a page stay inside the manifest\'s folder', () => {
  for (const out of ['..', '../..', '/tmp', 'copy/../../..', '../scripts/ds-sync.mjs', 'C:\\Windows', 'c:/x', 'a\\..\\..\\b', '', 7]) {
    assert.deepEqual(manifestProblems({ ...SOUND, root: out }), [`root «${out}» leaves the manifest's folder`]);
    assert.deepEqual(manifestProblems({ ...SOUND, paths: { 'kit/v1/ds-sync.mjs': out } }), [`«paths»: «${out}» (kit/v1/ds-sync.mjs) leaves the manifest's folder`]);
    assert.deepEqual(manifestProblems({ ...SOUND, pages: ['index.html', out] }), [`«pages»: «${out}» leaves the manifest's folder`]);
    assert.deepEqual(manifestProblems({ ...SOUND, critical: [out] }), [`«critical»: «${out}» leaves the manifest's folder`]);
  }
  assert.deepEqual(manifestProblems({ ...SOUND, pages: 'index.html' }), ['«pages» is not a list']);
});

test('the CLI stops on a bad manifest in both modes, before anything is fetched or written', () => {
  for (const [changes, said] of [
    [{ origin: 'https://example.com' }, /ds\.json: origin «https:\/\/example\.com»/],
    [{ root: '..' }, /ds\.json: root «\.\.» leaves/],
    [{ files: { 'ds/v1/tokens.css': '00000000', '../outside.css': '00000000' } }, /plain names/],
    [{ files: { 'ds/v1/tokens.css': '00000000', 'kit/v1/x.mjs': '00000000' }, paths: { 'kit/v1/x.mjs': '../outside.mjs' } }, /«paths»: «\.\.\/outside\.mjs»/],
  ]) {
    const { dir, run } = serviceTree(changes);
    const before = readFileSync(path.join(dir, 'ds.json'), 'utf8');
    for (const mode of ['--check', '--write']) {
      const res = run([mode]);
      assert.equal(res.status, 1, `${mode} ${JSON.stringify(changes)}`);
      assert.match(res.stderr, said);
    }
    assert.equal(readFileSync(path.join(dir, 'ds.json'), 'utf8'), before);
    assert.equal(readFileSync(path.join(dir, 'public/ds/v1/tokens.css'), 'utf8'), TOKENS);
    assert.ok(!existsSync(path.join(dir, '../outside.css')) && !existsSync(path.join(dir, '../outside.mjs')));
  }
});

test('a symlink inside the tree does not lead out of it', () => {
  const elsewhere = mkdtempSync(path.join(tmpdir(), 'ds-sync-elsewhere-'));
  const { dir, run } = serviceTree({ files: { 'ds/v1/tokens.css': shortHash(TOKENS), 'out/x.css': '00000000' } });
  symlinkSync(elsewhere, path.join(dir, 'public/out'));
  writeFileSync(path.join(elsewhere, 'x.css'), 'kept');
  for (const mode of ['--check', '--write']) {
    const res = run([mode]);
    assert.equal(res.status, 1, mode);
    assert.match(res.stderr, /public\/out\/x\.css: leaves /);
  }
  assert.equal(readFileSync(path.join(elsewhere, 'x.css'), 'utf8'), 'kept');
  // A dangling link is no place to write through either.
  const dangling = serviceTree({ files: { 'ds/v1/tokens.css': shortHash(TOKENS), 'gone/x.css': '00000000' } });
  symlinkSync(path.join(elsewhere, 'not-there'), path.join(dangling.dir, 'public/gone'));
  assert.equal(dangling.run(['--write']).status, 1);
  assert.ok(!existsSync(path.join(elsewhere, 'not-there')));
});

test('the manifest is a .json file in the tree this copy of the tool lives in', () => {
  const { dir, run } = serviceTree();
  const other = serviceTree();
  writeFileSync(path.join(dir, 'notes.txt'), readFileSync(path.join(dir, 'ds.json')));
  symlinkSync(path.join(other.dir, 'ds.json'), path.join(dir, 'link.json'));
  mkdirSync(path.join(dir, 'web'));
  writeFileSync(path.join(dir, 'web/ds.json'), readFileSync(path.join(dir, 'ds.json')));
  for (const [arg, said] of [
    ['notes.txt', /the manifest is a \.json file/],
    ['/etc/passwd', /the manifest is a \.json file/],
    ['missing.json', /no such file/],
    [path.join(other.dir, 'ds.json'), /must hold this copy of the tool/],
    ['link.json', /must hold this copy of the tool/],
    // A manifest in a subfolder puts the tool outside its folder: the manifest sits at the root.
    ['web/ds.json', /must hold this copy of the tool/],
  ]) {
    for (const mode of ['--check', '--write']) {
      const res = run([mode, arg]);
      assert.equal(res.status, 1, `${mode} ${arg}`);
      assert.match(res.stderr, said);
    }
  }
  // The origin's own copy (kit/v1/) over a service's tree is another tree too.
  assert.match(spawnSync(process.execPath, [TOOL, '--check', path.join(dir, 'ds.json')], { encoding: 'utf8' }).stderr, /must hold this copy of the tool/);
});

// Node resolves symlinks in a module's own address and leaves argv as typed: compared as they
// stand, a run through a linked path looked like an import, and --check exited 0 having checked
// nothing (found on macOS, where the temp folder is /var → /private/var).
test('the CLI runs when it is started through a linked path', () => {
  const { dir } = serviceTree();
  const link = `${dir}-link`;
  symlinkSync(dir, link);
  const res = spawnSync(process.execPath, [path.join(link, 'scripts/ds-sync.mjs'), '--check'], { cwd: link, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /matches ds\.json/);
  writeFileSync(path.join(dir, 'public/ds/v1/tokens.css'), 'a hand edit');
  assert.equal(spawnSync(process.execPath, [path.join(link, 'scripts/ds-sync.mjs'), '--check'], { cwd: link }).status, 1);
});

test('the file is served as part of the layer: no dependency, nothing of one service in it', () => {
  const tool = read('kit/v1/ds-sync.mjs');
  assert.deepEqual([...tool.matchAll(/from '([^']+)'/g)].map((m) => m[1]).filter((m) => !m.startsWith('node:')), []);
  assert.doesNotMatch(tool, /foundyou|fingerprint|good-pass|meta-data/i);
});
