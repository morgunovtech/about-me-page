#!/usr/bin/env node
/**
 * shots.mjs — full-page screenshots of a service's pages, one PNG per page × theme × width.
 * A file of the family kit (https://s.morgunov.tech/kit/v1/shots.mjs): a service lists it in its
 * `ds.json` (→ `scripts/shots.mjs`), so the tool arrives and is renewed the way the stylesheets
 * are. The pictures are what a workflow uploads for a pixel comparison with the main branch
 * (Argos, argos-ci.com), and what an agent looks at instead of taking screenshots by hand.
 *
 *   node scripts/shots.mjs [manifest]           → ./.shots (keep it out of git)
 *   node scripts/shots.mjs --out <dir>          another folder
 *   node scripts/shots.mjs --only home.dark     only the shots whose name has the text
 *   node scripts/shots.mjs --base <origin>      a server that already runs (production too)
 *   node scripts/shots.mjs --list               the names, nothing rendered
 *
 * The `shots` key of the manifest says what is shot (a path is written from the manifest's
 * folder, the repo root):
 *
 *   serve    the folder `wrangler pages dev` serves, with the repo's functions/ — the pages as
 *            Cloudflare Pages answers them. Default: the manifest's `root`.
 *   pages    [{ name, path, widths?, themes?, lang? }] — a page is shot in each of its themes at
 *            each of its widths, as <name>.<theme>.<width>.png. A page may stand in several rows
 *            (light at every width in one, dark at 1280 in another); a picture named twice is an
 *            error.
 *   widths   the widths of a row that names none. Default 375, 700, 1280.
 *   themes   the themes of a row that names none. Default light.
 *   lang     the browser's language for a row that names none (a 404 page chooses its copy by
 *            navigator.language). Default ru-RU: the family's `/` is Russian.
 *   ready    a static file the server answers once it is up. Default /robots.txt — not a page:
 *            the probe comes by the loopback address, and a page may render differently for it.
 *   hide     selectors made invisible before the shot: what a page shows differently run to run
 *            (the reader's own address, a clock). They keep their box, so the layout stays.
 *   block    URL patterns Chrome refuses (`*` is the wildcard): a request whose answer is not the
 *            repo's — the page is then shot as it looks without that answer.
 *   wait     milliseconds a page is left alone after its load event: a page that goes on drawing
 *            (a dictionary it fetches, a probe with a time limit). Default 0.
 *   host     the name the pages are asked by. Default shots.test (below). `localhost` for a page
 *            that needs a secure context to draw at all (crypto.subtle).
 *
 * No dependencies: the server is `npx wrangler@4 pages dev` (an empty local state in a temp
 * folder; WRANGLER names another version), the browser is the machine's Chrome (CHROME names its
 * binary), headless, driven over the DevTools protocol through Node's own WebSocket. Node >= 22.
 *
 * A shot must not change unless the page did:
 *   · the pages are asked as `shots.test` — a name that is neither production nor localhost, so
 *     code that asks «is this the live site» or «is this my own machine» answers no both times.
 *     Not a secure context: a page registers no service worker there, so no shot is served from
 *     a cache an earlier shot filled;
 *   · the build mark of the footer (`a.v4-build`) reads «v0.0.0» — it changes every release;
 *   · the theme is the family's own switch, `theme-preference` in localStorage, and the shot
 *     fails when the page did not take it;
 *   · animations and transitions are off, the caret hidden;
 *   · lazy pictures are loaded and decoded, the fonts ready, before the shot; a picture that did
 *     not load fails the shot.
 *
 * Exit 1 when a shot failed. A page wider than its window is a warning. The pure functions and
 * the DevTools client are exported for about-me-page tests/shots.test.mjs and for a caller that
 * keeps its list in code (`main(argv, { root, config })`); the CLI runs only when the file is
 * executed.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The name the pages are asked by unless the config names another; Chrome is told it is this machine. */
export const HOST = 'shots.test';
/** Chrome cannot paint a taller picture in one piece. */
export const MAX_HEIGHT = 16000;
export const THEMES = ['light', 'dark', 'high-contrast'];
export const WIDTHS = [375, 700, 1280];
const LANG = 'ru-RU';
const READY = '/robots.txt';

