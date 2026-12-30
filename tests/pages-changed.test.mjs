// scripts/pages-changed.mjs — whether a commit is worth a set of pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedPages } from '../scripts/pages-changed.mjs';

const TOOL = fileURLToPath(new URL('../scripts/pages-changed.mjs', import.meta.url));
const diff = (file, ...lines) => `diff --git a/${file} b/${file}\nindex 1..2 100644\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n${lines.join('\n')}\n`;

test('a release that only stamps its version changes no page', () => {
  assert.deepEqual(changedPages([
    diff('uses.html', '-<a class="v4-build" href="x">v4.27.1</a>', '+<a class="v4-build" href="x">v4.27.2</a>'),
    diff('index.html', '-<link href="/styles.css?v=0abc0b0">', '+<link href="/styles.css?v=8e053fb">'),
    diff('functions/_lib/site.js', "-export const BUILD = '1';", "+export const BUILD = '2';", "-export const VERSION = '4.27.1';", "+export const VERSION = '4.27.2';"),
    diff('CHANGELOG.md', '+- v4.27.2 — docs'),
  ].join('')), []);
});

test('a changed text, style or picture is a changed page', () => {
  assert.deepEqual(changedPages(diff('uses.html', '-<p>a</p>', '+<p>b</p>')), ['uses.html']);
  assert.deepEqual(changedPages(diff('styles.css', '+a{}')), ['styles.css']);
  assert.deepEqual(changedPages(diff('content.seed.json', '-"version": "v1.8"', '+"version": "v1.9"')), ['content.seed.json']);
  assert.deepEqual(changedPages('diff --git a/images/a.png b/images/a.png\nindex 1..2\nBinary files a/images/a.png and b/images/a.png differ\n'), ['images/a.png']);
  assert.deepEqual(changedPages(diff('a-new-file.txt', '+x')), ['a-new-file.txt']);
});

test('what no page shows does not count; what draws the pictures does', () => {
  for (const file of ['README.md', 'docs/pages.md', 'tests/x.test.mjs', '.github/workflows/ci.yml', 'functions/api/ingest.js', 'admin-app.js', 'scripts/check.sh', 'kit/v1/ds-sync.mjs']) {
    assert.deepEqual(changedPages(diff(file, '+x')), [], file);
  }
  for (const file of ['scripts/shots.mjs', 'kit/v1/shots.mjs', 'kit/v1/edge.js', '.github/workflows/visual.yml', 'functions/_middleware.js', 'ds/v1/chrome.js']) {
    assert.deepEqual(changedPages(diff(file, '+x')), [file], file);
  }
});

test('a block moved within a page is a change: the same lines in another place', () => {
  const moved = `${diff('styles.css', '-.a{color:red}')}@@ -9,0 +9 @@\n+.a{color:red}\n`;
  assert.deepEqual(changedPages(moved), ['styles.css']);
});

test('a picture moved out of the pages is a change', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pages-changed-'));
  try {
    const git = (...args) => {
      const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
    };
    git('init', '-q');
    mkdirSync(join(cwd, 'images'));
    mkdirSync(join(cwd, 'docs'));
    writeFileSync(join(cwd, 'images/a.svg'), '<svg/>\n'.repeat(20));
    git('add', '-A');
    git('commit', '-qm', '1');
    renameSync(join(cwd, 'images/a.svg'), join(cwd, 'docs/a.svg'));
    git('add', '-A');
    git('commit', '-qm', '2');
    assert.equal(spawnSync(process.execPath, [TOOL, 'HEAD^', 'HEAD'], { cwd, encoding: 'utf8' }).stdout, 'true\n');
  } finally {
    rmSync(cwd, { recursive: true });
  }
});

test('the command: no change is false, an unknown commit is true', () => {
  const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
  assert.equal(run('HEAD', 'HEAD').stdout, 'false\n');
  assert.equal(run('0000000000000000000000000000000000000000', 'HEAD').stdout, 'true\n');
});

test('the workflow asks the script before it takes pictures', () => {
  const yml = readFileSync(new URL('../.github/workflows/visual.yml', import.meta.url), 'utf8');
  assert.match(yml, /node scripts\/pages-changed\.mjs/);
  assert.match(yml, /if: needs\.pages\.outputs\.changed == 'true'/);
});
