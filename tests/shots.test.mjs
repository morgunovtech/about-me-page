// kit/v1/shots.mjs — the screenshots of a service's pages — and scripts/shots.mjs, the site's
// own list for it. The services take the kit file from here, so its tests live here. The
// rendering itself needs wrangler and Chrome and runs in the Visual workflow (of the site and of
// every service); here the list, the command lines and what the tool promises are checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { HOST, THEMES, WIDTHS, chromeFlags, devtools, expand, hostOf, listOf, parseArgs, prepareSource, serveArgs, waitOf } from '../kit/v1/shots.mjs';
import { SHOTS, matrix } from '../scripts/shots.mjs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const TOOL = fileURLToPath(new URL('../kit/v1/shots.mjs', import.meta.url));
const kit = read('kit/v1/shots.mjs');
const shots = matrix();

// ── the kit file ────────────────────────────────────────────────────────────

test('the file is served as part of the layer: no dependency, nothing of one service in it', () => {
  assert.deepEqual([...kit.matchAll(/from '([^']+)'/g)].map((m) => m[1]).filter((m) => !m.startsWith('node:')), []);
  assert.doesNotMatch(kit, /\brequire\(|\bimport\(/);
  assert.doesNotMatch(kit, /foundyou|fingerprint|fprint|good-pass|meta-data/i);
  // The one name of the origin is in the header: where the file is served and where its tests are.
  const code = kit.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /morgunov|pages\.dev/i);
});

test('expand: a page in each of its themes at each of its widths, the defaults from the config', () => {
  assert.deepEqual(THEMES, ['light', 'dark', 'high-contrast']);
  assert.deepEqual(WIDTHS, [375, 700, 1280]);
  assert.deepEqual(expand({ pages: [{ name: 'home', path: '/' }] }).map((s) => s.name), ['home.light.375', 'home.light.700', 'home.light.1280']);
  const list = expand({
    lang: 'en-US',
    widths: [375, 1280],
    themes: ['light', 'dark'],
    pages: [
      { name: 'home', path: '/' },
      { name: 'home', path: '/', themes: ['high-contrast'], widths: [1280] },
      { name: 'uz-home', path: '/uz/', lang: 'uz-UZ', themes: ['light'], widths: [700] },
    ],
  });
  assert.deepEqual(list.map((s) => s.name), ['home.light.375', 'home.light.1280', 'home.dark.375', 'home.dark.1280', 'home.high-contrast.1280', 'uz-home.light.700']);
  assert.deepEqual(list[0], { name: 'home.light.375', page: 'home', path: '/', theme: 'light', width: 375, lang: 'en-US' });
  assert.equal(list.at(-1).lang, 'uz-UZ');
  // No language anywhere: the family's `/` is Russian.
  assert.equal(expand({ pages: [{ name: 'home', path: '/' }] })[0].lang, 'ru-RU');
});

test('expand: a row it cannot read is named, and so is a picture listed twice', () => {
  const one = (row, pattern) => assert.throws(() => expand({ pages: [{ name: 'home', path: '/', ...row }] }), pattern);
  assert.throws(() => expand({}), /lists no page/);
  assert.throws(() => expand({ pages: [] }), /lists no page/);
  one({ name: 'Home page' }, /name is lowercase letters, digits and hyphens, not "Home page"/);
  one({ name: '../x' }, /name is lowercase/);
  one({ name: undefined }, /name is lowercase/);
  one({ path: 'en/' }, /the path of home starts with "\/"/);
  one({ path: 'https://example.com/' }, /starts with "\/"/);
  one({ themes: ['sepia'] }, /names the theme "sepia"; the themes are light, dark, high-contrast/);
  one({ widths: ['375'] }, /names the width "375"/);
  one({ widths: [0] }, /a width is 240 to 3840/);
  one({ widths: [] }, /no theme or no width/);
  assert.throws(() => expand({ pages: [{ name: 'home', path: '/' }, { name: 'home', path: '/en/', widths: [700] }] }), /home\.light\.700 is listed twice/);
});

test('parseArgs: the flags, one manifest, and a flag without its value is an error', () => {
  assert.deepEqual(parseArgs([]), { out: null, base: null, only: null, list: false, manifest: null });
  const opt = parseArgs(['--only', 'home.dark', 'conf/ds.json', '--base', 'https://tool.example/en/?x=1', '--out', 'pics', '--list']);
  assert.deepEqual(opt, { out: path.resolve('pics'), base: 'https://tool.example', only: 'home.dark', list: true, manifest: 'conf/ds.json' });
  assert.throws(() => parseArgs(['--out']), /--out needs a value/);
  assert.throws(() => parseArgs(['--only', '--list']), /--only needs a value/);
  assert.throws(() => parseArgs(['--base', 'not a url']), /Invalid URL/);
  assert.throws(() => parseArgs(['--watch']), /unknown argument: --watch/);
  assert.throws(() => parseArgs(['a.json', 'b.json']), /one manifest, not two/);
});

test('the server is the folder as Pages serves it, on this machine only, with a state of its own', () => {
  assert.deepEqual(serveArgs('site', 8123, '/tmp/x/state'), ['--yes', 'wrangler@4', 'pages', 'dev', 'site', '--port', '8123', '--ip', '127.0.0.1', '--persist-to', '/tmp/x/state']);
  assert.equal(serveArgs('.', 1, 's', 'wrangler@5')[1], 'wrangler@5');
  // The run's own folder: a developer's .wrangler state (a filled KV) never reaches a shot.
  assert.match(kit, /startServer\(root, dir, path\.join\(tmp, 'state'\)/);
  // The probe is a static file by default: a page asked by the loopback address may render differently.
  assert.match(kit, /const READY = '\/robots\.txt';/);
});

test('Chrome: headless, text that renders the same run to run, the name mapped to this machine', () => {
  const flags = chromeFlags({ profile: '/tmp/p', host: HOST });
  for (const f of ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=/tmp/p', '--hide-scrollbars', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none', '--disable-features=MacAppCodeSignClone']) assert.ok(flags.includes(f), f);
  assert.ok(flags.includes('--host-resolver-rules=MAP shots.test 127.0.0.1'));
  assert.ok(!flags.includes('--no-sandbox'), 'the sandbox stays on a developer\'s machine');
  // --base: a server of its own, nothing is mapped. A runner has no user namespaces.
  const ci = chromeFlags({ profile: '/tmp/p', ci: true });
  assert.ok(ci.includes('--no-sandbox'));
  assert.ok(!ci.some((f) => f.startsWith('--host-resolver-rules')));
});

test('host and wait: a bare host name, a pause of ten seconds at most', () => {
  assert.equal(HOST, 'shots.test');
  assert.equal(hostOf({}), 'shots.test');
  assert.equal(hostOf({ host: 'localhost' }), 'localhost');
  for (const bad of ['http://x.test', 'x.test:8788', 'x test', '', 'X.test,MAP * 1.2.3.4']) assert.throws(() => hostOf({ host: bad }), /"host" is a host name/, bad);
  assert.equal(waitOf({}), 0);
  assert.equal(waitOf({ wait: 2500 }), 2500);
  for (const bad of [-1, 1.5, '300', 60000]) assert.throws(() => waitOf({ wait: bad }), /"wait" is 0 to 10000 ms/);
  assert.deepEqual(listOf({}, 'hide'), []);
  assert.deepEqual(listOf({ block: ['https://api.example.org/*'] }, 'block'), ['https://api.example.org/*']);
  for (const bad of ['.clock', [''], [1], { a: 1 }]) assert.throws(() => listOf({ hide: bad }, 'hide'), /"hide" is a list of strings/);
});

test('before a shot: still, the build mark fixed, pictures and fonts awaited, the listed selectors hidden', () => {
  const src = prepareSource(['.ip', '#clock td']);
  assert.doesNotThrow(() => new vm.Script(src));
  assert.match(src, /animation:none!important;transition:none!important;caret-color:transparent!important/);
  assert.match(src, /\.ip,#clock td\{visibility:hidden!important\}/);
  assert.match(src, /querySelectorAll\('\.v4-build'\)\) a\.textContent = 'v0\.0\.0'/);
  assert.match(src, /img\.loading = 'eager'/);
  assert.match(src, /await document\.fonts\.ready/);
  // Nothing to hide: no empty rule. A selector is data, never code.
  assert.doesNotMatch(prepareSource(), /visibility/);
  const odd = prepareSource(['a[title="x\'y"]', '.b\\:c']);
  assert.doesNotThrow(() => new vm.Script(odd));
  // The page's answer decides the shot: the theme and the language it ended up with, broken pictures.
  assert.match(kit, /if \(page\.theme !== shot\.theme\) throw/);
  assert.match(kit, /if \(page\.lang !== shot\.lang\) throw/);
  assert.match(kit, /if \(page\.broken\.length\) throw/);
  // The theme is the family's own switch.
  assert.match(kit, /localStorage\.setItem\('theme-preference'/);
});

test('the output folder is never deleted, only the tool\'s own pictures in it', () => {
  assert.doesNotMatch(kit, /rmSync\(out\b/);
  // …and only the pictures of this run: --only leaves the rest of an earlier run in place.
  assert.match(kit, /for \(const s of shots\) rmSync\(path\.join\(out,/);
});

test('a child is known to the cleanup from the moment it starts', () => {
  // wrangler and Chrome run detached: one that a signal misses outlives the script.
  assert.equal(kit.match(/spawned\.add\(child\)/g).length, kit.match(/= spawn\(/g).length);
  assert.equal(kit.match(/= spawn\(/g).length, 2);
});

// A browser stand-in on a local socket: it answers `Echo.answer` and keeps silent on anything else,
// as a Chrome that stays connected but has stopped answering. Frames are short and unfragmented.
function fakeChrome() {
  const sockets = new Set();
  const server = createServer();
  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on('data', (buf) => {
      if ((buf[0] & 0x0f) !== 1) return;
      let len = buf[1] & 0x7f;
      let at = 2;
      if (len === 126) { len = buf.readUInt16BE(2); at = 4; }
      const mask = buf.subarray(at, at + 4);
      const body = Buffer.from(buf.subarray(at + 4, at + 4 + len).map((b, i) => b ^ mask[i % 4]));
      const m = JSON.parse(body.toString());
      if (m.method !== 'Echo.answer') return;
      const out = Buffer.from(JSON.stringify({ id: m.id, result: { ok: true } }));
      socket.write(Buffer.concat([Buffer.from([0x81, out.length]), out]));
    });
    socket.on('error', () => {});
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
    url: `ws://127.0.0.1:${server.address().port}/`,
    close() { for (const s of sockets) s.destroy(); server.close(); },
  })));
}

test('a DevTools command gets a deadline: silence fails it by name, an answer clears its timer', async () => {
  const chrome = await fakeChrome();
  const cdp = await devtools(chrome.url, 200);
  try {
    const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    await assert.rejects(cdp.send('Page.captureScreenshot'), /^Error: Page\.captureScreenshot: no answer in 200 ms$/);
    const before = timers();
    assert.deepEqual(await cdp.send('Echo.answer'), { ok: true });
    assert.equal(timers(), before);
    // once() keeps its own limit, the same one by default.
    await assert.rejects(cdp.once('Page.loadEventFired', 'S1'), /no Page\.loadEventFired in 200 ms/);
  } finally {
    cdp.close();
    chrome.close();
  }
});

test('the CLI reads the `shots` key of ds.json: --list names the pictures, a bad manifest is an error', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'shots-test-'));
  try {
    const manifest = path.join(dir, 'ds.json');
    const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', cwd: dir });
    writeFileSync(manifest, JSON.stringify({ origin: 'https://layer.example', root: 'public', files: {}, shots: { widths: [375, 1280], pages: [{ name: 'home', path: '/' }, { name: 'en-home', path: '/en/', lang: 'en-US', themes: ['dark'], widths: [1280] }] } }));
    const listed = run('--list');
    assert.equal(listed.status, 0, listed.stderr);
    assert.equal(listed.stdout, 'home.light.375\t/\nhome.light.1280\t/\nen-home.dark.1280\t/en/\n3 shots\n');
    assert.equal(run('--list', '--only', 'dark', manifest).stdout, 'en-home.dark.1280\t/en/\n1 shots\n');
    // Nothing is started for a list, and nothing is written.
    assert.ok(!existsSync(path.join(dir, '.shots')));
    const none = run('--only', 'nothing');
    assert.equal(none.status, 1);
    assert.match(none.stderr, /no shot matches --only/);
    writeFileSync(manifest, JSON.stringify({ origin: 'https://layer.example', root: 'public', files: {}, shots: { host: 'a b', pages: [{ name: 'home', path: '/' }] } }));
    assert.match(run().stderr, /"host" is a host name/);
    writeFileSync(manifest, JSON.stringify({ origin: 'https://layer.example', root: 'public', files: {} }));
    const bare = run('--list');
    assert.equal(bare.status, 1);
    assert.match(bare.stderr, /has no "shots" key/);
    // A manifest that names no folder is served from its `root`.
    assert.match(kit, /config = \{ serve: manifest\.root, \.\.\.manifest\.shots \}/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── the site's own list ─────────────────────────────────────────────────────

test('the site keeps only its list: the server, the browser and the shot are the kit\'s', () => {
  const src = read('scripts/shots.mjs');
  assert.match(src, /import \{ expand, main \} from '\.\.\/kit\/v1\/shots\.mjs';/);
  assert.doesNotMatch(src, /spawn|WebSocket|captureScreenshot|wrangler/);
  assert.deepEqual(matrix(), expand(SHOTS));
  assert.equal(SHOTS.serve, '.');
});

test('every shot has its own file name', () => {
  const names = shots.map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
  for (const n of names) assert.match(n, /^[a-z0-9-]+\.(light|dark|high-contrast)\.\d+$/);
});

test('the Russian pages are shot by a Russian browser, the English ones by an English one', () => {
  // /404 picks its copy by navigator.language: a runner's en-US Chrome would shoot it in English.
  for (const s of shots) assert.equal(s.lang, s.path.startsWith('/en/') ? 'en-US' : 'ru-RU', s.name);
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
  assert.equal(SHOTS.host, undefined, 'the site is asked by the kit\'s default name');
  assert.equal(mayRefresh(`http://${hostOf(SHOTS)}:8788/`), false);
  assert.equal(mayRefresh('http://localhost:8788/'), true);
});

test('the Visual workflow is the family\'s own, pinned to a commit', () => {
  const wf = read('.github/workflows/visual.yml');
  // Its steps run `node scripts/shots.mjs --out …` here and upload the folder.
  assert.match(wf, /uses: morgunovtech\/ci\/\.github\/workflows\/visual\.yml@[0-9a-f]{40} # v/);
  // The upload is tokenless: with `id-token: write` the CLI would switch to OIDC (the comment says why).
  assert.doesNotMatch(wf.replace(/^\s*#.*$/gm, ''), /id-token/);
});
