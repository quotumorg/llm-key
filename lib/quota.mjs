import { VERSION } from './main.mjs';
import { usdNano } from './cap.mjs';

export function quotaFields(headers, model) {
  const fields = Object.fromEntries((headers.get('x-quotum-quota') || '').split(';').map((part) => part.trim().split('=')));
  if (fields.model && /^\d+$/.test(fields.limit) && /^\d+$/.test(fields.left) && /^\d{4}-\d\d-\d\dT/.test(fields.reset) && Number.isFinite(Date.parse(fields.reset))) return fields;
  const [limit, left, reset] = ['limit', 'remaining', 'reset'].map((name) => headers.get(`x-ratelimit-${name}-tokens`) || '');
  if (!/^[1-9]\d*$/.test(limit) || !/^\d+$/.test(left) || !/^\d{1,9}s$/.test(reset)) return null;
  return { model, limit, left, reset: new Date(Date.now() + parseInt(reset, 10) * 1000).toISOString() };
}

export async function balance({ base, key, timeoutMs }) {
  if (!key.startsWith('qk_')) return null;
  try {
    const response = await fetch(`${base}/usage`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { authorization: `Bearer ${key}`, 'user-agent': `llm-key/${VERSION}` } });
    const { sources } = await response.json();
    return usdNano(sources.find((source) => source.kind === 'project').balanceUsd.toFixed(9));
  } catch { return null; }
}
