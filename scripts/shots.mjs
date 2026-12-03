#!/usr/bin/env node
// Full-page screenshots of the site, one PNG per page × theme × width — what
// the Visual workflow uploads to Argos (argos-ci.com) for a pixel diff against
// main, and what an agent runs locally instead of taking screenshots by hand.
//
//   node scripts/shots.mjs                      → ./.shots (gitignored)
//   node scripts/shots.mjs --out <dir>          another folder
//   node scripts/shots.mjs --only privacy       only the shots whose name has the text
//   node scripts/shots.mjs --base <origin>      a server that already runs (production too)
//   node scripts/shots.mjs --list               the names, nothing rendered
//
// No dependencies: `wrangler pages dev` renders the site from the seed (an
// empty local KV, kept in a temp folder), a headless Chrome is driven over the
// DevTools protocol through Node's own WebSocket (Node 22+).
//
// A shot must not change unless the page did:
//   · the server is asked as `shots.test`, a name mayRefresh() in
//     functions/_lib/products.js does not know — so the edge never fetches the
//     live product cards or the kit's check date, and the page is the seed's;
//   · the build mark in the footer reads «v0.0.0» (it changes every release);
//   · animations and transitions are off, the caret hidden;
//   · lazy pictures are loaded and decoded, the fonts ready, before the shot.
// What stays outside: a note's own page (notes live only in KV), /admin.
//
// Exit 1 when a shot failed. A page wider than its window is reported as a
// warning (the same check an agent used to run by hand after a typography rule).

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'shots.test';
const MAX_HEIGHT = 16000; // Chrome cannot paint a taller picture in one piece
// npx by its full path — the one that ships with the Node running this script —
// not whatever `npx` the PATH finds first (as scripts/kv-lib.mjs does).
const NPX = join(dirname(process.execPath), process.platform === 'win32' ? 'npx.cmd' : 'npx');

// Every Russian page in the light theme at three widths: a phone, the ~700px
// the owner reads at, a desktop. The other themes and languages share the
// stylesheets, so they are sampled: the colour sets on a few pages, the
// English and Uzbek text on one page each. An Argos build counts every
// picture against a monthly quota — add a row here knowingly.
const WIDTHS = [375, 700, 1280];
const RU_PAGES = [
  ['home', '/'],
  ['consulting', '/consulting'],
  ['collaborate', '/collaborate'],
  ['uses', '/uses'],
  ['privacy', '/privacy'],
  ['thanks', '/thanks'],
  ['social-tracker', '/social-tracker'],
  ['tofsdevops', '/tofsdevops'],
  ['notes', '/notes'],
  ['404', '/404'],
];
const SAMPLES = [
  ['home', '/', 'dark', 1280],
  ['home', '/', 'dark', 375],
  ['consulting', '/consulting', 'dark', 1280],
  ['privacy', '/privacy', 'dark', 1280],
  ['notes', '/notes', 'dark', 1280],
  ['home', '/', 'high-contrast', 1280],
  ['en-home', '/en/', 'light', 1280],
  ['en-home', '/en/', 'light', 375],
  ['uz-privacy', '/uz/privacy', 'light', 1280],
  ['uz-privacy', '/uz/privacy', 'light', 375],
];

export function matrix() {
  const shots = [];
  for (const [slug, path] of RU_PAGES) for (const width of WIDTHS) shots.push({ slug, path, theme: 'light', width });
  for (const [slug, path, theme, width] of SAMPLES) shots.push({ slug, path, theme, width });
  // The browser's language: /404 chooses its copy by navigator.language.
  return shots.map((s) => ({ ...s, lang: s.slug.startsWith('en-') ? 'en-US' : 'ru-RU', name: `${s.slug}.${s.theme}.${s.width}` }));
}

