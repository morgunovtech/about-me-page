// Subscriber-count ingest. The SocialBot (Railway) pushes here on its own
// schedule. Token-authenticated (no cookies, no session). The site only reads
// stats:subscribers; the bot only writes it.
import { json } from '../../_lib/http.js';
import { purge, PAGE_PATHS } from '../../_lib/cache.js';
import { CHANNELS, holdDrops } from '../../_lib/ingest.js';

const PAGES = [...PAGE_PATHS.home, ...PAGE_PATHS.collaborate, '/notes', '/en/notes'];
const FUTURE_SKEW = 300000;

// Timestamps have already passed the UTC validator. Retain microseconds
// while treating an omitted or padded fraction as the same instant.
function instant(value) {
  if (!value) return null;
  const fraction = value.slice(19, -1).replace('.', '');
  return value.slice(0, 19) + '.' + fraction.padEnd(6, '0') + 'Z';
}

// The public record cannot reconstruct a skipped measurement. Remember one
// normalized delivery and its disposition without storing discarded counts.
async function fingerprint(body, packet) {
  const readings = packet.enabled.map(ch => {
    const sample = packet.samples[ch];
    if (!sample) return [ch];
    return [ch, body[ch], instant(sample.collectedAt), sample.source, sample.staleAfterDays, sample.state];
  });
  // Unsupported fields are acknowledged from this request, never committed.
  const fields = [body.schema ?? 1, instant(packet.updatedAt), readings];
  const bytes = new TextEncoder().encode(JSON.stringify(fields));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function conflict() {
  return json({ error: 'Conflicting delivery' }, 409);
}

// Older flat records only include counts, a delivery timestamp and possibly
// held drops. A retry must not count as a second reading of a held drop.
function flatRetry(body, prev) {
  if (body.schema || !CHANNELS.every(ch => body[ch] === (prev.held?.[ch] ?? prev[ch]))) return null;
  return {
    accepted: CHANNELS.filter(ch => body[ch] != null && prev.held?.[ch] == null),
    deferred: CHANNELS.filter(ch => prev.held?.[ch] != null),
    missing: CHANNELS.filter(ch => body[ch] == null),
    skipped: [],
  };
}

async function acknowledge(request, env, record, result) {
  // This step can be interrupted after the record is saved. Re-run it on
  // acknowledgement retries too, without applying the readings again.
  await purge(request, PAGES, env);
  return json({ ...result, stored: record, held: record.held });
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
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

  const packet = parsePacket(body);
  if (!packet) return json({ error: 'Invalid subscriber counts or sample metadata' }, 400);
  const { enabled, samples, updatedAt, skipped } = packet;
  let prev;
  try {
    prev = await env.CONTENT.get('stats:subscribers', 'json');
  } catch {
    return json({ error: 'Previous counters unavailable' }, 503);
  }
  // The old flat writer accepted timestamps arbitrarily far in the future.
  // Keep those counts for drop protection, but discard an impossible clock.
  const legacy = prev != null && prev.schema == null;
  if (legacy && Date.parse(prev.updatedAt) > Date.now() + FUTURE_SKEW) {
    prev = { ...prev, updatedAt: null };
  }
  const deliveryOrder = compareTime(updatedAt, prev?.updatedAt);
  if (deliveryOrder < 0) {
    return json({ error: 'Older delivery', skipped: enabled }, 409);
  }
  const id = await fingerprint(body, packet);
  const disabled = CHANNELS.filter(ch => !enabled.includes(ch));
  if (deliveryOrder === 0 && (prev.delivery || legacy)) {
    const saved = legacy ? flatRetry(body, prev) : prev.delivery.id === id ? prev.delivery : null;
    if (!saved) return conflict();
    return acknowledge(request, env, prev, {
      ok: true, schema: 2, accepted: saved.accepted, deferred: saved.deferred,
      missing: saved.missing, skipped: [...skipped, ...saved.skipped], disabled,
    });
  }
  const record = { schema: 2, enabled, updatedAt, samples: {} };
  const accepted = [], deferred = [], missing = [], carry = [];
  for (const ch of enabled) {
    const sample = samples[ch];
    const previous = prev?.samples?.[ch];
    const last = prev?.heldAt?.[ch] || previous?.collectedAt;
    const order = compareTime(sample?.collectedAt || updatedAt, last);
    if (!sample) {
      missing.push(ch);
      carry.push(ch);
    } else if (order <= 0) {
      // A retransmission cannot confirm a suspicious drop, even with a new
      // envelope timestamp. A different value at the same instant is ambiguous.
      const pending = prev.held?.[ch];
      if (order === 0 && body[ch] === (pending ?? prev[ch])) {
        (pending == null ? accepted : deferred).push(ch);
      } else if (deliveryOrder === 0 && order === 0) {
        return conflict();
      } else {
        skipped.push(ch);
      }
      carry.push(ch);
    } else {
      record[ch] = body[ch];
      record.samples[ch] = sample;
    }
  }

  const held = holdDrops(record, prev);
  const keep = {};
  const heldAt = {};
  for (const ch of enabled) {
    if (held?.[ch] != null) {
      deferred.push(ch);
      keep[ch] = held[ch];
      heldAt[ch] = samples[ch].collectedAt || updatedAt;
      carry.push(ch);
    } else if (!carry.includes(ch)) {
      accepted.push(ch);
    } else if (prev?.held?.[ch] != null) {
      keep[ch] = prev.held[ch];
      heldAt[ch] = prev.heldAt?.[ch] || prev.updatedAt;
    }
  }
  for (const ch of carry) {
    if (prev?.[ch] == null) continue;
    record[ch] = prev[ch];
    // A later delivery may update the age of an accepted sample. A pending
    // drop always keeps the previous public value and its original date.
    record.samples[ch] = accepted.includes(ch) ? samples[ch] : (prev.samples?.[ch] || legacySample(prev.updatedAt));
  }
  if (Object.keys(keep).length) {
    record.held = keep;
    record.heldAt = heldAt;
  }
  const result = { ok: true, schema: 2, accepted, deferred, missing, skipped, disabled };
  if (deliveryOrder === 0) {
    if (enabled.length !== prev.enabled?.length || !enabled.every(ch => sameReading(record, prev, ch))) {
      return conflict();
    }
    return acknowledge(request, env, prev, result);
  }
  // Persist decisions only for the four supported channels. Unknown field
  // names are echoed from the matching request, never copied into KV.
  record.delivery = { id, accepted, deferred, missing, skipped: skipped.filter(ch => CHANNELS.includes(ch)) };
  try {
    await env.CONTENT.put('stats:subscribers', JSON.stringify(record));
  } catch {
    return json({ error: 'Counters not saved' }, 503);
  }
  return acknowledge(request, env, record, result);
}

// A retry can reuse the acknowledgement only if it would preserve the
// stored measurements, including their dates and freshness information.
function sameReading(record, prev, ch) {
  const a = record.samples[ch], b = prev.samples?.[ch];
  return prev.enabled.includes(ch) && record[ch] === prev[ch] &&
    record.held?.[ch] === prev.held?.[ch] && sameTime(record.heldAt?.[ch], prev.heldAt?.[ch]) &&
    sameTime(a?.collectedAt, b?.collectedAt) && sameTime(a?.sentAt, b?.sentAt) &&
    a?.source === b?.source && a?.state === b?.state && a?.staleAfterDays === b?.staleAfterDays;
}

function sameTime(a, b) {
  return a === b || (a != null && b != null && compareTime(a, b) === 0);
}

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms > Date.now() + FUTURE_SKEW) return null;
  const iso = new Date(ms).toISOString();
  return iso.slice(0, 19) === value.slice(0, 19) ? value : null;
}

