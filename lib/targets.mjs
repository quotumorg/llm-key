import fs from 'node:fs';
import path from 'node:path';

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

const append = (src, block) => (src || '') + (src && !src.endsWith('\n') ? '\n' : '') + block;
const result = (file, before, after, notes = []) => ({ changes: after === before ? [] : [{ path: file, before, after }], notes });

export function planAider({ env, base, model }) {
  const file = path.join(env.HOME, '.aider.conf.yml');
  const src = read(file);
  let after = src || '';
  const notes = ['aider · run: export OPENAI_API_KEY="$QUOTUM_API_KEY"'];
  const wanted = { 'openai-api-base': base, model: `openai/${model}` };
  if (src && (/^\s*[\[{]/.test(src) || /^(?:---|\.\.\.|\s*[^#\n]+[&*!|>])/m.test(src))) {
    return result(file, src, src, [...notes, `aider · unsupported yaml, paste these settings manually:\n${Object.entries(wanted).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}`]);
  }
  for (const [key, value] of Object.entries(wanted)) {
    if (new RegExp(`^(?:${key}|"${key}"|'${key}')\\s*:`, 'm').test(after)) notes.push(`aider · set ${key}: ${value}`);
    else after = append(after, `${key}: ${JSON.stringify(value)}\n`);
  }
  return result(file, src, after, notes);
}

export function planContinue({ env, base, model }) {
  const file = path.join(env.HOME, '.continue/config.yaml');
  const src = read(file);
  const entry = ['  - name: quotum', '    provider: openai', `    model: ${JSON.stringify(model)}`, `    apiBase: ${JSON.stringify(base)}`, '    apiKey: "${{ secrets.QUOTUM_API_KEY }}"'];
  const manual = () => result(file, src, src, [`continue · unsupported yaml, paste this entry under models:\n${entry.join('\n')}`]);
  if (src && (/^\s*[\[{]/.test(src) || /^(?:---|\.\.\.)|[&*!]|^[^#\n]*:\s*[|>]/m.test(src))) return manual();
  const lines = (src || '').split('\n');
  const starts = lines.flatMap((line, i) => /^models\s*:/.test(line) ? [i] : []);
  if (starts.length > 1 || lines.some((line) => /^(?:"models"|'models')\s*:/.test(line))) return manual();
  if (!starts.length) return result(file, src, append(src, `models:\n${entry.join('\n')}\n`));
  const start = starts[0];
  if (!/^models\s*:\s*(?:\[\s*\])?\s*(#.*)?$/.test(lines[start])) return manual();
  let end = start + 1;
  while (end < lines.length && !/^[^\s#]/.test(lines[end])) end++;
  const body = lines.slice(start + 1, end);
  for (const line of body) {
    const match = line.match(/^\s*(?:-\s+)?apiBase\s*:\s*(.*?)\s*(?:\s#.*)?$/);
    if (match && match[1].replace(/^["']|["']$/g, '') === base) return result(file, src, src);
  }
  if (body.some((line) => line.trim() && !/^\s*#/.test(line) && !/^  (?:- |  \w)/.test(line))) return manual();
  lines[start] = lines[start].replace(/\[\s*\]/, '').trimEnd();
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, ...entry);
  let after = lines.join('\n');
  if (!after.endsWith('\n')) after += '\n';
  return result(file, src, after);
}

export function clineInstructions(base, model) {
  return `provider: OpenAI Compatible\nbase url: ${base}\nmodel id: ${model}\nkey: paste the value from your QUOTUM_API_KEY env`;
}
