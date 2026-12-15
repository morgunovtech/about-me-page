// v4.24.0 — kit/v1/tilmoch.mjs: the family's one way to Uzbek. The Tilmoch client /uz/privacy
// was built with moved into the kit, and a tool for a service's JSON dictionaries came with it:
// the Uzbek file is the build of the Russian one and a translation memory, a string the memory
// has is never sent again, a placeholder or a tag comes back as it was or the run stops.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  API, MODEL, apiKey, apostrophes, buildDictionary, collisionFindings, configFindings, fill, memoryFile, plain, restore, standIns, translate, writeJson
} from '../kit/v1/tilmoch.mjs';

const TOOL = fileURLToPath(new URL('../kit/v1/tilmoch.mjs', import.meta.url));
const OKINA = String.fromCharCode(0x2018);
const TUTUQ = String.fromCharCode(0x2019);
const NBHY = String.fromCharCode(0x2011);

// A Tilmoch that «translates» by a table and records what it was sent.
function fakeTilmoch(table, calls = []) {
  return async (url, init) => {
    assert.equal(url, API);
    const body = JSON.parse(init.body);
    calls.push({ ...body, auth: init.headers.Authorization });
    return new Response(JSON.stringify({ translated_texts: body.texts.map((t) => table[t] ?? `UZ(${t})`) }), { status: 200 });
  };
}

test('the kit file keeps the layer\'s rules: no dependencies, no service named, invisible characters as escapes', () => {
  const src = readFileSync(TOOL, 'utf8');
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort(), ['node:fs', 'node:path', 'node:url']);
  assert.doesNotMatch(src, /good-pass|foundyou|fprint|fingerprint|morgunov\.tech\/privacy/i);
  assert.doesNotMatch(src, /[\u00a0\u2011\u2060\u2028\u2029\u0000\ue000]/);
  assert.equal(MODEL, 'sayqalchi');
});

test('apostrophes: o‘ g‘ with U+2018, the glottal stop with U+2019', () => {
  assert.equal(apostrophes("ko'rish, g`oya, ma'lumot, taʼlim"), `ko${OKINA}rish, g${OKINA}oya, ma${TUTUQ}lumot, ta${TUTUQ}lim`);
});

test('apiKey: the environment first, then .dev.vars; never a default', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tilmoch-'));
  assert.throws(() => apiKey(dir, {}), /no TILMOCH_API_KEY/);
  writeFileSync(path.join(dir, '.dev.vars'), 'OTHER=1\nTILMOCH_API_KEY=from-file \n');
  assert.equal(apiKey(dir, {}), 'from-file');
  assert.equal(apiKey(dir, { TILMOCH_API_KEY: ' from-env ' }), 'from-env');
});

test('translate: batches under 4 500 characters, the model and the languages, each batch kept as it comes', async () => {
  const calls = [];
  const seen = [];
  const strings = ['а'.repeat(3000), 'б'.repeat(3000), 'в'];
  const out = await translate(strings, { key: 'k', fetchImpl: fakeTilmoch({}, calls), pause: 0, onBatch: (sent, got) => seen.push([sent.length, got.length]) });
  assert.equal(out.length, 3);
  assert.deepEqual(seen, [[1, 1], [2, 2]]);
  assert.deepEqual(calls.map((c) => [c.source_lang, c.target_lang, c.model, c.auth, 'format' in c]), [
    ['rus_Cyrl', 'uzn_Latn', 'sayqalchi', 'k', false], ['rus_Cyrl', 'uzn_Latn', 'sayqalchi', 'k', false]
  ]);
  // An error answer reaches the log as one line; a short answer is refused.
  const refuse = async () => new Response('{"detail":"Out of balance"}\n\u001b[2J', { status: 402 });
  await assert.rejects(translate(['а'], { key: 'k', fetchImpl: refuse }), (e) => e.message === plain(e.message, 1000) && /402/.test(e.message));
  const short = async () => new Response('{"translated_texts":[]}', { status: 200 });
  await assert.rejects(translate(['а'], { key: 'k', fetchImpl: short }), /another number of texts/);
});

