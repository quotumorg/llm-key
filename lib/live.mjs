// quotum swaps models between two releases of this package. the gateway says which ones it serves now: asked once a day without a key, kept in ~/.llm-key, and the built-in list stays when no answer comes
import fs from 'node:fs';
import path from 'node:path';
import { MODELS } from './models.mjs';

export const GATEWAY = 'https://api.quotum.org/v1';
const LEVELS = ['low', 'medium', 'high', 'max'], BUILT = [...MODELS], DAY = 86400000;
const whole = (n, from) => Number.isSafeInteger(n) && n >= from;

// names and ids end up in config files and on the screen, so only plain ones count
function row(m) {
  if (m?.upstream !== 'officina' || !/^officina-[a-z0-9-]{3,60}-uncensored$/.test(m.id) || !/^[\w .-]{3,60}$/.test(m.name) || !whole(m.context_length, 16384) || !whole(m.max_output, 1024)) return [];
  const efforts = LEVELS.slice(0, LEVELS.indexOf(m.reasoning_effort_cap) + 1);
  return [{ id: m.id, name: m.name, uncensored: true, officina: true, window: m.context_length, out: m.max_output, ...(m.capabilities?.vision === true && { vision: true }), ...(efforts.length > 1 && { efforts }) }];
}

// the default model goes by names that stay, so it is always there. the order is ours, a new model comes last
function take(list) {
  const rows = list.flatMap(row), rank = (m) => (BUILT.findIndex((b) => b.id === m.id) + 1) || BUILT.length + 1;
  if (!rows.length) return false;
  if (!rows.some((m) => m.id === BUILT[0].id)) rows.push(BUILT[0]);
  MODELS.splice(0, MODELS.length, ...rows.sort((a, b) => rank(a) - rank(b)));
  return true;
}

export async function live({ env, base, version, keep = true, timeoutMs = 2500, now = Date.now, fetch: request = globalThis.fetch }) {
  if (base !== GATEWAY) return;
  const home = env.LLM_KEY_HOME || (env.HOME && path.join(env.HOME, '.llm-key')), file = home && path.join(home, 'models.json');
  let old = {};
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const age = now() - old.at;
  if (age >= 0 && age < DAY && take(old.data)) return;
  let data;
  try { data = (await (await request(`${base}/models`, { headers: { 'user-agent': `llm-key/${version}` }, signal: AbortSignal.timeout(timeoutMs) })).json()).data.filter((m) => m?.upstream === 'officina'); } catch {}
  if (!data || !take(data)) { if (old.data) take(old.data); return; }
  if (keep && file) try { fs.mkdirSync(home, { recursive: true, mode: 0o700 }); fs.writeFileSync(file, JSON.stringify({ at: now(), data })); } catch {}
}
