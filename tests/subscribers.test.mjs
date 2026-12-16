// Local request/response contract with SocialTracker, no external services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onRequestPost as ingest } from '../functions/api/ingest/subscribers.js';
import { counters, renderers, channelItem } from '../functions/_lib/render.js';
import './seed-json.mjs';
const { llmsText } = await import('../functions/_lib/llms.js');

const seed = JSON.parse(readFileSync(new URL('../content.seed.json', import.meta.url), 'utf8'));
const now = Date.now() - 60000;
const date = (day, seconds = 0) => new Date(now - day * 86400000 + seconds * 1000).toISOString();
const key = 'stats:subscribers';
function setup() {
  const store = new Map();
  const env = {
    SOCIALBOT_INGEST_TOKEN: 'local',
    CONTENT: {
      async get(k) { return store.get(k) ?? null; },
      async put(k, v) { store.set(k, k === key ? JSON.parse(v) : v); },
    },
    ASSETS: { fetch: async () => new Response('{total} follows across four platforms. {telegram} {linkedin} {youtube} {instagram}') },
  };
  async function post(body) {
    const request = new Request('https://example.test/api/ingest/subscribers', {
      method: 'POST', headers: { authorization: 'Bearer local' }, body: JSON.stringify(body),
    });
    const res = await ingest({ request, env });
    return { status: res.status, ...await res.json() };
  }
  return { post, env, stored: () => store.get(key) };
}

function packet(counts, updatedAt = date(0), enabled = Object.keys(counts)) {
  const samples = {};
  for (const ch of Object.keys(counts)) {
    samples[ch] = { collectedAt: updatedAt, source: 'auto', state: 'fresh', staleAfterDays: 2 };
  }
  return { schema: 2, enabled, updatedAt, samples, ...counts };
}

test('legacy counts are accepted with age unknown, omissions keep previous observations', async () => {
  const { post } = setup();
  const first = await post({ telegram: 10, youtube: 25, updatedAt: date(5) });
  assert.equal(first.status, 200);
  const next = await post({ linkedin: 5, github: 80, updatedAt: date(4) });
  assert.deepEqual(next.skipped, ['github']);
  assert.equal(next.stored.github, undefined);
  assert.equal(next.stored.telegram, 10);
  assert.equal(next.stored.samples.telegram.collectedAt, null);
  assert.match(counters({ _live: { subscribers: next.stored } }, 'en').note, /measurement date unknown/);
  const old = { telegram: 10, updatedAt: date(60) };
  assert.match(counters({ _live: { subscribers: old } }, 'ru').note, /дата замера неизвестна/);
});

test('invalid values never enter the drop confirmation flow', async () => {
  const { post, stored } = setup();
  const first = await post(packet({ linkedin: 150 }, date(3)));
  for (const bad of [null, null, '0', false, [], '', 0.1, -1, 2 ** 53]) {
    assert.equal((await post({ linkedin: bad, updatedAt: date(2) })).status, 400);
    assert.deepEqual(stored(), first.stored);
  }
  for (const bad of [null, {}, { schema: 9 }, { ...packet({ linkedin: 2 }), samples: {} },
    { ...packet({ linkedin: 2 }), enabled: [] }, { telegram: 5, updatedAt: 'yesterday' }]) {
    assert.equal((await post(bad)).status, 400);
  }
});

test('a duplicate or re-sent sample cannot confirm a drop, a second zero can', async () => {
  const { post, stored } = setup();
  await post(packet({ linkedin: 150 }, date(4)));
  const drop = packet({ linkedin: 0 }, date(3));
  const first = await post(drop);
  assert.deepEqual(first.deferred, ['linkedin']);
  const previous = stored();
  assert.equal((await post(drop)).status, 200);
  assert.equal(stored(), previous);
  const retry = await post({ ...drop, updatedAt: date(2) });
  assert.equal(retry.stored.linkedin, 150);
  assert.equal(retry.stored.samples.linkedin.collectedAt, date(4));
  assert.deepEqual(retry.deferred, ['linkedin']);
  const real = await post(packet({ linkedin: 0 }, date(1)));
  assert.equal(real.stored.linkedin, 0);
  assert.deepEqual(real.accepted, ['linkedin']);
  assert.equal(real.held, undefined);
});

