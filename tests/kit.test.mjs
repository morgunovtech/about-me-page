// v4.15.0 — the kit's links are checked weekly (scripts/kit-links.mjs, run by
// .github/workflows/kit-links.yml), and /privacy shows the date of the last run
// that passed on main (functions/_lib/kit.js reads it from GitHub, keeps it in KV).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  KIT_KEY, KIT_LOCK_KEY, KIT_WORKFLOW, KIT_RUNS_URL, lastGreenRun, loadKitCheck, refreshKitCheck, scheduleKitRefresh, kitCheckedDay,
} from '../functions/_lib/kit.js';
import { kitLinks, classify, staleAudits, checkLink } from '../scripts/kit-links.mjs';
import { renderers } from '../functions/_lib/render.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const seed = JSON.parse(read('content.seed.json'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const NOW = Date.parse('2026-12-08T10:00:00Z');

function fakeKv(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    m,
    puts: [],
    async get(k, type) { const v = m.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
    async put(k, v, opts) { this.puts.push([k, opts]); m.set(k, v); },
  };
}
const runs = (at) => async (url) => {
  assert.equal(url, KIT_RUNS_URL);
  return new Response(JSON.stringify({ workflow_runs: at ? [{ updated_at: at, run_started_at: at }] : [] }), { status: 200 });
};

test('the workflow is the one the edge asks about: weekly, on main, read-only, the checker as its step', () => {
  const wf = read(`.github/workflows/${KIT_WORKFLOW}`);
  assert.match(wf, /cron: "23 4 \* \* 1"/);
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /permissions:\n {2}contents: read/);
  assert.match(wf, /run: node scripts\/kit-links\.mjs/);
  assert.match(KIT_RUNS_URL, /\/repos\/morgunovtech\/about-me-page\/actions\/workflows\/kit-links\.yml\/runs\?branch=main&status=success&per_page=1$/);
});

test('lastGreenRun: the newest green run on main, or why there is none', async () => {
  assert.deepEqual(await lastGreenRun(runs('2026-12-07T04:30:00Z')), { at: '2026-12-07T04:30:00Z' });
  assert.deepEqual(await lastGreenRun(runs(null)), { error: 'no-run' });
  assert.deepEqual(await lastGreenRun(async () => new Response('rate limited', { status: 403 })), { error: 403 });
  assert.deepEqual(await lastGreenRun(async () => { throw new Error('offline'); }), { error: 'network' });
  assert.deepEqual(await lastGreenRun(async () => new Response('{"workflow_runs":[{"updated_at":"soon"}]}')), { error: 'bad-answer' });
  assert.deepEqual(await lastGreenRun(async () => new Response('<html>')), { error: 'bad-answer' });
  // With the site's GITHUB_API_TOKEN the request is authenticated (5000 an hour); without it, not.
  const seen = [];
  const spy = async (url, init) => { seen.push(init.headers.authorization); return runs('2026-12-07T04:30:00Z')(url); };
  await lastGreenRun(spy, 'ghp_test');
  await lastGreenRun(spy);
  assert.deepEqual(seen, ['Bearer ghp_test', undefined]);
});

