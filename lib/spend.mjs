import { completion } from './completion.mjs';
import { quotaFields } from './quota.mjs';

export async function spend({ base, model, key, timeoutMs, out }) {
  const result = await completion({ base, model, key, timeoutMs, question: 'say ok', maxTokens: 1 });
  if (result.error) { out(`fail · ${result.error}`); return 1; }
  const fields = quotaFields(result.headers, model);
  if (fields) {
    out(`quota · model=${fields.model} · limit=${fields.limit} · left=${fields.left} · reset=${fields.reset}`);
    return 0;
  }
  const legacy = ['x-quota-limit-usd', 'x-quota-remaining-usd', 'x-quota-reset'].map((header) => result.headers.get(header));
  if (legacy.some((value) => value !== null)) {
    out(`quota · limit-usd=${legacy[0] ?? '?'} · remaining-usd=${legacy[1] ?? '?'} · reset=${legacy[2] ?? '?'}`);
  } else out('quota · not reported by the gateway');
  return 0;
}
