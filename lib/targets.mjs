import fs from 'node:fs';
import path from 'node:path';

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

const SHIFTED = /^\ufeff["']?(?:models?|openai-api-\w+)["']?\s*:|^\ufeff?(?:[ \t]*(?:#.*)?\r?\n)*[ \t]+[^\s#]/;
const append = (src, block) => (src || '') + (src && !src.endsWith('\n') ? '\n' : '') + block;
const result = (file, before, after, notes = []) => ({ changes: after === before ? [] : [{ path: file, before, after }], notes, paste: notes.some((n) => /unsupported yaml|not touched/.test(n)) });

export function planAider({ env, base, model, key }) {
  const file = path.join(env.HOME, '.aider.conf.yml');
  const src = read(file);
  let after = src || '';
  const notes = ['aider · run: export OPENAI_API_KEY="$QUOTUM_API_KEY"'];
  const wanted = { 'openai-api-base': base, model: `openai/${model}` };
  if (src && (SHIFTED.test(src) || /^\s*[\[{]/.test(src) || /^(?:---|\.\.\.|\s*[^#\n]+[&*!|>])/m.test(src))) {
    return result(file, src, src, [...notes, `aider · unsupported yaml, paste these settings manually:\n${Object.entries(wanted).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}`]);
  }
  const current = (name) => src?.match(new RegExp(`^(["']?)${name}\\1\\s*:(.*)$`, 'm'))?.[2].replace(/\s#.*$/, '').trim().replace(/^["']|["']$/g, '');
  const own = Object.entries({ 'openai-api-key': key, ...wanted }).filter(([name, value]) => ![undefined, value].includes(current(name))).map(([name]) => name);
  if (own.length) notes.push(`aider · not touched, ${file} has its own ${own.join(' and ')}. for the quotum defaults:`);
  if (own.includes('openai-api-key')) notes.push('aider · set openai-api-key: your quotum key');
  for (const [name, value] of Object.entries(wanted)) {
    if (current(name) === value) continue;
    if (own.length) notes.push(`aider · set ${name}: ${value}`);
    else after = append(after, `${name}: ${JSON.stringify(value)}\n`);
  }
  return result(file, src, after, notes);
}

export function planContinue({ env, base, model }) {
  const file = path.join(env.HOME, '.continue/config.yaml');
  const src = read(file);
  const entry = ['  - name: quotum', '    provider: openai', `    model: ${JSON.stringify(model)}`, `    apiBase: ${JSON.stringify(base)}`, '    apiKey: "${{ secrets.QUOTUM_API_KEY }}"'];
  const manual = () => result(file, src, src, [`continue · unsupported yaml, paste this entry under models:\n${entry.join('\n')}`]);
  if (src && (SHIFTED.test(src) || /^\s*[\[{]/.test(src) || /^(?:---|\.\.\.)|[&*!]|^[^#\n]*:\s*[|>]/m.test(src))) return manual();
  const lines = (src || '').split('\n');
  const starts = lines.flatMap((line, i) => /^models\s*:/.test(line) ? [i] : []);
  if (starts.length > 1 || lines.some((line) => /^(?:"models"|'models')\s*:/.test(line))) return manual();
  if (!starts.length) return result(file, src, append(src || 'name: Local Config\nversion: 1.0.0\nschema: v1\n', `models:\n${entry.join('\n')}\n`));
  const start = starts[0];
  if (!/^models\s*:\s*(?:\[\s*\])?\s*(#.*)?$/.test(lines[start])) return manual();
  const flat = /^-/.test(lines.slice(start + 1).find((line) => /^\s*[^\s#]/.test(line)) || '');
  let end = start + 1;
  while (end < lines.length && (!/^[^\s#]/.test(lines[end]) || flat && /^-/.test(lines[end]))) end++;
  const body = lines.slice(start + 1, end).map((line) => flat ? `  ${line}` : line);
  for (const line of body) {
    const match = line.match(/^\s*(?:-\s+)?apiBase\s*:\s*(.*?)\s*(?:\s#.*)?$/);
    if (match && match[1].replace(/^["']|["']$/g, '') === base) return result(file, src, src);
  }
  if (body.some((line) => line.trim() && !/^\s*#/.test(line) && !/^  (?:- |  \w)/.test(line))) return manual();
  lines[start] = lines[start].replace(/\[\s*\]/, '').trimEnd();
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, ...entry.map((line) => flat ? line.slice(2) : line));
  let after = lines.join('\n');
  if (!after.endsWith('\n')) after += '\n';
  return result(file, src, after);
}

export function clineInstructions(base, model) {
  return `provider: OpenAI Compatible\nbase url: ${base}\nmodel id: ${model}\nkey: paste the value from your QUOTUM_API_KEY env`;
}
