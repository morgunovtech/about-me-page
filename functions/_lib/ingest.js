// What the ingest endpoints (functions/api/ingest/) keep from what they are
// sent. Pure: Node tests load it directly.

// A channel that lost more than half of its audience since the last push is a
// misreading (v4.13.0: a page the reader could not parse, a «0» from a blocked
// request), not people who left: the page keeps the stored number, and the new
// one waits in `held`. The next push that brings the same number again (within
// 10%) confirms it, and it goes in — a real drop shows a day later, a glitch
// never. Returns the held numbers, or null; `record` is changed in place.
export const CHANNELS = ['telegram', 'youtube', 'linkedin', 'instagram'];
export function holdDrops(record, prev) {
  if (!prev || typeof prev !== 'object') return null;
  const held = {};
  for (const ch of CHANNELS) {
    const now = record[ch];
    const was = Number(prev[ch]);
    if (now == null || !(was > 0) || now >= was / 2) continue;
    const waiting = prev.held?.[ch];
    if (Number.isSafeInteger(waiting) && waiting >= 0 && Math.abs(now - waiting) <= Math.max(1, waiting * 0.1)) continue;
    record[ch] = was;
    held[ch] = now;
  }
  return Object.keys(held).length ? held : null;
}


// Shared by the renderer and the offline drift check. A new delivery time
// cannot make an older measurement fresh again.
export function sampleStatus(record, ch, now = Date.now()) {
  if (record[ch] == null) return 'missing';
  if (record.held?.[ch] != null) return 'pending';
  const sample = record.samples?.[ch];
  const at = Date.parse(sample?.collectedAt);
  if (!Number.isFinite(at) || !Number.isInteger(sample.staleAfterDays) || sample.staleAfterDays < 1) return 'unknown';
  if (at > now + 300000) return 'future';
  if (sample.state === 'stale' || now - at >= sample.staleAfterDays * 86400000) return 'stale';
  return 'fresh';
}
