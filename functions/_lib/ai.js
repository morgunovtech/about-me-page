// Server-side Claude calls for the editor's AI helpers. Never invoked from the
// public site. Key (ANTHROPIC_API_KEY) stays on the server. AI_DEV_MOCK lets
// local dev exercise the UI without a key.

import { rateLimit } from '../../kit/v1/edge.js';

export function aiAvailable(env) {
  return !!(env.AI_DEV_MOCK || env.ANTHROPIC_API_KEY);
}

export async function callClaude(env, { system, user, maxTokens = 1024, model = 'claude-sonnet-4-6' }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data.error && data.error.message) || 'Anthropic ' + res.status);
  // An answer cut at max_tokens is half a text: a caller that saved it would replace a whole
  // translation with its beginning (v4.25.3). The caller keeps what it had instead.
  if (data.stop_reason === 'max_tokens') throw new Error('ответ обрезан по длине — текст слишком большой для одного запроса');
  return (data.content || []).map((b) => b.text || '').join('').trim();
}

// The answer is about as long as the text: a token is 2–4 characters of it, so half the
// length in tokens always fits, and the floor covers a short line with a long answer (v4.25.3).
export function answerTokens(text, floor = 1024, cap = 16000) {
  return Math.min(cap, floor + Math.ceil(String(text || '').length / 2));
}

// The pages' placeholders ({telegram}, {years}, {build}…): the site puts live values in
// their place, so the helpers leave them as written. One pattern for the prompts' wording
// and the editor's guard — a list of names went stale with every new one (v4.25.3).
export const PLACEHOLDER_RULE =
  'Keep every placeholder — a lowercase word in curly braces, such as {telegram}, {years} or {build} — exactly as written: the site substitutes live values for them.';

// Per-IP rate limit for AI endpoints (counter in KV).
export function aiRateLimit(env, ip, max = 40, windowSec = 60) {
  return rateLimit(env.CONTENT, `rl:ai:${ip}`, max, windowSec);
}