function args(argv) {
  const out = { out: join(ROOT, '.shots'), base: null, only: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--out') out.out = resolve(argv[++i]);
    else if (a === '--base') out.base = new URL(argv[++i]).origin;
    else if (a === '--only') out.only = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.on('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

// Every child from the moment it is spawned: a signal that arrives while the
// server is still starting must stop it too (it runs detached, so it would
// outlive this script).
const spawned = new Set();

function stop(child) {
  if (!spawned.delete(child)) return;
  try {
    // The whole group, also when its leader (npx) has gone: wrangler starts workerd.
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
}

function stopAll() {
  for (const child of [...spawned]) stop(child);
}

// → { child, port }. The site as Pages serves it, from the seed.
async function startServer(state) {
  const port = await freePort();
  const child = spawn(
    NPX,
    ['--yes', process.env.WRANGLER || 'wrangler@4', 'pages', 'dev', '.', '--port', String(port), '--ip', '127.0.0.1', '--persist-to', state],
    { cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } },
  );
  spawned.add(child);
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`wrangler pages dev exited (${child.exitCode}):\n${log.slice(-2000)}`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/robots.txt`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return { child, port };
    } catch { /* not up yet */ }
    await sleep(500);
  }
  stop(child);
  throw new Error(`wrangler pages dev did not start in 180 s:\n${log.slice(-2000)}`);
}

function chromePath() {
  const known = [
    process.env.CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = known.find((p) => p && existsSync(p));
  if (!found) throw new Error('no Chrome found — set CHROME to its binary');
  return found;
}

// → { child, ws }: a headless Chrome and the address of its DevTools socket.
async function startChrome(profile, mapHost) {
  const flags = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--disable-gpu',
    '--force-color-profile=srgb',
    // The two flags Argos recommends against text that renders differently run to run.
    '--disable-lcd-text',
    '--font-render-hinting=none',
  ];
  if (mapHost) flags.push(`--host-resolver-rules=MAP ${HOST} 127.0.0.1`);
  // A GitHub runner has no user namespaces for Chrome's sandbox; the pages are our own.
  if (process.env.GITHUB_ACTIONS) flags.push('--no-sandbox');
  const child = spawn(chromePath(), [...flags, 'about:blank'], { detached: true, stdio: 'ignore' });
  spawned.add(child);
  const file = join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Chrome exited (${child.exitCode})`);
    if (existsSync(file)) {
      const [port, path] = readFileSync(file, 'utf8').trim().split('\n');
      if (port && path) return { child, ws: `ws://127.0.0.1:${port}${path}` };
    }
    await sleep(100);
  }
  stop(child);
  throw new Error('Chrome did not open its DevTools port in 30 s');
}

// The DevTools protocol over one socket: send() answers with the result,
// once() waits for an event of a session.
function devtools(url) {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const waiting = [];
    let id = 0;
    const api = {
      send(method, params = {}, sessionId) {
        return new Promise((res, rej) => {
          if (ws.readyState !== WebSocket.OPEN) { rej(new Error(`${method}: the DevTools socket is closed`)); return; }
          const n = ++id;
          pending.set(n, { res, rej, method });
          ws.send(JSON.stringify({ id: n, method, params, sessionId }));
        });
      },
      once(method, sessionId, ms = 30000) {
        return new Promise((res, rej) => {
          const w = { method, sessionId, res };
          const t = setTimeout(() => {
            waiting.splice(waiting.indexOf(w), 1);
            rej(new Error(`no ${method} in ${ms} ms`));
          }, ms);
          w.res = (v) => { clearTimeout(t); res(v); };
          waiting.push(w);
        });
      },
      close() { ws.close(); },
    };
    // Chrome gone mid-command: every command still waiting fails, so the run
    // ends with an error instead of hanging until the job's time limit.
    const drop = (why) => {
      for (const p of pending.values()) p.rej(new Error(`${p.method}: ${why}`));
      pending.clear();
    };
    ws.addEventListener('open', () => ok(api));
    ws.addEventListener('close', () => drop('the DevTools socket closed'));
    ws.addEventListener('error', () => { fail(new Error('DevTools socket error')); drop('DevTools socket error'); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (!p) return;
        if (m.error) p.rej(new Error(`${p.method}: ${m.error.message}`));
        else p.res(m.result);
        return;
      }
      for (let i = waiting.length - 1; i >= 0; i--) {
        const w = waiting[i];
        if (w.method === m.method && w.sessionId === m.sessionId) {
          waiting.splice(i, 1);
          w.res(m.params);
        }
      }
    });
  });
}

// Runs in the page before the shot. → the size of the document.
const PREPARE = `(async () => {
  const style = document.createElement('style');
  style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';
  document.head.appendChild(style);
  for (const a of document.querySelectorAll('.v4-build')) a.textContent = 'v0.0.0';
  const imgs = [...document.images];
  for (const img of imgs) img.loading = 'eager';
  await Promise.all(imgs.map((img) => img.decode().catch(() => null)));
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const d = document.documentElement;
  return JSON.stringify({
    width: d.clientWidth,
    scrollWidth: Math.max(d.scrollWidth, document.body.scrollWidth),
    height: Math.max(d.scrollHeight, document.body.scrollHeight),
    theme: d.getAttribute('data-theme'),
    lang: navigator.language,
    broken: imgs.filter((img) => !img.naturalWidth).map((img) => img.currentSrc || img.src),
  });
})()`;

