import { randomUUID } from 'node:crypto';
import { redact } from './key.mjs';
import { VERSION } from './main.mjs';
import { ERRORS } from './errors.mjs';

export async function smoke({ base, model, key, timeoutMs = 60000, maxTokens = 16, question = 'reply with: ok', fetch: request = globalThis.fetch }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await request(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'user-agent': `llm-key/${VERSION}`, 'idempotency-key': randomUUID() },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: question }], max_tokens: maxTokens }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    const ms = Date.now() - t0;
    if (res.ok) return { ok: true, line: `ok · ${model} · ${ms} ms`, ms, body };
    const s = res.status;
    let msg;
    const code = body?.error?.code;
    if (s === 403 && code === 'free-join-discord') msg = 'join the quotum discord at https://quotum.org/discord, then run llm-key login again';
    else if (s === 503 && code === 'free-guild-unavailable') msg = 'could not check discord membership right now · try again in a minute';
    else if (s === 401 || s === 403) msg = 'key rejected';
    else if (s === 402) msg = 'no credit on this key';
    else if (code === ERRORS.freeBusy) msg = 'this free key has another call running, free keys run one call at a time';
    else if (code === ERRORS.freeQueueFull || code === ERRORS.officinaBusy || body?.code === ERRORS.officinaBusy) msg = 'model busy, try again in a minute';
    else if (s === 429 && /busy|rate-limit|concurrency|payer_limit/.test(code)) msg = 'too many requests right now, wait a minute and try again';
    else if (s === 429) msg = 'daily free quota used up, it resets at the next daily reset';
    else if (s >= 500) msg = 'quotum api is not answering, try again in a minute';
    else msg = `quotum api returned ${s}`;
    const apiMsg = body?.error?.message;
    if (apiMsg) msg += ` · ${String(apiMsg).replace(/\s+/g, ' ').trim()}`;
    return { ok: false, status: s, code, reset: body?.error?.reset_at || body?.error?.reset, line: redact(msg, key) };
  } catch {
    return { ok: false, status: 0, line: 'quotum api is not answering, try again in a minute' };
  } finally {
    clearTimeout(timer);
  }
}
