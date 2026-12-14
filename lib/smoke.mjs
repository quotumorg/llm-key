import { redact } from './key.mjs';

export async function smoke({ base, model, key, timeoutMs = 60000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'reply with: ok' }], max_tokens: 16 }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    const ms = Date.now() - t0;
    if (res.ok) return { ok: true, line: `ok · ${model} · ${ms} ms` };
    const s = res.status;
    let msg;
    if (s === 401 || s === 403) msg = 'key rejected';
    else if (s === 402) msg = 'no credit on this key';
    else if (s === 429) msg = 'daily free quota used up, it resets at the next daily reset';
    else if (s === 503 && body?.code === 'officina-busy') msg = 'model busy, try again in a minute';
    else if (s >= 500) msg = 'quotum api is not answering, try again in a minute';
    else msg = `quotum api returned ${s}`;
    const apiMsg = body?.error?.message;
    if (apiMsg) msg += ` · ${String(apiMsg).replace(/\s+/g, ' ').trim()}`;
    return { ok: false, status: s, line: redact(msg, key) };
  } catch {
    return { ok: false, status: 0, line: 'quotum api is not answering, try again in a minute' };
  } finally {
    clearTimeout(timer);
  }
}