test('the record keeps its date when GitHub does not answer, and refreshes after the response, once per lock, on production only', async () => {
  const env = { CONTENT: fakeKv({ [KIT_KEY]: { fetchedAt: '2026-12-01T00:00:00Z', checkedAt: '2026-11-30T04:30:00Z' } }) };
  const live = await loadKitCheck(env);
  assert.equal(live.ok, true);
  // GitHub refuses (v4.15.1): the old date and fetch time stay, so the record stays stale and is
  // tried again after the lock; the record says why. (v4.15.0 moved fetchedAt: six hours of the old date.)
  const kept = await refreshKitCheck(env, { fetchImpl: async () => new Response('', { status: 403 }), now: NOW, prev: live.record });
  assert.deepEqual(kept, { fetchedAt: '2026-12-01T00:00:00Z', checkedAt: '2026-11-30T04:30:00Z', triedAt: new Date(NOW).toISOString(), error: '403' });
  // With the token in the site's env, the request carries it.
  let auth;
  const withToken = { CONTENT: fakeKv(), GITHUB_API_TOKEN: 'ghp_site' };
  const fresh1 = await refreshKitCheck(withToken, { fetchImpl: async (url, init) => { auth = init.headers.authorization; return runs('2026-12-07T04:30:00Z')(url); }, now: NOW });
  assert.equal(auth, 'Bearer ghp_site');
  assert.deepEqual(fresh1, { fetchedAt: new Date(NOW).toISOString(), checkedAt: '2026-12-07T04:30:00Z' });
  // A stale record refreshes after the response, under the lock.
  const waits = [];
  const ctx = { env, request: new Request('https://s.morgunov.tech/privacy'), waitUntil: (p) => waits.push(p) };
  const job = scheduleKitRefresh(ctx, { record: { fetchedAt: '2026-12-01T00:00:00Z' }, ok: true }, { fetchImpl: runs('2026-12-07T04:30:00Z'), now: NOW });
  assert.equal(waits.length, 1);
  assert.equal((await job).checkedAt, '2026-12-07T04:30:00Z');
  assert.ok(env.CONTENT.m.has(KIT_LOCK_KEY));
  assert.deepEqual(env.CONTENT.puts.find(([k]) => k === KIT_LOCK_KEY)[1], { expirationTtl: 300 });
  // Fresh (under six hours), a preview, or a held lock: nothing runs.
  const fresh = { record: { fetchedAt: new Date(NOW - 3600e3).toISOString(), checkedAt: '2026-12-07T04:30:00Z' }, ok: true };
  assert.equal(scheduleKitRefresh(ctx, fresh, { fetchImpl: () => assert.fail('no fetch'), now: NOW }), null);
  const preview = { ...ctx, request: new Request('https://worktree-x.about-me-page-cr2.pages.dev/privacy') };
  assert.equal(scheduleKitRefresh(preview, { record: null, ok: true }, { fetchImpl: () => assert.fail('no fetch'), now: NOW }), null);
  assert.equal(await scheduleKitRefresh(ctx, { record: null, ok: true }, { fetchImpl: () => assert.fail('locked'), now: NOW }), null);
  assert.equal(scheduleKitRefresh(ctx, { record: null, ok: false }, { now: NOW }), null, 'no KV, no refresh');
});

test('a record without a run’s date is never fresh: the next render after the lock asks again (v4.15.1)', async () => {
  // What v4.15.0 wrote in production when GitHub refused: a fetch time and no date.
  const undated = { fetchedAt: new Date(NOW - 60e3).toISOString() };
  const env = { CONTENT: fakeKv({ [KIT_KEY]: undated }) };
  const waits = [];
  const ctx = { env, request: new Request('https://s.morgunov.tech/privacy'), waitUntil: (p) => waits.push(p) };
  const job = scheduleKitRefresh(ctx, { record: undated, ok: true }, { fetchImpl: runs('2026-12-07T04:30:00Z'), now: NOW });
  assert.ok(job, 'refreshes though fetchedAt is a minute old');
  assert.equal((await job).checkedAt, '2026-12-07T04:30:00Z');
  // A dated record a minute old is fresh.
  const dated = { fetchedAt: new Date(NOW - 60e3).toISOString(), checkedAt: '2026-12-07T04:30:00Z' };
  assert.equal(scheduleKitRefresh({ ...ctx, env: { CONTENT: fakeKv() } }, { record: dated, ok: true }, { fetchImpl: () => assert.fail('no fetch'), now: NOW }), null);
  // A failure keeps it undated and stale: tried again once the five-minute lock is gone.
  const env2 = { CONTENT: fakeKv() };
  const ctx2 = { ...ctx, env: env2 };
  const failed = await scheduleKitRefresh(ctx2, { record: null, ok: true }, { fetchImpl: async () => new Response('', { status: 403 }), now: NOW });
  assert.equal(failed.error, '403');
  assert.equal(failed.fetchedAt, undefined);
  assert.equal(await scheduleKitRefresh(ctx2, await loadKitCheck(env2), { fetchImpl: () => assert.fail('locked'), now: NOW + 60e3 }), null, 'the lock holds');
  env2.CONTENT.m.delete(KIT_LOCK_KEY); // the TTL ran out
  assert.equal((await scheduleKitRefresh(ctx2, await loadKitCheck(env2), { fetchImpl: runs('2026-12-07T04:30:00Z'), now: NOW + 400e3 })).checkedAt, '2026-12-07T04:30:00Z');
});

