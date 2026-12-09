import { clearCookie, getCookie, verifySession, NOT_BEFORE_KEY, SESSION_COOKIE } from '../_lib/auth.js';

export async function onRequest({ request, env }) {
  // Stateless HMAC sessions can't be deleted — void everything issued so far.
  // Only a request that carries a live session does that: the gate lets this
  // path through without one (a dead cookie still has to be cleared), so the
  // check is repeated here, the same way functions/admin/_middleware.js does it.
  // Without a session there is nothing to end and nothing is written to KV.
  const token = getCookie(request, SESSION_COOKIE);
  const session = token && env ? await verifySession(env.SESSION_SECRET, token, env) : null;
  if (session && env.CONTENT) {
    try {
      await env.CONTENT.put(NOT_BEFORE_KEY, String(Math.floor(Date.now() / 1000)));
    } catch {
      /* KV unavailable: the cookie is still cleared below */
    }
  }
  return new Response(null, {
    status: 302,
    headers: { Location: new URL(request.url).origin + '/admin/login', 'Set-Cookie': clearCookie() },
  });
}