async function shoot(cdp, base, shot, outDir, userAgent) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => cdp.send(method, params, sessionId);
    await send('Page.enable');
    await send('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: shot.lang });
    await send('Emulation.setDeviceMetricsOverride', { width: shot.width, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-color-scheme', value: shot.theme === 'dark' ? 'dark' : 'light' },
      ],
    });
    // The site's own switch: the inline script in <head> reads this key.
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try { localStorage.setItem('theme-preference', ${JSON.stringify(shot.theme)}); } catch (e) {}`,
    });
    const loaded = cdp.once('Page.loadEventFired', sessionId);
    const nav = await send('Page.navigate', { url: base + shot.path });
    if (nav.errorText) throw new Error(nav.errorText);
    await loaded;
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: PREPARE, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    const page = JSON.parse(result.value);
    if (page.theme !== shot.theme) throw new Error(`the page is in the ${page.theme} theme, not ${shot.theme}`);
    if (page.lang !== shot.lang) throw new Error(`the browser speaks ${page.lang}, not ${shot.lang}`);
    if (page.broken.length) throw new Error(`pictures did not load: ${page.broken.join(', ')}`);
    const height = Math.min(page.height, MAX_HEIGHT);
    const { data } = await send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: shot.width, height, scale: 1 },
    });
    writeFileSync(join(outDir, `${shot.name}.png`), Buffer.from(data, 'base64'));
    return { height, cut: page.height > MAX_HEIGHT, overflow: page.scrollWidth - page.width };
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => null);
  }
}

async function main() {
  const opt = args(process.argv.slice(2));
  let shots = matrix();
  if (opt.only) shots = shots.filter((s) => s.name.includes(opt.only));
  if (opt.list) {
    for (const s of shots) console.log(`${s.name}\t${s.path}`);
    console.log(`${shots.length} shots`);
    return 0;
  }
  if (!shots.length) throw new Error('no shot matches --only');

  const tmp = mkdtempSync(join(tmpdir(), 'shots-'));
  let cdp = null;
  const cleanup = () => {
    try { cdp && cdp.close(); } catch { /* closed */ }
    stopAll();
  };
  const quit = (code) => {
    cleanup();
    rmSync(tmp, { recursive: true, force: true });
    process.exit(code);
  };
  process.on('SIGINT', () => quit(130));
  process.on('SIGTERM', () => quit(143));

  let failed = 0;
  const warnings = [];
  try {
    let base = opt.base;
    if (!base) {
      console.log('→ wrangler pages dev (the seed, an empty KV)');
      const started = await startServer(join(tmp, 'state'));
      base = `http://${HOST}:${started.port}`;
    }
    const launched = await startChrome(join(tmp, 'chrome'), !opt.base);
    cdp = await devtools(launched.ws);
    const { userAgent } = await cdp.send('Browser.getVersion');

    // The folder may be anyone's (`--out .`): nothing in it is deleted but the
    // pictures this run writes — a failed shot must not leave its stale picture
    // for Argos. A run narrowed by --only leaves the other pictures alone.
    mkdirSync(opt.out, { recursive: true });
    for (const s of shots) rmSync(join(opt.out, `${s.name}.png`), { force: true });
    console.log(`→ ${shots.length} shots of ${base} → ${opt.out}`);
    for (const shot of shots) {
      try {
        const r = await shoot(cdp, base, shot, opt.out, userAgent);
        console.log(`  ${shot.name}  ${shot.width}×${r.height}`);
        if (r.cut) warnings.push(`${shot.name}: taller than ${MAX_HEIGHT}px, the shot is cut`);
        if (r.overflow > 0) warnings.push(`${shot.name}: the page is ${r.overflow}px wider than its window`);
      } catch (e) {
        failed++;
        console.error(`  ${shot.name}  FAILED: ${e.message}`);
      }
    }
  } finally {
    cleanup();
    await sleep(300);
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  for (const w of warnings) console.log(`  warning: ${w}`);
  if (failed) {
    console.error(`✗ ${failed} of ${shots.length} shots failed`);
    return 1;
  }
  console.log(`✓ ${shots.length} shots`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (e) => { console.error(`✗ ${e.message}`); process.exit(1); },
  );
}
