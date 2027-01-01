import { completion } from './completion.mjs';
import { usdNano } from './cap.mjs';
import { balance, quotaFields } from './quota.mjs';

export function bell(now) {
  const date = new Date(now());
  const next = new Date(date);
  next.setUTCHours(20, 0, 0, 0);
  if (next <= date) next.setUTCDate(next.getUTCDate() + 1);
  const minutes = Math.ceil((next - date) / 60000);
  return `bell in ${next - date < 3600000 ? `${minutes}m` : `${Math.floor((next - date) / 3600000)}h`}`;
}

export function statusLine(headers, now, usd = null) {
  const money = (headers ? usdNano(headers.get('x-quota-remaining-usd')) : null) ?? usd;
  const fields = headers ? quotaFields(headers) : null;
  const dollars = money === null ? 'quota n/a' : `$${money / 1000000000n}.${String(money % 1000000000n).padStart(9, '0').slice(0, 2)} left`;
  const left = fields ? BigInt(fields.left) : null;
  const tokens = left === null ? 'quota n/a' : `${left >= 1000n && left % 1000n === 0n ? `${left / 1000n}k` : left} free tokens`;
  return `quotum · ${dollars} · ${tokens} · ${bell(now)}`;
}

export async function status({ base, model, key, timeoutMs, out, now }) {
  const result = await completion({ base, model, key, timeoutMs, question: 'say ok', maxTokens: 1 });
  out(statusLine(result.headers, now, await balance({ base, key, timeoutMs })));
  return 0;
}