// npx by its full path — the one that ships with the Node running this script — not whatever
// `npx` the PATH finds first.
const NPX = path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'npx.cmd' : 'npx');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The list of shots a `shots` config asks for: `[{ name, page, path, theme, width, lang }]`,
 * in the order of the rows. Throws on a row it cannot read and on a picture named twice.
 * @param {{ pages?: Array<{ name: string, path: string, widths?: number[], themes?: string[], lang?: string }>,
 *   widths?: number[], themes?: string[], lang?: string }} config
 */
export function expand(config) {
  const rows = config?.pages;
  if (!Array.isArray(rows) || !rows.length) throw new Error('shots: "pages" lists no page');
  const shots = [];
  const seen = new Set();
  for (const row of rows) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.name ?? '')) throw new Error(`shots: a page's name is lowercase letters, digits and hyphens, not ${JSON.stringify(row.name)}`);
    if (typeof row.path !== 'string' || !row.path.startsWith('/')) throw new Error(`shots: the path of ${row.name} starts with "/", not ${JSON.stringify(row.path)}`);
    const themes = row.themes ?? config.themes ?? ['light'];
    const widths = row.widths ?? config.widths ?? WIDTHS;
    const lang = row.lang ?? config.lang ?? LANG;
    if (!Array.isArray(themes) || !themes.length || !Array.isArray(widths) || !widths.length) throw new Error(`shots: ${row.name} has no theme or no width`);
    for (const theme of themes) {
      if (!THEMES.includes(theme)) throw new Error(`shots: ${row.name} names the theme ${JSON.stringify(theme)}; the themes are ${THEMES.join(', ')}`);
      for (const width of widths) {
        if (!Number.isInteger(width) || width < 240 || width > 3840) throw new Error(`shots: ${row.name} names the width ${JSON.stringify(width)}; a width is 240 to 3840`);
        const name = `${row.name}.${theme}.${width}`;
        if (seen.has(name)) throw new Error(`shots: ${name} is listed twice`);
        seen.add(name);
        shots.push({ name, page: row.name, path: row.path, theme, width, lang });
      }
    }
  }
  return shots;
}

/**
 * The command line: `{ out, base, only, list, manifest }`. `out` is null when not given.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const opt = { out: null, base: null, only: null, list: false, manifest: null };
  const value = (i, flag) => {
    if (argv[i] === undefined || argv[i].startsWith('--')) throw new Error(`${flag} needs a value`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') opt.list = true;
    else if (a === '--out') opt.out = path.resolve(value(++i, a));
    else if (a === '--base') opt.base = new URL(value(++i, a)).origin;
    else if (a === '--only') opt.only = value(++i, a);
    else if (a.startsWith('--')) throw new Error(`unknown argument: ${a}`);
    else if (opt.manifest) throw new Error(`one manifest, not two: ${opt.manifest}, ${a}`);
    else opt.manifest = a;
  }
  return opt;
}

/**
 * What `npx` is given to serve the pages: the folder as Pages serves it, on this machine only,
 * its state (KV, cache) in a folder of this run.
 * @param {string} dir @param {number} port @param {string} state @param {string} [wrangler]
 */
export function serveArgs(dir, port, state, wrangler = 'wrangler@4') {
  return ['--yes', wrangler, 'pages', 'dev', dir, '--port', String(port), '--ip', '127.0.0.1', '--persist-to', state];
}

/**
 * Chrome's flags. `host`: the name the pages are asked by, which is this machine. `ci`: a GitHub
 * runner has no user namespaces for Chrome's sandbox; the pages are our own.
 * @param {{ profile: string, host?: string | null, ci?: boolean }} o
 */
export function chromeFlags({ profile, host = null, ci = false }) {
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
    // On macOS Chrome keeps a clone of itself in /private/var/folders for every run and leaves it
    // there when it is stopped by a signal, as stop() does.
    '--disable-features=MacAppCodeSignClone',
  ];
  if (host) flags.push(`--host-resolver-rules=MAP ${host} 127.0.0.1`);
  if (ci) flags.push('--no-sandbox');
  return flags;
}

