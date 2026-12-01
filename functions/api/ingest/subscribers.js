// Subscriber-count ingest. The SocialBot (Railway) pushes here on its own
// schedule. Token-authenticated (no cookies, no session). The site only reads
// stats:subscribers; the bot only writes it.
import { json } from '../../_lib/http.js';
import { purge, PAGE_PATHS } from '../../_lib/cache.js';
import { holdDrops } from '../../_lib/ingest.js';

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function nonNegInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

export async function onRequestPost({ request, env }) {
  const provided =
    (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '') ||
    request.headers.get('X-Ingest-Token') ||
    '';
  if (!env.SOCIALBOT_INGEST_TOKEN || !safeEqual(provided, env.SOCIALBOT_INGEST_TOKEN)) {
    return json({ error: 'unauthorized' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }

  const telegram = nonNegInt(body.telegram);
  const youtube = nonNegInt(body.youtube);
  const linkedin = nonNegInt(body.linkedin);
  if (telegram === null || youtube === null || linkedin === null) {
    return json({ error: 'telegram, youtube, linkedin must be non-negative numbers' }, 400);
  }
  // Instagram is optional (v4.7.0): SocialTracker sends every network it
  // watches, and an instance without Instagram sends none.
  const instagram = body.instagram == null ? null : nonNegInt(body.instagram);
  if (body.instagram != null && instagram === null) {
    return json({ error: 'instagram must be a non-negative number' }, 400);
  }

  // Accept a client-supplied ISO-8601 timestamp, but only if it's well-formed
  // and short — never store an arbitrary unbounded string.
  const ua = body.updatedAt;
  const validUpdatedAt =
    typeof ua === 'string' && ua.length <= 40 && !Number.isNaN(Date.parse(ua));
  const record = {
    telegram,
    youtube,
    linkedin,
    ...(instagram !== null ? { instagram } : {}),
    updatedAt: validUpdatedAt ? ua : new Date().toISOString(),
  };
  let prev = null;
  try {
    prev = await env.CONTENT.get('stats:subscribers', 'json');
  } catch {
    /* no previous record: nothing to compare with */
  }
  const held = holdDrops(record, prev);
  if (held) record.held = held;
  await env.CONTENT.put('stats:subscribers', JSON.stringify(record));
  // The counters render on /, /en/, /llms.txt and /collaborate «Аудитория».
  await purge(request, [...PAGE_PATHS.home, ...PAGE_PATHS.collaborate], env);
  return json({ ok: true, stored: record, ...(held ? { held } : {}) });
}
