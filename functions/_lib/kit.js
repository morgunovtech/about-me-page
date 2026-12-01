// «Ссылки проверены …» under /privacy «Проверенные приложения» (v4.15.0).
// The links of the kit — the download buttons, the audits, the code, the
// alternatives — are checked once a week by a GitHub Action
// (.github/workflows/kit-links.yml → scripts/kit-links.mjs): a broken link
// fails the run, and GitHub e-mails the owner. The page shows the date of the
// last run that passed on `main`: the edge asks GitHub for it at most every six
// hours, after the response, and keeps it in KV (`stats:kit`). A red run does
// not move the date, so the line never vouches for a check that failed.
//
// One request to the GitHub API per refresh, no token: the public runs list of
// a public repo. When GitHub does not answer (rate limit, outage), the record
// keeps the date it had; with no record at all the page shows the doc's own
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

// The finish time of the newest green run on main, as an ISO string, or null.
export async function lastGreenRun(fetchImpl = fetch) {
  try {
    const init = { headers: { accept: 'application/vnd.github+json', 'user-agent': 's.morgunov.tech' } };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetchImpl(KIT_RUNS_URL, init);
    if (!res || !res.ok) return null;
    const data = await res.json();
    const run = data && Array.isArray(data.workflow_runs) ? data.workflow_runs[0] : null;
    const at = run && (run.updated_at || run.run_started_at);
    return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null;
  } catch {
    return null;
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

// Ask GitHub and write the record; an answer without a run keeps the old date.
export async function refreshKitCheck(env, { fetchImpl = fetch, now = Date.now(), prev = null } = {}) {
  const got = await lastGreenRun(fetchImpl);
  const checkedAt = got || (prev && prev.checkedAt) || null;
  const record = { fetchedAt: new Date(now).toISOString(), ...(checkedAt ? { checkedAt } : {}) };
  await env.CONTENT.put(KIT_KEY, JSON.stringify(record));
  return record;
}

export function scheduleKitRefresh(ctx, live, { fetchImpl = fetch, now = Date.now() } = {}) {
  return refreshLater(ctx, live, {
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