/**
 * The expression a page evaluates before its shot. → JSON: the size of the document, the theme
 * and the language the page ended up with, the pictures that did not load.
 * @param {string[]} [hide] selectors made invisible
 */
export function prepareSource(hide = []) {
  const still = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';
  const hidden = hide.length ? `${hide.join(',')}{visibility:hidden!important}` : '';
  return `(async () => {
  const style = document.createElement('style');
  style.textContent = ${JSON.stringify(still + hidden)};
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
}

/** The name the pages are asked by: a bare host name, no port, no scheme. @param {{ host?: string }} config */
export function hostOf(config) {
  const host = config?.host ?? HOST;
  if (typeof host !== 'string' || !/^[a-z0-9]+([.-][a-z0-9]+)*$/.test(host)) throw new Error(`shots: "host" is a host name, not ${JSON.stringify(host)}`);
  return host;
}

/** How long a page is left alone after its load event, ms. @param {{ wait?: number }} config */
export function waitOf(config) {
  const wait = config?.wait ?? 0;
  if (!Number.isInteger(wait) || wait < 0 || wait > 10000) throw new Error(`shots: "wait" is 0 to 10000 ms, not ${JSON.stringify(wait)}`);
  return wait;
}

/** A list of strings of the config (`hide`, `block`), empty when absent. @param {object} config @param {string} key */
export function listOf(config, key) {
  const list = config?.[key] ?? [];
  if (!Array.isArray(list) || list.some((v) => typeof v !== 'string' || !v.trim())) throw new Error(`shots: "${key}" is a list of strings, not ${JSON.stringify(list)}`);
  return list;
}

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

// Every child from the moment it is spawned: a signal that arrives while the server is still
// starting must stop it too (it runs detached, so it would outlive this script).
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

// → { child, port }. The pages as Pages serves them.
async function startServer(root, dir, state, ready) {
  const port = await freePort();
  const child = spawn(
    NPX,
    serveArgs(dir, port, state, process.env.WRANGLER || undefined),
    { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } },
  );
  spawned.add(child);
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`wrangler pages dev exited (${child.exitCode}):\n${log.slice(-2000)}`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}${ready}`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return { child, port };
    } catch { /* not up yet */ }
    await sleep(500);
  }
  stop(child);
  throw new Error(`wrangler pages dev did not answer ${ready} in 180 s:\n${log.slice(-2000)}`);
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
async function startChrome(profile, host) {
  const flags = chromeFlags({ profile, host, ci: Boolean(process.env.GITHUB_ACTIONS) });
  const child = spawn(chromePath(), [...flags, 'about:blank'], { detached: true, stdio: 'ignore' });
  spawned.add(child);
  const file = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Chrome exited (${child.exitCode})`);
    if (existsSync(file)) {
      const [port, wsPath] = readFileSync(file, 'utf8').trim().split('\n');
      if (port && wsPath) return { child, ws: `ws://127.0.0.1:${port}${wsPath}` };
    }
    await sleep(100);
  }
  stop(child);
  throw new Error('Chrome did not open its DevTools port in 30 s');
}

// The DevTools protocol over one socket: send() answers with the result, once() waits for an
// event of a session. Each waits `ms` at most: a browser that keeps the socket open but stops
// answering fails the run with the command's name instead of hanging it until the job's limit.
export function devtools(url, ms = 30000) {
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
          const t = setTimeout(() => {
            pending.delete(n);
            rej(new Error(`${method}: no answer in ${ms} ms`));
          }, ms);
          pending.set(n, {
            res: (v) => { clearTimeout(t); res(v); },
            rej: (e) => { clearTimeout(t); rej(e); },
            method,
          });
          ws.send(JSON.stringify({ id: n, method, params, sessionId }));
        });
      },
      once(method, sessionId, wait = ms) {
        return new Promise((res, rej) => {
          const w = { method, sessionId, res };
          const t = setTimeout(() => {
            waiting.splice(waiting.indexOf(w), 1);
            rej(new Error(`no ${method} in ${wait} ms`));
          }, wait);
          w.res = (v) => { clearTimeout(t); res(v); };
          waiting.push(w);
        });
      },
      close() { ws.close(); },
    };
    // Chrome gone mid-command: every command still waiting fails, so the run ends with an error
    // instead of hanging until the job's time limit.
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