test('a gap, an unsupported platform, a disabled source and a stale delivery have distinct outcomes', async () => {
  const { post, stored } = setup();
  await post(packet({ telegram: 10, linkedin: 5 }, date(4)));
  const enabled = ['telegram', 'linkedin', 'youtube', 'github'];
  const latest = await post(packet({ telegram: 11, github: 80 }, date(2), enabled));
  assert.deepEqual(latest.accepted, ['telegram']);
  assert.deepEqual(latest.missing, ['youtube', 'linkedin']);
  assert.deepEqual(latest.skipped, ['github']);
  assert.equal(latest.stored.linkedin, 5);
  assert.equal(latest.stored.samples.linkedin.collectedAt, date(4));
  const before = stored();
  assert.equal((await post(packet({ telegram: 99 }, date(3)))).status, 409);
  assert.equal(stored(), before);
  const older = packet({ telegram: 12 }, date(1));
  older.samples.telegram.collectedAt = date(5);
  const result = await post(older);
  assert.deepEqual(result.skipped, ['telegram']);
  assert.equal(result.stored.telegram, 11);
  assert.ok(result.disabled.includes('linkedin'));
  const c = counters({ ...seed.home, _live: { subscribers: stored() } }, 'en');
  assert.equal(c.total, '11');
  assert.equal(c.linkedin, undefined);
  assert.match(c.note, /Partial data/);
  const empty = await post(packet({}));
  assert.equal(counters({ ...seed.home, _live: { subscribers: empty.stored } }, 'en').total, '—');
});

test('old data is dated everywhere, including when pushes stop, and recovers', async () => {
  const { post, env } = setup();
  const counts = { telegram: 8, linkedin: 150, instagram: 0, youtube: 11 };
  const data = packet(counts, date(1));
  data.samples.telegram.collectedAt = date(60); // state said fresh when sent
  data.samples.linkedin = { collectedAt: date(5), source: 'manual', state: 'fresh', staleAfterDays: 7 };
  const old = (await post(data)).stored;
  const live = { subscribers: old };
  const home = { ...seed.home, _live: live };
  assert.equal(counters(home, 'ru').total, '169');
  assert.match(renderers.stats(home, 'ru', false), /Telegram — данные за/);
  assert.doesNotMatch(counters(home, 'en').note, /LinkedIn/);
  assert.match(renderers.collabAudience({ ...seed.collaborate, _live: live }, 'en'), /Telegram — as of/);
  assert.ok(channelItem({}, 'en', home).includes(date(60).slice(0, 10)));
  const { text } = await llmsText(env, new Request('https://example.test/llms.txt'));
  assert.match(text, /Telegram — as of/);
  const recovered = await post(packet(counts));
  assert.equal(counters({ ...home, _live: { subscribers: recovered.stored } }, 'ru').note, undefined);
});

test('read or write failure never acknowledges a new packet', async () => {
  const { post, env, stored } = setup();
  await post(packet({ telegram: 5 }, date(2)));
  const before = stored();
  env.CONTENT.put = async () => { throw Error('write'); };
  assert.equal((await post(packet({ telegram: 6 }))).status, 503);
  env.CONTENT.get = async () => { throw Error('read'); };
  env.CONTENT.put = async () => assert.fail('unexpected write');
  assert.equal((await post(packet({ telegram: 7 }))).status, 503);
  assert.equal(stored(), before);
});

test('distinct deliveries within one millisecond retain Python timestamp ordering', async () => {
  const { post, stored } = setup();
  const prefix = date(1).slice(0, 20);
  const older = packet({ telegram: 2, linkedin: 7 }, prefix + '120111Z');
  const newer = packet({ telegram: 2 }, prefix + '120222Z');
  assert.equal((await post(older)).status, 200);
  assert.equal((await post(newer)).status, 200);
  assert.equal(stored().linkedin, undefined);
  assert.equal((await post(older)).status, 409);
  assert.equal((await post(newer)).status, 200);
  assert.equal(stored().updatedAt, newer.updatedAt);
});

test('a reused delivery timestamp cannot acknowledge a different measurement', async () => {
  const { post, stored } = setup();
  const original = packet({ telegram: 13 });
  original.samples.telegram.collectedAt = date(1);
  assert.equal((await post(original)).status, 200);
  const saved = stored();
  for (const change of [{ collectedAt: date(0) }, { source: 'manual' }, { state: 'stale' }]) {
    const changed = structuredClone(original);
    Object.assign(changed.samples.telegram, change);
    assert.equal((await post(changed)).status, 409);
    assert.equal(stored(), saved);
  }
  assert.equal((await post(original)).status, 200);
  assert.equal(stored(), saved);
  const next = packet({ telegram: 13 }, date(0, 1));
  assert.equal((await post(next)).status, 200);
  assert.equal(stored().samples.telegram.collectedAt, next.updatedAt);
});
