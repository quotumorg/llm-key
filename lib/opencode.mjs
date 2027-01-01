import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MODELS } from './models.mjs';

export function opencodeDirs(env) {
  const home = env.HOME;
  return {
    config: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'),
    data: path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode'),
  };
}

// the config names a file with the key: opencode 2 reads auth.json only on its first start, and then prefers that old key to any newer one.
// the file is not in the config folder, which people share as dotfiles
export function opencodeKeyFile(env) {
  const file = path.join(opencodeDirs(env).data, 'quotum.key'), rel = path.relative(env.HOME, file);
  return { file, ref: `{file:${rel.startsWith('..') || path.isAbsolute(rel) ? file : `~/${rel.split(path.sep).join('/')}`}}` };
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
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw Object.assign(error, { path: file }); }
}

const TOKEN = /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\[\s\S])*"|[{}[\],:]|[^\s"{}[\],:/]+/g;

// writes one value into json text and leaves comments, layout and every other key as they are. a new key goes first, so no old line changes
function putKey(src, keys, value) {
  const all = [...src.matchAll(TOKEN)].map((m) => ({ s: m[0], at: m.index, end: m.index + m[0].length }));
  const tokens = all.filter(({ s }) => !/^(\s|\/[/*])/.test(s));
  const pad = (at) => src.slice(src.lastIndexOf('\n', at - 1) + 1).match(/^[ \t]*/)[0];
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  let open = 0, hit;
  for (;; keys = keys.slice(1), open = hit.value) {
    hit = undefined;
    for (let i = open + 1; tokens[i].s !== '}';) {
      const member = { key: JSON.parse(tokens[i].s), value: i + 2 };
      for (let depth = 0; depth || !/^[,}]$/.test(tokens[i].s); i++) depth += /^[{[]$/.test(tokens[i].s) ? 1 : /^[}\]]$/.test(tokens[i].s) ? -1 : 0;
      member.end = tokens[i - 1].end;
      if (member.key === keys[0]) hit = member;
      if (tokens[i].s === ',') i++;
    }
    if (!hit || keys.length === 1 || tokens[hit.value].s !== '{') break;
  }
  const first = tokens[open + 1], outer = pad(tokens[open].at);
  const line = first.s !== '}' && all.find((t) => t.at >= tokens[open].end && t.at < first.at && /^\s*\n/.test(t.s));
  const inner = line ? pad(first.at) : outer + (outer.startsWith('\t') ? '\t' : '  ');
  const text = JSON.stringify(keys.slice(1).reduceRight((v, k) => ({ [k]: v }), value), null, inner.startsWith('\t') ? '\t' : '  ').replace(/\n/g, eol + inner);
  if (hit) return src.slice(0, tokens[hit.value].at) + text + src.slice(hit.end);
  const member = `${eol}${inner}${JSON.stringify(keys[0])}: ${text}`;
  if (line) return `${src.slice(0, line.at)}${member},${src.slice(line.at)}`;
  return src.slice(0, first.at).trimEnd() + member + (first.s === '}' ? eol + outer : `,${eol}${inner}`) + src.slice(first.at);
}

export function providerBlock(base, models = MODELS) {
  return {
    npm: '@ai-sdk/openai-compatible',
    name: 'quotum',
    options: { baseURL: base, headers: { 'X-Title': 'llm-key opencode' } },
    models: Object.fromEntries(models.map(({ id, name, window, out }) => [id, { name, limit: { context: window, output: out } }])),
  };
}

export function planOpencode({ env, base, model, key, setDefault, subagent, models }) {
  const dirs = opencodeDirs(env);
  const changes = [];
  const notes = [];
  let manual = false, main;
  const want = `quotum/${model}`;
  const block = providerBlock(base, models);
  const { file: keyFile, ref } = opencodeKeyFile(env);
  block.options.apiKey = ref;
  const keySrc = read(keyFile);
  const keyChange = keySrc === key ? undefined : { path: keyFile, before: keySrc, after: key, mode: 0o600, shown: '<key>' };
  if (keyChange) changes.push(keyChange);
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
    try { cfg = JSON.parse(stripJsonComments(src)); } catch { cfg = undefined; }
  } else {
    cfg = {};
  }
  if (cfg === undefined || cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) {
    const paste = { $schema: 'https://opencode.ai/config.json', provider: { quotum: block }, model: want };
    if (subagent) paste.agent = { fast };
    notes.push(`opencode · could not parse ${file}, not touched; paste this into it:\n${JSON.stringify(paste, null, 2)}`);
    manual = !/"quotum"\s*:/.test(src);
    cfg = null;
  } else {
    const next = { ...cfg };
    if (!next.$schema) next.$schema = 'https://opencode.ai/config.json';
    // a config that has quotum in the format of opencode 2 keeps that format: a second entry in the old one would not be read
    const v2 = !!cfg.providers?.quotum && typeof cfg.providers.quotum === 'object';
    const list = v2 ? 'providers' : 'provider', team = v2 ? 'agents' : 'agent';
    const prov = next[list] && typeof next[list] === 'object' ? { ...next[list] } : {};
    const old = prov.quotum && typeof prov.quotum === 'object' ? prov.quotum : {};
    const own = (v2 ? old.settings : old.options)?.apiKey;
    if (own && own !== ref) notes.push(`opencode · your own apiKey under ${list}.quotum is kept, opencode uses it and not the key of this run. remove that line and run again to change it`);
    prov.quotum = {
      ...old,
      ...(v2 ? {
        name: old.name ?? block.name,
        package: old.package ?? '@opencode/ai/providers/openai-compatible',
        settings: { ...old.settings, baseURL: base, apiKey: own || ref },
        headers: { ...old.headers, ...block.options.headers },
      } : block),
      ...(!v2 && { options: { ...(old.options || {}), apiKey: own || ref, baseURL: base, headers: { ...(old.options?.headers || {}), 'X-Title': 'llm-key opencode' } } }),
      models: { ...(old.models || {}), ...Object.fromEntries(Object.entries(block.models).map(([id, m]) => [id, { ...m, ...old.models?.[id] }])) },
    };
    next[list] = prov;
    if (subagent) next[team] = { ...(next[team] || {}), fast: { ...next[team]?.fast, ...fast } };
    if (next.model === undefined || setDefault) next.model = want;
    else if (next.model !== want) notes.push(`opencode default model kept: ${next.model}; use --default to switch`);
    const whole = JSON.stringify(next, null, 2) + '\n';
    let after = src === null ? whole : src;
    for (const keys of src === null ? [] : [['model'], [team, 'fast'], [list, 'quotum'], ['$schema']]) {
      const value = keys.reduce((o, k) => o?.[k], next);
      if (!isDeepStrictEqual(value, keys.reduce((o, k) => o?.[k], cfg))) after = putKey(after, keys, value);
    }
    if (!isDeepStrictEqual(JSON.parse(stripJsonComments(after)), JSON.parse(whole))) after = whole;
    if (after !== src) changes.push(main = { path: file, before: src, after, needs: keyChange });
  }

  const auth = path.join(dirs.data, 'auth.json');
  const authSrc = read(auth);
  let authObj = {};
  if (authSrc !== null) {
    try { authObj = JSON.parse(authSrc); } catch { authObj = undefined; }
  }
  if (!authObj || typeof authObj !== 'object' || Array.isArray(authObj)) {
    notes.push(`opencode · could not parse ${auth}, not touched`);
    manual = true;
  } else {
    // a config we could not read may still get its key from here. else our entry goes, so that opencode 2 never takes it over
    const { quotum, ...others } = authObj;
    const after = !cfg ? JSON.stringify({ ...authObj, quotum: { type: 'api', key } }, null, 2) + '\n' : quotum ? JSON.stringify(others, null, 2) + '\n' : authSrc;
    if (cfg && quotum) notes.push('opencode · the key moved from auth.json to quotum.key. opencode 2 that you started before keeps the old key: run `opencode auth logout quotum` once');
    if (after !== authSrc) changes.push({ path: auth, before: authSrc, after, mode: 0o600, needs: main, shown: cfg ? 'the entry "quotum" is taken out' : '"quotum": { "type": "api", "key": "<key>" }' });
  }
  return { changes, notes, manual };
}