async function shoot(cdp, base, shot, outDir, { userAgent, prepare, block, wait }) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => cdp.send(method, params, sessionId);
    await send('Page.enable');
    if (block.length) {
      await send('Network.enable');
      await send('Network.setBlockedURLs', { urls: block });
    }
    await send('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: shot.lang });
    await send('Emulation.setDeviceMetricsOverride', { width: shot.width, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-color-scheme', value: shot.theme === 'dark' ? 'dark' : 'light' },
      ],
    });
    // The family's own switch: theme-init.js in <head> reads this key.
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try { localStorage.setItem('theme-preference', ${JSON.stringify(shot.theme)}); } catch (e) {}`,
    });
    const loaded = cdp.once('Page.loadEventFired', sessionId);
    const nav = await send('Page.navigate', { url: base + shot.path });
    if (nav.errorText) throw new Error(nav.errorText);
    await loaded;
    if (wait) await sleep(wait);
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: prepare, awaitPromise: true, returnByValue: true });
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
    writeFileSync(path.join(outDir, `${shot.name}.png`), Buffer.from(data, 'base64'));
    return { height, cut: page.height > MAX_HEIGHT, overflow: page.scrollWidth - page.width };
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => null);
  }
}

/**
 * Takes the shots. → the exit code. `given` is for a caller that keeps its list in code:
 * `{ root, config }` in place of the manifest.
 * @param {string[]} argv
 * @param {{ root?: string, config?: object }} [given]
 */
export async function main(argv, given = {}) {
  const opt = parseArgs(argv);
  let { root, config } = given;
  if (!config) {
    const file = path.resolve(opt.manifest ?? 'ds.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    if (!manifest.shots) throw new Error(`${file} has no "shots" key: nothing to shoot`);
    root = path.dirname(file);
    config = { serve: manifest.root, ...manifest.shots };
  }
  const out = opt.out ?? path.join(root, '.shots');
  let shots = expand(config);
  hostOf(config);
  waitOf(config);
  listOf(config, 'hide');
  listOf(config, 'block');
  if (opt.only) shots = shots.filter((s) => s.name.includes(opt.only));
  if (opt.list) {
    for (const s of shots) console.log(`${s.name}\t${s.path}`);
    console.log(`${shots.length} shots`);
    return 0;
  }
  if (!shots.length) throw new Error('no shot matches --only');

  const tmp = mkdtempSync(path.join(tmpdir(), 'shots-'));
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
    const host = hostOf(config);
    if (!base) {
      const dir = config.serve ?? '.';
      console.log(`→ wrangler pages dev ${dir} (an empty local state)`);
      const started = await startServer(root, dir, path.join(tmp, 'state'), config.ready ?? READY);
      base = `http://${host}:${started.port}`;
    }
    const launched = await startChrome(path.join(tmp, 'chrome'), opt.base ? null : host);
    cdp = await devtools(launched.ws);
    const { userAgent } = await cdp.send('Browser.getVersion');
    const how = { userAgent, prepare: prepareSource(listOf(config, 'hide')), block: listOf(config, 'block'), wait: waitOf(config) };

    // The folder may be anyone's (`--out .`): nothing in it is deleted but the pictures this
    // run writes — a failed shot must not leave its stale picture for the comparison. A run
    // narrowed by --only leaves the other pictures alone.
    mkdirSync(out, { recursive: true });
    for (const s of shots) rmSync(path.join(out, `${s.name}.png`), { force: true });
    console.log(`→ ${shots.length} shots of ${base} → ${out}`);
    for (const shot of shots) {
      try {
        const r = await shoot(cdp, base, shot, out, how);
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

// Run from the command line? Real paths on both sides: Node resolves symlinks in import.meta.url,
// not in argv[1] (about-me-page#168). No argv[1] throws, and that is «no».
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };

if (isMain()) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => { console.error(`✗ ${e instanceof Error ? e.message : e}`); process.exit(1); },
  );
}
