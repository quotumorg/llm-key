import fs from 'node:fs';
import path from 'node:path';
import { MODELS } from './models.mjs';

export function opencodeDirs(env) {
  const home = env.HOME;
  return {
    config: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'),
    data: path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode'),
  };
}

export function stripJsonComments(src) {
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < src.length) {
    const c = src[i];
    if (inStr) {
      out += c;
      if (c === '\\') { out += src[i + 1] ?? ''; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
    } else if (c === '"') {
      inStr = true; out += c; i++;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
    } else {
      out += c; i++;
    }
  }
  return out;
}

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

export function providerBlock(base, model, models = MODELS) {
  return {
    npm: '@ai-sdk/openai-compatible',
    name: 'quotum',
    options: { baseURL: base, headers: { 'X-Title': 'llm-key opencode' } },
    models: Object.fromEntries(models.map(({ id, name }) => [id, {
      name,
      ...(id === model ? { limit: { context: 262144, output: 32768 } } : {}),
    }])),
  };
}

export function planOpencode({ env, base, model, key, setDefault, subagent, models }) {
  const dirs = opencodeDirs(env);
  const changes = [];
  const notes = [];
  const want = `quotum/${model}`;
  const block = providerBlock(base, model, models);
  const fast = { mode: 'subagent', model: want, description: 'routine delegated work: search, edits, tests, summaries' };

  const jsonc = path.join(dirs.config, 'opencode.jsonc');
  const json = path.join(dirs.config, 'opencode.json');
  let file = json;
  let src = read(json);
  let cfg = null;
  if (src === null && fs.existsSync(jsonc)) {
    file = jsonc;
    src = read(jsonc);
    try { cfg = JSON.parse(stripJsonComments(src)); } catch { cfg = undefined; }
  } else if (src !== null) {
    try { cfg = JSON.parse(src); } catch { cfg = undefined; }
  } else {
    cfg = {};
  }
  if (cfg === undefined || cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) {
    const paste = { $schema: 'https://opencode.ai/config.json', provider: { quotum: block }, model: want };
    if (subagent) paste.agent = { fast };
    notes.push(`opencode · could not parse ${file}, not touched; paste this into it:\n${JSON.stringify(paste, null, 2)}`);
  } else {
    const next = { ...cfg };
    if (!next.$schema) next.$schema = 'https://opencode.ai/config.json';
    const prov = next.provider && typeof next.provider === 'object' ? { ...next.provider } : {};
    const old = prov.quotum && typeof prov.quotum === 'object' ? prov.quotum : {};
    prov.quotum = {
      ...old,
      ...block,
      options: { ...(old.options || {}), baseURL: base, headers: { ...(old.options?.headers || {}), 'X-Title': 'llm-key opencode' } },
      models: { ...(old.models || {}), ...block.models },
    };
    next.provider = prov;
    if (subagent) next.agent = { ...(next.agent || {}), fast };
    if (next.model === undefined || setDefault) next.model = want;
    else if (next.model !== want) notes.push(`opencode default model kept: ${next.model}; use --default to switch`);
    const after = JSON.stringify(next, null, 2) + '\n';
    if (after !== src) changes.push({ path: file, before: src, after });
  }

  const auth = path.join(dirs.data, 'auth.json');
  const authSrc = read(auth);
  let authObj = {};
  if (authSrc !== null) {
    try { authObj = JSON.parse(authSrc); } catch { authObj = undefined; }
  }
  if (!authObj || typeof authObj !== 'object' || Array.isArray(authObj)) {
    notes.push(`opencode · could not parse ${auth}, not touched`);
  } else {
    const after = JSON.stringify({ ...authObj, quotum: { type: 'api', key } }, null, 2) + '\n';
    if (after !== authSrc) changes.push({ path: auth, before: authSrc, after, mode: 0o600 });
  }
  return { changes, notes };
}
