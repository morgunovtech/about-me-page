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
  return (data.content || []).map((b) => b.text || '').join('').trim();
}

// Per-IP rate limit for AI endpoints (counter in KV).
export function aiRateLimit(env, ip, max = 40, windowSec = 60) {
  return rateLimit(env.CONTENT, `rl:ai:${ip}`, max, windowSec);
}
