// scripts/shots.mjs — the list of screenshots the Visual workflow sends to
// Argos. The rendering itself needs wrangler and Chrome and runs in that
// workflow; here only the list is checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { matrix } from '../scripts/shots.mjs';

const shots = matrix();

test('every shot has its own file name', () => {
  const names = shots.map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
  for (const n of names) assert.match(n, /^[a-z0-9-]+\.(light|dark|high-contrast)\.\d+$/);
});

test('the Russian pages are shot by a Russian browser, the English ones by an English one', () => {
  // /404 picks its copy by navigator.language: a runner's en-US Chrome would shoot it in English.
  for (const s of shots) assert.equal(s.lang, s.path.startsWith('/en/') ? 'en-US' : 'ru-RU', s.name);
});

test('the output folder is never deleted, only the script\'s own pictures in it', () => {
  const src = readFileSync(new URL('../scripts/shots.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /rmSync\(opt\.out\b/);
  // …and only the pictures of this run: --only leaves the rest of an earlier run in place.
  assert.match(src, /for \(const s of shots\) rmSync\(join\(opt\.out,/);
});

test('a child is known to the cleanup from the moment it starts', () => {
  // wrangler and Chrome run detached: one that a signal misses outlives the script.
  const src = readFileSync(new URL('../scripts/shots.mjs', import.meta.url), 'utf8');
  assert.equal(src.match(/spawned\.add\(child\)/g).length, src.match(/= spawn\(/g).length);
});

test('a build stays far inside the Argos quota', () => {
  // The free plan counts 5 000 pictures a month; 60 a build leaves room for
  // more than 80 builds — a PR with its pushes and the run on main, a release a day.
  assert.ok(shots.length <= 60, `${shots.length} shots a build`);
});

test('every static page of the site is in the list', () => {
  const paths = new Set(shots.map((s) => s.path));
  for (const page of ['consulting', 'collaborate', 'uses', 'privacy', 'thanks', 'social-tracker', 'tofsdevops']) {
    assert.ok(existsSync(new URL(`../${page}.html`, import.meta.url)), `${page}.html`);
    assert.ok(paths.has(`/${page}`), `/${page} is not shot`);
  }
  for (const p of ['/', '/notes', '/404', '/en/', '/uz/privacy']) assert.ok(paths.has(p), `${p} is not shot`);
});

test('the name the server is asked by is one the edge does not refresh for', async () => {
  const { mayRefresh } = await import('../functions/_lib/products.js');
  const src = readFileSync(new URL('../scripts/shots.mjs', import.meta.url), 'utf8');
  const host = /const HOST = '([^']+)'/.exec(src)[1];
  assert.equal(mayRefresh(`http://${host}:8788/`), false);
  assert.equal(mayRefresh('http://localhost:8788/'), true);
});