test('/privacy says when the links were checked: the live day, else the doc’s own', () => {
  const doc = clone(seed.privacy);
  assert.equal(doc.sections.kit.checked, '2026-11-25');
  assert.equal(doc.sections.kit.note.ru, 'Ссылки проверены {checked}. Реферальных ссылок здесь нет.');
  assert.equal(kitCheckedDay(doc), '2026-11-25');
  const note = (d, l) => /<p class="v4-terms">(.*?)<\/p>/.exec(renderers.privacyKit(d, l))[1];
  assert.equal(note(doc, 'ru'), 'Ссылки проверены <time datetime="2026-11-25">25 ноября 2026</time>. Реферальных ссылок здесь нет.');
  assert.equal(note(doc, 'en'), 'Links checked on <time datetime="2026-11-25">25 November 2026</time>. No referral links here.');
  doc._kit = { fetchedAt: '2026-12-08T10:00:00Z', checkedAt: '2026-12-07T04:30:00Z' };
  assert.equal(kitCheckedDay(doc), '2026-12-07');
  assert.match(note(doc, 'ru'), /<time datetime="2026-12-07">7 декабря 2026<\/time>/);
  doc._kit = { checkedAt: 'later' };
  assert.equal(kitCheckedDay(doc), '2026-11-25', 'a bad live date falls back');
  // The twin holds the doc's date; the edge attaches the live record on /privacy only.
  assert.match(read('privacy.html'), /Ссылки проверены <time datetime="2026-11-25">25 ноября 2026<\/time>/);
  const mw = read('functions/_middleware.js');
  assert.match(mw, /isPrivacy \? loadKitCheck\(env\) : null/);
  assert.match(mw, /if \(kit\) void scheduleKitRefresh\(context, kit\);/);
  assert.match(mw, /if \(kit && kit\.record\) doc\._kit = kit\.record;/);
});

test('kit-links: every link once, with where it stands; answers sorted into ok, blocked, broken, retry', () => {
  const links = kitLinks(seed.privacy);
  assert.ok(links.length >= 40, `${links.length} links`);
  assert.equal(new Set(links.map((l) => l.href)).size, links.length, 'each link once');
  assert.ok(links.every((l) => l.href.startsWith('https://') && l.where.length >= 1));
  assert.ok(links.some((l) => l.where.includes('Signal · site')));
  for (const [s, v] of [[200, 'ok'], [204, 'ok'], [401, 'blocked'], [403, 'blocked'], [429, 'blocked'], [404, 'broken'], [410, 'broken'], [500, 'retry'], [503, 'retry'], [null, 'retry']]) {
    assert.equal(classify(s), v, String(s));
  }
});

test('kit-links: HEAD refused → GET; a 5xx is tried three times before it counts as broken', async () => {
  const seen = [];
  const site = (answers) => async (href, init) => { seen.push(init.method); return new Response(null, { status: answers.shift() }); };
  const nowait = async () => {};
  assert.equal((await checkLink({ href: 'https://x.test/', where: ['A'] }, { fetchImpl: site([405, 200]), wait: nowait })).verdict, 'ok');
  assert.deepEqual(seen, ['HEAD', 'GET']);
  assert.equal((await checkLink({ href: 'https://x.test/', where: ['A'] }, { fetchImpl: site([404, 404]), wait: nowait })).verdict, 'broken');
  assert.equal((await checkLink({ href: 'https://x.test/', where: ['A'] }, { fetchImpl: site([403, 403]), wait: nowait })).verdict, 'blocked');
  const flaky = await checkLink({ href: 'https://x.test/', where: ['A'] }, { fetchImpl: site([503, 503, 500, 500, 200]), wait: nowait });
  assert.equal(flaky.verdict, 'ok', 'the third try answered');
  const down = await checkLink({ href: 'https://x.test/', where: ['A'] }, { fetchImpl: async () => { throw new Error('ENOTFOUND'); }, wait: nowait });
  assert.deepEqual([down.verdict, down.status], ['broken', null]);
});

test('kit-links: an app whose latest audit is older than three years is named (a warning, not a failure)', () => {
  const old = staleAudits(seed.privacy, 2026).map((a) => `${a.app} ${a.year}`);
  assert.ok(old.includes('Cryptomator 2017'));
  assert.ok(!old.some((a) => a.startsWith('Signal ')), 'Signal’s latest audit is 2025');
  assert.deepEqual(staleAudits(seed.privacy, 2026, 100), []);
});

test('the editor: a card with a repo takes its version and description from GitHub — no leaf to type into', () => {
  const edit = renderers.products(seed.home, 'ru', true);
  assert.doesNotMatch(edit, /data-cms-text="sections\.products\.items\.\d\.(desc|version)"/);
  assert.match(edit, /data-cms-text="sections\.products\.items\.0\.name"/);
  assert.equal((edit.match(/title="Из GitHub: правится в README и CHANGELOG репозитория"/g) || []).length, 2 * seed.home.sections.products.items.length);
  assert.doesNotMatch(renderers.products(seed.home, 'ru', false), /title="Из GitHub/);
  // A card without a repo stays editable.
  const own = clone(seed.home);
  delete own.sections.products.items[0].repo;
  assert.match(renderers.products(own, 'ru', true), /data-cms-text="sections\.products\.items\.0\.desc"/);
});
