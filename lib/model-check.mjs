import { randomUUID } from 'node:crypto';
import { VERSION } from './main.mjs';
import { ERRORS } from './errors.mjs';
import { MODELS } from './models.mjs';
import { capTracker } from './cap.mjs';

export async function testModels({ base, ids, key, timeoutMs = 60000, out, err, cap, models }) {
  let failed = false;
  const tracker = capTracker({ cap, models, out, err });
  for (const requested of [...new Set(ids.length ? ids : MODELS.map((m) => m.id))]) {
    const id = tracker.select(requested);
    const name = MODELS.find((m) => m.id === id)?.name || id;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const start = Date.now();
    try {
      const response = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'user-agent': `llm-key/${VERSION}`, 'idempotency-key': randomUUID() },
        body: JSON.stringify({ model: id, messages: [{ role: 'user', content: 'say ok' }], max_tokens: 16 }),
        signal: ctrl.signal,
      });
      await response.arrayBuffer();
      tracker.observe(response.headers);
      out(response.ok ? `ok · ${name} · ${Date.now() - start} ms` : `fail · ${name} · ${response.status}`);
      failed ||= !response.ok;
    } catch {
      out(`fail · ${name} · ${ctrl.signal.aborted ? ERRORS.timeout : ERRORS.connection}`);
      failed = true;
    } finally { clearTimeout(timer); }
  }
  return failed ? 1 : 0;
}
