// «Ссылки проверены …» under /privacy «Проверенные приложения» (v4.15.0).
// The links of the kit — the download buttons, the audits, the code, the
// alternatives — are checked once a week by a GitHub Action
// (.github/workflows/kit-links.yml → scripts/kit-links.mjs): a broken link
// fails the run, and GitHub e-mails the owner. The page shows the date of the
// last run that passed on `main`: the edge asks GitHub for it at most every six
// hours, after the response, and keeps it in KV (`stats:kit`). A red run does
// not move the date, so the line never vouches for a check that failed.
//
// One request to the GitHub API per refresh: the public runs list of a public
// repo, without a token — or with `GITHUB_API_TOKEN` when the site has that
// secret (5000 requests an hour instead of 60 per address, and Cloudflare's
// addresses are shared). Only an answer with a date makes the record fresh
// (v4.15.1): a refused or empty answer keeps the date the record had, notes why
// (`error`, `triedAt`) and is tried again after the lock (five minutes) —
// v4.15.0 wrote it as fresh, and the first refusal held the old date for six
// hours. With no record at all the page shows the doc's own
// `sections.kit.checked` — the date of the static twin and of /uz/privacy.
import { refreshLater } from './products.js';

export const KIT_KEY = 'stats:kit';
export const KIT_LOCK_KEY = 'stats:kit:lock';
export const KIT_MAX_AGE = 6 * 3600; // seconds: the run is weekly, the date need not be fresher
export const KIT_LOCK_TTL = 300; // seconds
export const KIT_REPO = 'morgunovtech/about-me-page';
export const KIT_WORKFLOW = 'kit-links.yml';
export const KIT_RUNS_URL = `https://api.github.com/repos/${KIT_REPO}/actions/workflows/${KIT_WORKFLOW}/runs?branch=main&status=success&per_page=1`;
const TIMEOUT_MS = 10000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The newest green run on main: { at } — its finish time, ISO — or { error }:
// the HTTP status GitHub answered with, 'no-run' (an answer without a green
// run), 'bad-answer' (not the JSON it should be) or 'network'.
export async function lastGreenRun(fetchImpl = fetch, token = '') {
  let res;
  try {
    const headers = { accept: 'application/vnd.github+json', 'user-agent': 's.morgunov.tech' };
    if (token) headers.authorization = `Bearer ${token}`;
    const init = { headers };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(TIMEOUT_MS);
    res = await fetchImpl(KIT_RUNS_URL, init);
  } catch {
    return { error: 'network' };
  }
  if (!res || !res.ok) return { error: res ? res.status : 'network' };
  try {
    const data = await res.json();
    if (!data || !Array.isArray(data.workflow_runs)) return { error: 'bad-answer' };
    const run = data.workflow_runs[0];
    const at = run && (run.updated_at || run.run_started_at);
    if (!run) return { error: 'no-run' };
    return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? { at } : { error: 'bad-answer' };
  } catch {
    return { error: 'bad-answer' };
  }
}

// → { record, ok }, as loadLiveProducts: ok is false when KV is absent or failed.
export async function loadKitCheck(env) {
  if (!env || !env.CONTENT) return { record: null, ok: false };
  try {
    return { record: await env.CONTENT.get(KIT_KEY, 'json'), ok: true };
  } catch {
    return { record: null, ok: false };
  }
}

// Ask GitHub and write the record. A date makes it fresh; anything else keeps
// the previous `fetchedAt` and `checkedAt` (so the record stays stale and the
// next render after the lock tries again) and says what went wrong.
export async function refreshKitCheck(env, { fetchImpl = fetch, now = Date.now(), prev = null } = {}) {
  const got = await lastGreenRun(fetchImpl, env && env.GITHUB_API_TOKEN);
  const at = new Date(now).toISOString();
  const keep = {};
  if (prev && prev.fetchedAt) keep.fetchedAt = prev.fetchedAt;
  if (prev && prev.checkedAt) keep.checkedAt = prev.checkedAt;
  const record = got.at ? { fetchedAt: at, checkedAt: got.at } : { ...keep, triedAt: at, error: String(got.error) };
  await env.CONTENT.put(KIT_KEY, JSON.stringify(record));
  return record;
}

// A record without a run's date is never fresh, whatever its `fetchedAt`
// (v4.15.0 wrote such records as fresh): until GitHub has given a date, every
// render after the lock asks again.
export function scheduleKitRefresh(ctx, live, { fetchImpl = fetch, now = Date.now() } = {}) {
  const dated = live && live.record && live.record.checkedAt ? live : live && { ...live, record: null };
  return refreshLater(ctx, dated, {
    maxAge: KIT_MAX_AGE, lockKey: KIT_LOCK_KEY, lockTtl: KIT_LOCK_TTL, now,
    run: () => refreshKitCheck(ctx.env, { fetchImpl, now, prev: live.record }),
  });
}

// The day the kit's links were last checked, YYYY-MM-DD: the live record's
// (attached as `_kit` by _middleware.js), else the doc's own `checked`.
export function kitCheckedDay(doc) {
  const live = doc && doc._kit && doc._kit.checkedAt;
  if (typeof live === 'string' && Number.isFinite(Date.parse(live))) return new Date(live).toISOString().slice(0, 10);
  const own = doc && doc.sections && doc.sections.kit && doc.sections.kit.checked;
  return typeof own === 'string' && DAY.test(own) ? own : null;
}
