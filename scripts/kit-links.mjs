#!/usr/bin/env node
// Checks every link of /privacy «Проверенные приложения» (v4.15.0): the
// download button, the audits, the code and the alternatives of every app in
// content.seed.json (/privacy has no KV doc — CLAUDE.md: change it in the seed).
// Run weekly by .github/workflows/kit-links.yml; the page shows the date of the
// last run that passed on main (functions/_lib/kit.js).
//
//   node scripts/kit-links.mjs    # exit 1 when a link is broken
//
// A link is
// - ok      when it answers 2xx after redirects (HEAD, then GET when HEAD is refused);
// - blocked when the site answers 401 / 403 / 429 — a wall against robots
//   (gitlab.torproject.org), not a missing page: a warning, not a failure;
// - broken  when it answers another 4xx, or a 5xx / no answer three times in a row.
// An app whose latest audit is older than AUDIT_YEARS gets a warning too: the
// list promises audits, and an old one is worth a look (not a failure).
// In GitHub Actions the problems are annotations and the run's summary is a table.
// Zero dependencies (Node's fetch).
import { readFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { latestAudit } from '../functions/_lib/render.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const AUDIT_YEARS = 3;
const UA = 'Mozilla/5.0 (compatible; morgunov.tech link check; +https://s.morgunov.tech/privacy)';
const TIMEOUT_MS = 20000;
const TRIES = 3;
const BLOCKED = new Set([401, 403, 429]);

const hrefOf = (h) => (h && typeof h === 'object' ? h.ru || h.en : h);

// Every link of the kit once: [{ href, where: ['Signal · сайт', …] }].
export function kitLinks(doc) {
  const kit = (doc && doc.sections && doc.sections.kit) || {};
  const map = new Map();
  const add = (app, what, h) => {
    const href = hrefOf(h);
    if (typeof href !== 'string' || !/^https:\/\//.test(href)) return;
    if (!map.has(href)) map.set(href, []);
    map.get(href).push(`${app} · ${what}`);
  };
  for (const g of kit.groups || []) {
    for (const it of g.items || []) {
      if (it.cta) add(it.name, 'site', it.cta.href);
      for (const a of it.audits || []) add(it.name, 'audit', a.href);
      if (it.source) add(it.name, 'code', it.source.href);
      for (const a of it.alternatives || []) add(it.name, 'alternative', a.href);
    }
  }
  return [...map].map(([href, where]) => ({ href, where }));
}

// What an answer says about a link: 'ok' | 'blocked' | 'broken' | 'retry'.
export function classify(status) {
  if (typeof status !== 'number') return 'retry'; // no answer: network, DNS, timeout
  if (status >= 200 && status < 300) return 'ok';
  if (BLOCKED.has(status)) return 'blocked';
  if (status >= 500) return 'retry';
  return 'broken';
}

// Apps whose newest audit is older than `years` before `year`: [{ app, year }].
export function staleAudits(doc, year = new Date().getUTCFullYear(), years = AUDIT_YEARS) {
  const kit = (doc && doc.sections && doc.sections.kit) || {};
  const out = [];
  for (const g of kit.groups || []) {
    for (const it of g.items || []) {
      const a = latestAudit(it.audits);
      if (!a) continue;
      const ys = String((a.label && (a.label.en || a.label.ru)) || a.label || '').match(/\b(?:19|20)\d{2}\b/g) || [];
      const y = ys.length ? Math.max(...ys.map(Number)) : null;
      if (y && year - y > years) out.push({ app: it.name, year: y });
    }
  }
  return out;
}

async function answer(href, fetchImpl) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetchImpl(href, { method, redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/pdf,*/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.body && typeof res.body.cancel === 'function') await res.body.cancel().catch(() => {});
      // Some servers refuse HEAD (405, 403, 404) and serve GET: only GET's answer counts then.
      if (res.ok || method === 'GET') return res.status;
    } catch {
      if (method === 'GET') return null;
    }
  }
  return null;
}

// → { href, where, status, verdict } with the retries of a 5xx or no answer.
export async function checkLink(link, { fetchImpl = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let status = null;
  let verdict = 'retry';
  for (let i = 0; i < TRIES; i++) {
    if (i) await wait(5000 * i);
    status = await answer(link.href, fetchImpl);
    verdict = classify(status);
    if (verdict !== 'retry') break;
  }
  return { ...link, status, verdict: verdict === 'retry' ? 'broken' : verdict };
}

async function main() {
  const seed = JSON.parse(readFileSync(resolve(ROOT, 'content.seed.json'), 'utf8'));
  const doc = seed.privacy;
  const links = kitLinks(doc);
  const results = [];
  // Eight at a time: quick, and no host sees a burst.
  for (let i = 0; i < links.length; i += 8) results.push(...(await Promise.all(links.slice(i, i + 8).map((l) => checkLink(l)))));
  const broken = results.filter((r) => r.verdict === 'broken');
  const blocked = results.filter((r) => r.verdict === 'blocked');
  const old = staleAudits(doc);
  const gha = !!process.env.GITHUB_ACTIONS;
  const say = (kind, title, msg) => console.log(gha ? `::${kind} title=${title}::${msg}` : `${kind.toUpperCase()}  ${title}: ${msg}`);
  for (const r of broken) say('error', 'Broken link', `${r.where.join(', ')} — ${r.href} (${r.status ?? 'no answer'})`);
  for (const r of blocked) say('warning', 'Blocked for robots', `${r.where.join(', ')} — ${r.href} (${r.status}); check it in a browser`);
  for (const a of old) say('warning', 'Old audit', `${a.app}: the latest published audit is from ${a.year}`);
  const line = `${results.length} links: ${results.length - broken.length - blocked.length} ok, ${blocked.length} blocked for robots, ${broken.length} broken; ${old.length} app(s) with an audit older than ${AUDIT_YEARS} years`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = [...broken, ...blocked].map((r) => `| ${r.verdict} | ${r.status ?? '—'} | ${r.where.join(', ')} | ${r.href} |`);
    const audits = old.map((a) => `- ${a.app}: latest audit ${a.year}`);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### Kit links`, '', line, '', ...(rows.length ? ['| verdict | status | where | link |', '|---|---|---|---|', ...rows, ''] : []), ...audits, ''].join('\n'));
  }
  process.exit(broken.length ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