test('standIns / restore: placeholders and tags travel as numbered stand-ins and come back', () => {
  const p = standIns('Время: {seconds} сек. & {value}');
  assert.equal(p.format, 'html');
  assert.equal(p.text, 'Время: <span data-i="0"></span> сек. &amp; <span data-i="1"></span>');
  assert.equal(restore('Vaqt: <span data-i="0"></span> son. &amp; <span data-i="1"></span>', p, 'x'), 'Vaqt: {seconds} son. & {value}');
  // Lost, doubled, or a tag of the translator's own in plain text: the run stops.
  assert.throws(() => restore('Vaqt: <span data-i="0"></span>', p, 'x'), /lost/);
  assert.throws(() => restore('<span data-i="0"></span><span data-i="0"></span><span data-i="1"></span>', p, 'x'), /twice/);
  assert.throws(() => restore('<b>Vaqt</b> <span data-i="0"></span> <span data-i="1"></span>', p, 'x'), /tag of its own/);
  // HTML stays HTML: the open tag by number, its attributes untouched.
  const h = standIns('Откройте <a href="/x" class="k">ссылку</a>.<br>');
  assert.equal(h.text, 'Откройте <a data-i="0">ссылку</a>.<span data-i="1"></span>');
  assert.equal(restore("<a data-i=\"0\">Havolani</a> oching.<span data-i=\"1\"></span> o'z", h, 'x'), `<a href="/x" class="k">Havolani</a> oching.<br> o${OKINA}z`);
  // Plain text goes plain, invisible characters as ordinary ones.
  const t = standIns(`по${NBHY}настоящему\u00a0стойкий`);
  assert.deepEqual(t, { text: 'по-настоящему стойкий', format: null, originals: [], kinds: [], closes: [], html: false });
  assert.equal(restore(" Haqiqatan ham\u00a0kuchli o'z ", t), `Haqiqatan ham kuchli o${OKINA}z`);
  // Plain text is sent as it is: «&» stays «&», no entity comes back into the dictionary.
  assert.equal(standIns('Да & нет').text, 'Да & нет');
  // A comparison is text, not a tag.
  const cmp = standIns('Число < 10 и > 2');
  assert.deepEqual([cmp.format, cmp.html, cmp.text], [null, false, 'Число < 10 и > 2']);
  // A closing tag lost by the translator stops the run.
  const b = standIns('<b>Привет</b>');
  assert.throws(() => restore('<b data-i="0">Salom', b, 'x'), /closing tag/);
  assert.equal(restore('<b data-i="0">Salom</b>', b, 'x'), '<b>Salom</b>');
  // An empty element keeps its closing tag.
  const e = standIns('Текст <span class="x"></span>');
  assert.equal(e.text, 'Текст <span data-i="0"></span>');
  assert.equal(restore('Matn <span data-i="0"></span>', e, 'x'), 'Matn <span class="x"></span>');
});

test('translate: one string over the batch limit stops before a request; the pause holds across calls', async () => {
  const calls = [];
  await assert.rejects(translate(['ж'.repeat(4501)], { key: 'k', fetchImpl: fakeTilmoch({}, calls), pause: 0 }), /over the 4500/);
  assert.equal(calls.length, 0);
  const at = [];
  const timed = async (u, i) => { at.push(Date.now()); return fakeTilmoch({})(u, i); };
  await translate(['а'], { key: 'k', fetchImpl: timed, pause: 120 });
  await translate(['б'], { key: 'k', fetchImpl: timed, pause: 120 });
  assert.ok(at[1] - at[0] >= 110, `the second call waited ${at[1] - at[0]} ms`);
});

test('fill: what came back whole is kept and saved before a broken one stops the run', async () => {
  const memory = { strings: {} };
  let saved = 0;
  const broken = fakeTilmoch({ '<span data-i="0"></span> раз': 'bir', '<span data-i="0"></span> два': '<span data-i="0"></span> ikki' });
  await assert.rejects(fill(memory, ['{n} раз', '{n} два'], { key: 'k', fetchImpl: broken, pause: 0, save: () => saved++ }), /lost/);
  assert.equal(saved, 1);
  assert.deepEqual(memory.strings, { '{n} два': '{n} ikki' });
});

test('buildDictionary: nested JSON, Cyrillic only, the memory\'s Uzbek with a number tied to its suffix', () => {
  const ru = { a: 'Пароль', b: { c: ['Good Pass', 'Длина 12-символов'] }, n: 3, d: 'Ещё' };
  const memory = { strings: { Пароль: 'Parol', 'Длина 12-символов': 'Uzunligi 12-belgi' } };
  const r = buildDictionary(ru, memory);
  assert.deepEqual(r.uz, { a: 'Parol', b: { c: ['Good Pass', `Uzunligi 12${NBHY}belgi`] }, n: 3, d: 'Ещё' });
  assert.deepEqual([...r.missing], ['Ещё']);
  assert.deepEqual([...r.used], ['Пароль', 'Длина 12-символов', 'Ещё']);
  // The memory file keeps only what is used, in the order of use.
  const file = memoryFile({ strings: { ...memory.strings, Старое: 'Eski' } }, r.used, 'ru.json');
  assert.deepEqual(Object.keys(file.strings), ['Пароль', 'Длина 12-символов']);
  assert.match(writeJson({ s: `a${NBHY}b` }), /"a\\u2011b"/);
});

