// The editor's AI helpers (functions/_lib/ai.js, admin/api/translate.js, admin/api/proofread.js):
// an answer cut by the token limit is an error, never a text to save; the limit follows the
// length of the text; a placeholder of any name survives (v4.25.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callClaude, answerTokens, PLACEHOLDER_RULE } from '../functions/_lib/ai.js';
import { onRequestPost as translate } from '../functions/admin/api/translate.js';
import { onRequestPost as proofread } from '../functions/admin/api/proofread.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

// An Anthropic that answers what the test says and records what it was asked.
function withAnthropic(answer, run) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
    const { status = 200, ...data } = typeof answer === 'function' ? answer(calls.length) : answer;
    return new Response(JSON.stringify(data), { status });
  };
  return Promise.resolve(run(calls)).finally(() => {
    globalThis.fetch = real;
  });
}

const env = { ANTHROPIC_API_KEY: 'test-key' };
const post = (path, body) =>
  new Request('https://s.morgunov.tech/admin/api/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify(body),
  });

test('callClaude: the text blocks joined; an answer cut at max_tokens is an error', async () => {
  await withAnthropic(
    { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: ' Hello' }, { type: 'text', text: ', world ' }] },
    async (calls) => {
      assert.equal(await callClaude(env, { system: 's', user: 'u' }), 'Hello, world');
      assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
      assert.equal(calls[0].body.max_tokens, 1024);
      assert.equal(calls[0].headers['x-api-key'], 'test-key');
    },
  );
  await withAnthropic({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Half of the' }] }, async () => {
    await assert.rejects(callClaude(env, { system: 's', user: 'u' }), /обрезан/);
  });
  await withAnthropic({ status: 529, error: { message: 'Overloaded' } }, async () => {
    await assert.rejects(callClaude(env, { system: 's', user: 'u' }), /Overloaded/);
  });
});

test('answerTokens: grows with the text, never under the floor, never over the cap', () => {
  assert.equal(answerTokens(''), 1024);
  assert.equal(answerTokens('я'.repeat(100)), 1074);
  assert.equal(answerTokens('я'.repeat(100), 1500), 1550);
  assert.equal(answerTokens('я'.repeat(8000)), 5024);
  assert.equal(answerTokens('я'.repeat(100000)), 16000);
});

test('/admin/api/translate: a long text gets a limit of its size; a cut answer is 502, not a translation', async () => {
  const long = 'Заметка о том, как устроен сайт. '.repeat(300);
  await withAnthropic({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'A note.' }] }, async (calls) => {
    const res = await translate({ request: post('translate', { text: long }), env });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { translation: 'A note.' });
    assert.equal(calls[0].body.max_tokens, answerTokens(long));
    assert.ok(calls[0].body.max_tokens > 1024 + long.length / 4, 'room for the whole translation');
    assert.ok(calls[0].body.system.includes(PLACEHOLDER_RULE));
  });
  await withAnthropic({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'A note about how the' }] }, async () => {
    const res = await translate({ request: post('translate', { text: long }), env });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.translation, undefined, 'the editor saves a translation only when there is no error');
    assert.match(body.error, /обрезан/);
  });
  // Without the header of a same-origin request nothing is asked.
  await withAnthropic({ stop_reason: 'end_turn', content: [] }, async (calls) => {
    const foreign = new Request('https://s.morgunov.tech/admin/api/translate', { method: 'POST', headers: { origin: 'https://example.com' }, body: '{}' });
    assert.equal((await translate({ request: foreign, env })).status, 403);
    assert.equal(calls.length, 0);
  });
});

test('/admin/api/proofread: the same rule and limit; a cut answer is 502', async () => {
  const text = 'Текст с ошибкой. '.repeat(400);
  await withAnthropic({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ corrected: 'Текст.', notes: ['a'] }) }] }, async (calls) => {
    const res = await proofread({ request: post('proofread', { text, lang: 'ru' }), env });
    assert.deepEqual(await res.json(), { corrected: 'Текст.', notes: ['a'] });
    assert.equal(calls[0].body.max_tokens, answerTokens(text, 1500));
    assert.ok(calls[0].body.system.includes(PLACEHOLDER_RULE));
  });
  await withAnthropic({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"corrected": "Текст' }] }, async () => {
    assert.equal((await proofread({ request: post('proofread', { text, lang: 'ru' }), env })).status, 502);
  });
});

test('placeholders: the prompts and the editor guard name a pattern, not a list of four', () => {
  assert.match(PLACEHOLDER_RULE, /lowercase word in curly braces/);
  for (const f of ['functions/admin/api/translate.js', 'functions/admin/api/proofread.js', 'admin-app.js']) {
    assert.doesNotMatch(read(f), /telegram\|linkedin\|youtube\|total|\{telegram\}, \{linkedin\}, \{youtube\}, \{total\}/, f);
  }
  // The guard the editor applies before it keeps a translation: every {word} of the Russian
  // text is in the English one, the same number of times.
  const guard = read('admin-app.js').match(/const tokens = \(t\) => String\(t \|\| ''\)\.match\((\/.+?\/g)\)/);
  assert.ok(guard, 'the guard of syncEn');
  const pattern = new RegExp(guard[1].slice(1, -2), 'g');
  const tokens = (t) => String(t).match(pattern) || [];
  assert.deepEqual(tokens('В IT {years} лет, с {since}; сборка {build}, {live} живых, {telegram} в Telegram'), ['{years}', '{since}', '{build}', '{live}', '{telegram}']);
  assert.deepEqual(tokens('no braces, {Not} one, { spaced }, {}'), []);
});