// Python sends UTC timestamps with up to six fractional digits. Date.parse
// loses the final three, so two distinct deliveries can otherwise collide.
function compareTime(a, b) {
  if (!b) return 1;
  const difference = Date.parse(a) - Date.parse(b);
  if (difference !== 0) return difference;
  const micros = value => Number((value.match(/\.(\d{1,6})Z$/)?.[1] || '').padEnd(6, '0'));
  return micros(a) - micros(b);
}

function legacySample(sent) {
  // A legacy push says when it was sent, not when a count was observed.
  return { source: 'unknown', collectedAt: null, sentAt: timestamp(sent), state: 'unknown' };
}

function parsePacket(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const v2 = body.schema === 2;
  if (!v2 && Object.hasOwn(body, 'schema')) return null;
  const updatedAt = !v2 && !Object.hasOwn(body, 'updatedAt') ? new Date().toISOString() : timestamp(body.updatedAt);
  if (!updatedAt) return null;
  const present = CHANNELS.filter(ch => Object.hasOwn(body, ch));
  if (!v2 && !present.length) return null;
  if (v2 && (!Array.isArray(body.enabled) || body.enabled.some(ch => typeof ch !== 'string' || !/^[a-z]{1,30}$/.test(ch)) ||
      !body.samples || typeof body.samples !== 'object' || Array.isArray(body.samples))) return null;
  const enabled = v2 ? CHANNELS.filter(ch => body.enabled.includes(ch)) : CHANNELS;
  const fields = ['updatedAt', 'enabled', 'schema', 'samples', ...CHANNELS];
  const unknown = [...Object.keys(body), ...(v2 ? body.enabled : [])].filter(k => !fields.includes(k));
  // Keep the receipt independent of JSON key order and runtime locale.
  const skipped = [...new Set(unknown)].sort((a, b) => {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  });
  const samples = {};
  for (const ch of present) {
    if (!enabled.includes(ch) || !Number.isSafeInteger(body[ch]) || body[ch] < 0) return null;
    if (!v2) {
      samples[ch] = legacySample(updatedAt);
      continue;
    }
    const raw = body.samples[ch];
    const collectedAt = timestamp(raw?.collectedAt);
    if (!collectedAt || compareTime(collectedAt, updatedAt) > 0 || !['auto', 'manual'].includes(raw.source) ||
        !['fresh', 'stale'].includes(raw.state) || !Number.isInteger(raw.staleAfterDays) ||
        raw.staleAfterDays < 1 || raw.staleAfterDays > 3650 ||
        (raw.source === 'auto' && raw.staleAfterDays !== 2)) return null;
    samples[ch] = { collectedAt, source: raw.source, staleAfterDays: raw.staleAfterDays, state: raw.state };
  }
  if (v2 && CHANNELS.some(ch => Object.hasOwn(body.samples, ch) && !present.includes(ch))) return null;
  return { updatedAt, enabled, samples, skipped };
}