test('fill: asks only for what is missing, plain and HTML apart, and counts the characters', async () => {
  const calls = [];
  const memory = { strings: { Есть: 'Bor' } };
  const saves = [];
  const chars = await fill(memory, new Set(['Нет', 'Нет {count}']), {
    key: 'k', pause: 0, save: () => saves.push(1),
    fetchImpl: fakeTilmoch({ Нет: "Yo'q", 'Нет <span data-i="0"></span>': 'Yo‘q <span data-i="0"></span>' }, calls)
  });
  assert.deepEqual(memory.strings, { Есть: 'Bor', Нет: `Yo${OKINA}q`, 'Нет {count}': `Yo${OKINA}q {count}` });
  assert.deepEqual(calls.map((c) => c.format ?? null), [null, 'html']);
  assert.equal(chars, 'Нет'.length + 'Нет <span data-i="0"></span>'.length);
  assert.equal(saves.length, 2);
});

test('configFindings: every path a .json inside the repository', () => {
  assert.match(configFindings(undefined)[0], /no «translate» list/);
  assert.deepEqual(configFindings([{ from: 'a/ru.json', to: 'a/uz.json', memory: 'scripts/uz/a.json' }]), []);
  const bad = configFindings([{ from: '/etc/ru.json', to: '../uz.json', memory: 'm.txt' }, { from: 'x.json', to: 'x.json', memory: 'y.json' }]);
  assert.equal(bad.length, 4);
  // One file in two roles: a source overwritten, or one memory two dictionaries prune.
  assert.equal(collisionFindings([{ from: 'ru.json', to: 'uz.json', memory: 'ru.json' }]).length, 1);
  assert.equal(collisionFindings([{ from: 'a.json', to: 'b.json', memory: 'm.json' }, { from: 'c.json', to: 'd.json', memory: 'm.json' }]).length, 1);
  assert.deepEqual(collisionFindings([{ from: 'ru.json', to: 'uz.json', memory: 'm.json' }, { from: 'ru.json', to: 'uz2.json', memory: 'm2.json' }]), []);
});

test('the CLI: --write builds offline, --check fails on drift or a missing string, a symlink out is refused', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tilmoch-cli-'));
  const write = (f, v) => { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v)); };
  write('ds.json', { translate: [{ from: 'locales/ru.json', to: 'locales/uz.json', memory: 'scripts/uz/locales.json' }] });
  write('locales/ru.json', { hi: 'Привет', name: 'Good Pass' });
  write('scripts/uz/locales.json', { strings: { Привет: 'Salom' } });
  const run = (mode) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [TOOL, mode, path.join(dir, 'ds.json')], { encoding: 'utf8', stdio: 'pipe', env: { PATH: process.env.PATH } }) };
    } catch (e) {
      return { code: e.status, out: `${e.stdout}${e.stderr}` };
    }
  };
  assert.equal(run('--check').code, 1, 'not built yet');
  assert.equal(run('--write').code, 0);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'locales/uz.json'), 'utf8')), { hi: 'Salom', name: 'Good Pass' });
  assert.equal(run('--check').code, 0);
  write('locales/uz.json', '{}\n');
  assert.match(run('--check').out, /not the build/);
  run('--write');
  write('locales/ru.json', { hi: 'Привет', bye: 'Пока' });
  const missing = run('--check');
  assert.equal(missing.code, 1);
  assert.match(missing.out, /1 strings of locales\/ru\.json have no Uzbek yet/);
  // --translate without a key stops before anything is sent.
  const nokey = run('--translate');
  assert.equal(nokey.code, 1);
  assert.match(nokey.out, /no TILMOCH_API_KEY/);
  // A language folder that is a link out of the repository is never written.
  const out = mkdtempSync(path.join(tmpdir(), 'tilmoch-out-'));
  symlinkSync(out, path.join(dir, 'outside'));
  write('ds.json', { translate: [{ from: 'locales/ru.json', to: 'outside/uz.json', memory: 'scripts/uz/locales.json' }] });
  assert.match(run('--write').out, /leads out of this repository/);
  // «./ru.json» is «ru.json»: the source is never written over.
  write('ds.json', { translate: [{ from: 'locales/ru.json', to: './locales/ru.json', memory: 'scripts/uz/locales.json' }] });
  assert.match(run('--write').out, /same file/);
  assert.equal(run('nothing').code, 2);
});
