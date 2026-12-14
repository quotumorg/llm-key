import fs from 'node:fs';
import path from 'node:path';

export function hermesDir(env) {
  return env.HERMES_HOME || path.join(env.HOME, '.hermes');
}

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

export function editEnv(src, envVar, key) {
  const line = `${envVar}=${key}`;
  if (src === null || src === '') return line + '\n';
  const re = new RegExp(`^(export\\s+)?${envVar}\\s*=`);
  const lines = src.split('\n');
  let found = false;
  const out = lines.map((l) => {
    if (re.test(l)) { found = true; return line + (l.endsWith('\r') ? '\r' : ''); }
    return l;
  });
  if (found) return out.join('\n');
  return src + (src.endsWith('\n') ? '' : '\n') + line + '\n';
}

const isTop = (l) => /^[^\s#]/.test(l);
const indentOf = (l) => l.match(/^ */)[0].length;
const meaningful = (l) => l.trim() !== '' && !l.trim().startsWith('#');

function blockEnd(lines, start) {
  let i = start + 1;
  while (i < lines.length && !(isTop(lines[i]))) i++;
  while (i > start + 1 && !meaningful(lines[i - 1])) i--;
  return i;
}

function childIndent(lines, start, end) {
  for (let i = start + 1; i < end; i++) if (meaningful(lines[i])) return indentOf(lines[i]);
  return 2;
}

function providerLines(ind, base, model, envVar) {
  const p = ' '.repeat(ind);
  const c = ' '.repeat(ind + 2);
  return [
    `${p}quotum:`,
    `${c}api: ${base}`,
    `${c}key_env: ${envVar}`,
    `${c}transport: chat_completions`,
    `${c}default_model: ${model}`,
  ];
}

function withTrailingBlock(lines, block) {
  const out = lines.slice();
  while (out.length && out[out.length - 1] === '') out.pop();
  return [...out, ...block, ''];
}

export function editConfig(src, { base, model, envVar, setDefault }) {
  const notes = [];
  if (src === null) {
    return {
      text: ['providers:', ...providerLines(2, base, model, envVar), 'model:', '  provider: quotum', `  default: ${model}`, ''].join('\n'),
      notes,
    };
  }
  let lines = src.split('\n');

  const pIdx = lines.findIndex((l) => /^providers:/.test(l));
  if (pIdx < 0) {
    lines = withTrailingBlock(lines, ['providers:', ...providerLines(2, base, model, envVar)]);
  } else if (/^providers:\s*(\{\s*\}|\[\s*\])\s*(#.*)?\r?$/.test(lines[pIdx])) {
    lines.splice(pIdx, 1, 'providers:', ...providerLines(2, base, model, envVar));
  } else {
    const end = blockEnd(lines, pIdx);
    const ind = childIndent(lines, pIdx, end);
    const has = lines.slice(pIdx + 1, end).some((l) => indentOf(l) === ind && /^\s*quotum\s*:/.test(l));
    if (has) notes.push('hermes already has a quotum provider, left as is');
    else lines.splice(pIdx + 1, 0, ...providerLines(ind, base, model, envVar));
  }

  const mIdx = lines.findIndex((l) => /^model:/.test(l));
  if (mIdx < 0) {
    lines = withTrailingBlock(lines, ['model:', '  provider: quotum', `  default: ${model}`]);
  } else {
    const inline = lines[mIdx].replace(/^model:/, '').replace(/#.*$/, '').trim();
    const end = blockEnd(lines, mIdx);
    const ind = inline ? 2 : childIndent(lines, mIdx, end);
    const find = (k) => {
      for (let i = mIdx + 1; i < end; i++) {
        if (indentOf(lines[i]) === ind && new RegExp(`^\\s*${k}\\s*:`).test(lines[i])) return i;
      }
      return -1;
    };
    const val = (i) => (i < 0 ? '' : lines[i].replace(/^\s*\w+\s*:/, '').replace(/\s#.*$/, '').trim().replace(/^["']|["']$/g, ''));
    const provI = find('provider');
    const defI = find('default');
    const oldProv = val(provI);
    const oldDef = inline || val(defI);
    if (oldProv === 'quotum' && oldDef === model) {
      // already ours
    } else if (!setDefault) {
      notes.push(`hermes default model kept: ${[oldProv, oldDef].filter(Boolean).join('/') || '(unset)'}; use --default to switch`);
    } else {
      const p = ' '.repeat(ind);
      if (inline) {
        lines.splice(mIdx, 1, 'model:', `${p}provider: quotum`, `${p}default: ${model}`);
      } else {
        const add = [];
        if (provI >= 0) lines[provI] = `${p}provider: quotum`; else add.push(`${p}provider: quotum`);
        if (defI >= 0) lines[defI] = `${p}default: ${model}`; else add.push(`${p}default: ${model}`);
        lines.splice(mIdx + 1, 0, ...add);
      }
    }
  }
  return { text: lines.join('\n'), notes };
}

export function planHermes({ env, base, model, key, envVar, setDefault }) {
  const dir = hermesDir(env);
  const changes = [];
  const envFile = path.join(dir, '.env');
  const envSrc = read(envFile);
  const envAfter = editEnv(envSrc, envVar, key);
  if (envAfter !== envSrc) changes.push({ path: envFile, before: envSrc, after: envAfter, mode: 0o600 });

  const cfgFile = path.join(dir, 'config.yaml');
  const cfgSrc = read(cfgFile);
  const { text, notes } = editConfig(cfgSrc, { base, model, envVar, setDefault });
  if (text !== cfgSrc) changes.push({ path: cfgFile, before: cfgSrc, after: text });
  return { changes, notes };
}
