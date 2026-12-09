// /admin/logout (functions/admin/logout.js): the sessions are voided — one KV
// write of session:not-before — only by a request that carries a live session.
// Every other request still gets the cookie cleared and the way to the login.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { onRequest } from '../functions/admin/logout.js';
import { createSession, verifySession, clearCookie, NOT_BEFORE_KEY, SESSION_COOKIE } from '../functions/_lib/auth.js';

const SECRET = 'test-secret';

// A KV that counts what it is asked to write.
function fakeKv(seed = {}) {
  const m = new Map(Object.entries(seed));
  const puts = [];
  return {
    puts,
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { puts.push([k, String(v)]); m.set(k, String(v)); },
  };
}

// A token signed the way createSession signs it, with a payload of the test's choice.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signed(payload, secret = SECRET) {
  const body = b64(payload);
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url');
}

const call = (env, { cookie, method = 'GET' } = {}) =>
  onRequest({
    request: new Request('https://s.morgunov.tech/admin/logout', { method, headers: cookie ? { Cookie: cookie } : {} }),
    env,
  });

// Whatever the request was, the answer is the same: cookie cleared, 302 to the login.
function assertCleared(res) {
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), 'https://s.morgunov.tech/admin/login');
  assert.equal(res.headers.get('Set-Cookie'), clearCookie());
  assert.match(res.headers.get('Set-Cookie'), /^msess=; .*Max-Age=0$/);
}

test('logout without a session: no KV write, cookie cleared, 302', async () => {
  const env = { SESSION_SECRET: SECRET, CONTENT: fakeKv() };
  for (const method of ['GET', 'POST', 'HEAD']) assertCleared(await call(env, { method }));
  // A cookie header without the session cookie is no session either.
  assertCleared(await call(env, { cookie: 'theme=dark; other=1' }));
  assert.deepEqual(env.CONTENT.puts, []);
});

test('logout with a forged, malformed or expired cookie: no KV write', async () => {
  const env = { SESSION_SECRET: SECRET, CONTENT: fakeKv() };
  const real = await createSession(SECRET);
  const [body, sig] = real.split('.');
  const now = Math.floor(Date.now() / 1000);
  // The helper signs like the real thing — otherwise the expired case below proves nothing.
  assert.ok(await verifySession(SECRET, signed({ iat: now, exp: now + 3600 }), env));
  const forged = [
    '',                                                      // empty value
    'garbage',                                               // no signature part
    'a.b',                                                   // not a token
    '%%%.%%%',                                               // not base64
    body + '.' + sig.slice(0, -2) + (sig.endsWith('AA') ? 'BB' : 'AA'), // signature altered
    b64({ iat: now, exp: now + 3600 }) + '.' + sig,          // payload swapped under a real signature
    await createSession('another-secret'),                   // signed with a different secret
    signed({ iat: now - 7200, exp: now - 3600 }),            // genuine signature, expired
    signed({ iat: now }),                                    // genuine signature, no expiry
  ];
  for (const value of forged) assertCleared(await call(env, { cookie: `${SESSION_COOKIE}=${value}` }));
  assert.deepEqual(env.CONTENT.puts, []);

  // A token voided by an earlier logout is not a session any more: no second write.
  const voided = { SESSION_SECRET: SECRET, CONTENT: fakeKv({ [NOT_BEFORE_KEY]: String(now + 60) }) };
  assertCleared(await call(voided, { cookie: `${SESSION_COOKIE}=${real}` }));
  assert.deepEqual(voided.CONTENT.puts, []);

  // No secret configured: nothing verifies, nothing is written.
  const noSecret = { CONTENT: fakeKv() };
  assertCleared(await call(noSecret, { cookie: `${SESSION_COOKIE}=${real}` }));
  assert.deepEqual(noSecret.CONTENT.puts, []);
});

test('logout with a valid session: exactly one write of session:not-before', async () => {
  const env = { SESSION_SECRET: SECRET, CONTENT: fakeKv() };
  const token = await createSession(SECRET);
  const before = Math.floor(Date.now() / 1000);
  assertCleared(await call(env, { cookie: `other=1; ${SESSION_COOKIE}=${token}` }));
  assert.equal(env.CONTENT.puts.length, 1);
  const [key, value] = env.CONTENT.puts[0];
  assert.equal(key, NOT_BEFORE_KEY);
  assert.ok(Number(value) >= before && Number(value) <= Math.floor(Date.now() / 1000));
  // What it is for: a token issued before the mark is rejected from now on.
  const mark = Number(value);
  assert.equal(await verifySession(SECRET, signed({ iat: mark - 10, exp: mark + 3600 }), env), null);
  assert.ok(await verifySession(SECRET, signed({ iat: mark, exp: mark + 3600 }), env)); // a login after it lives
});

test('logout with a valid session survives an unavailable KV: cookie still cleared', async () => {
  const env = { SESSION_SECRET: SECRET, CONTENT: { get: async () => null, put: async () => { throw new Error('KV down'); } } };
  assertCleared(await call(env, { cookie: `${SESSION_COOKIE}=${await createSession(SECRET)}` }));
  // And without a KV binding at all there is nothing to write to.
  assertCleared(await call({ SESSION_SECRET: SECRET }, { cookie: `${SESSION_COOKIE}=${await createSession(SECRET)}` }));
});
