import fs from 'node:fs';
import path from 'node:path';
import { MODELS } from './models.mjs';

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

function providerLines(ind, base, model, envVar, models) {
  const p = ' '.repeat(ind);
  const c = ' '.repeat(ind + 2);
  return [
    `${p}quotum:`,
    `${c}api: ${base}`,
    `${c}key_env: ${envVar}`,
    `${c}transport: chat_completions`,
    `${c}default_model: ${model}`,
    `${c}models:`,
    ...models.flatMap(({ id, name }) => [`${c}  - id: ${JSON.stringify(id)}`, `${c}    name: ${JSON.stringify(name)}`]),
  ];
}

function withTrailingBlock(lines, block) {
  const out = lines.slice();
  while (out.length && out[out.length - 1] === '') out.pop();
  return [...out, ...block, ''];
}

export function editConfig(src, { base, model, envVar, setDefault, models = MODELS }) {
  const notes = [];
  if (src === null) {
    return {
      text: ['providers:', ...providerLines(2, base, model, envVar, models), 'model:', '  provider: quotum', `  default: ${model}`, ''].join('\n'),
      notes,
    };
  }
  let lines = src.split('\n');

  const pIdx = lines.findIndex((l) => /^providers:/.test(l));
  if (pIdx < 0) {
    lines = withTrailingBlock(lines, ['providers:', ...providerLines(2, base, model, envVar, models)]);
  } else if (/^providers:\s*(\{\s*\}|\[\s*\])\s*(#.*)?\r?$/.test(lines[pIdx])) {
    lines.splice(pIdx, 1, 'providers:', ...providerLines(2, base, model, envVar, models));
  } else {
    const end = blockEnd(lines, pIdx);
    const ind = childIndent(lines, pIdx, end);
    const has = lines.slice(pIdx + 1, end).some((l) => indentOf(l) === ind && /^\s*quotum\s*:/.test(l));
    if (has) notes.push('hermes already has a quotum provider, left as is');
    else lines.splice(pIdx + 1, 0, ...providerLines(ind, base, model, envVar, models));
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

function editDelegation(src, model) {
  const lines = src.split('\n');
  const start = lines.findIndex((line) => /^delegation:/.test(line));
  if (start < 0) return withTrailingBlock(lines, ['delegation:', '  provider: quotum', `  model: ${model}`]).join('\n');
  const flow = lines[start].match(/^delegation:\s*\{(.*)\}\s*(#.*)?\r?$/);
  if (flow) {
    const entries = [];
    let quote = '', depth = 0, offset = 0;
    for (let i = 0; i < flow[1].length; i++) {
      const c = flow[1][i];
      if (quote) {
        if (c === '\\' && quote === '"') i++;
        else if (c === quote) {
          if (quote === "'" && flow[1][i + 1] === "'") i++;
          else quote = '';
        }
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') depth--;
      else if (c === ',' && depth === 0) {
        entries.push(flow[1].slice(offset, i).trim());
        offset = i + 1;
      }
    }
    entries.push(flow[1].slice(offset).trim());
    lines.splice(start, 1, `delegation:${flow[2] ? ' ' + flow[2] : ''}`, ...entries.filter(Boolean).map((entry) => `  ${entry}`));
  } else if (/^delegation:\s*(null|~)?\s*(#.*)?\r?$/.test(lines[start])) {
    lines[start] = lines[start].replace(/^(delegation:)\s*(null|~)?\s*/, '$1 ').trimEnd();
  }
  const end = blockEnd(lines, start);
  const ind = childIndent(lines, start, end);
  const p = ' '.repeat(ind);
  const add = [];
  for (const [key, value] of [['provider', 'quotum'], ['model', model]]) {
    const index = lines.findIndex((line, i) => i > start && i < end && indentOf(line) === ind && new RegExp(`^\\s*${key}\\s*:`).test(line));
    if (index < 0) add.push(`${p}${key}: ${value}`);
    else lines[index] = `${p}${key}: ${value}`;
  }
  lines.splice(start + 1, 0, ...add);
  return lines.join('\n');
}

export function planHermes({ env, base, model, key, envVar, setDefault, subagent, models }) {
  const dir = hermesDir(env);
  const changes = [];
  const envFile = path.join(dir, '.env');
  const envSrc = read(envFile);
  const envAfter = editEnv(envSrc, envVar, key);
  if (envAfter !== envSrc) changes.push({ path: envFile, before: envSrc, after: envAfter, mode: 0o600 });

  const cfgFile = path.join(dir, 'config.yaml');
  const cfgSrc = read(cfgFile);
  const { text, notes } = editConfig(cfgSrc, { base, model, envVar, setDefault, models });
  const after = subagent ? editDelegation(text, model) : text;
  if (after !== cfgSrc) changes.push({ path: cfgFile, before: cfgSrc, after });
  return { changes, notes };
}
