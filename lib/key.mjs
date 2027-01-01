import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { opencodeDirs, opencodeKeyFile } from './opencode.mjs';
import { hermesDir } from './hermes.mjs';

const KEY_RE = /^(qf_|sk-|qk_)[A-Za-z0-9_-]{8,}$/;

export function validKey(key) {
  if (typeof key !== 'string' || key === '') return false;
  return KEY_RE.test(key) || (key.length >= 16 && !/\s/.test(key));
}

export function redact(text, key) {
  if (!key) return String(text);
  return String(text).split(key).join('<key>');
}

export function promptHidden(question, input = process.stdin, output = process.stderr) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output, terminal: !!input.isTTY });
    let muted = false;
    rl._writeToOutput = (s) => { if (!muted) output.write(s); };
    rl.question(question, (answer) => {
      muted = false;
      output.write('\n');
      resolve(answer.trim());
      rl.close();
    });
    muted = true;
    rl.once('close', () => resolve(input.isTTY ? null : ''));
  });
}

export const ownKeyFile = (env) => path.join(env.LLM_KEY_HOME || path.join(env.HOME, '.llm-key'), 'key');

export function keepKey(env, key) {
  const file = ownKeyFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${key}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

export function savedKeys(env) {
  const found = [];
  if (env.HOME) {
    try {
      const key = fs.readFileSync(opencodeKeyFile(env).file, 'utf8').trim();
      if (key) found.push({ from: 'opencode', key });
    } catch {}
    if (!found.length) try {
      const auth = JSON.parse(fs.readFileSync(path.join(opencodeDirs(env).data, 'auth.json'), 'utf8'));
      if (typeof auth.quotum?.key === 'string' && auth.quotum.key) found.push({ from: 'opencode', key: auth.quotum.key });
    } catch {}
    try {
      const source = fs.readFileSync(path.join(hermesDir(env), '.env'), 'utf8');
      const value = source.match(/^(?:export\s+)?QUOTUM_API_KEY\s*=\s*(.*)$/m)?.[1]?.trim();
      if (value) found.push({ from: 'hermes', key: value.replace(/^(["'])(.*)\1$/, '$2') });
    } catch {}
    try {
      const key = fs.readFileSync(ownKeyFile(env), 'utf8').trim();
      if (key) found.push({ from: 'llm-key', key });
    } catch {}
  }
  return found;
}

export const keyHint = (key) => `${key.slice(0, 3)}…${key.slice(-4)}`;

export async function lookupKey({ env, stdin, stderr, prompt = promptHidden, signIn }) {
  if (env.QUOTUM_API_KEY) return env.QUOTUM_API_KEY;
  const saved = savedKeys(env)[0];
  if (saved) return saved.key;
  if (!stdin.isTTY) return '';
  const typed = await prompt(signIn ? 'no key yet · press enter to sign in for a free one, or paste yours: ' : 'paste your quotum key: ', stdin, stderr);
  return typed === '' && signIn ? await signIn() : typed;
}

export function clientKeyShape(key) {
  return typeof key === 'string' && key.length >= 16 && /^(qf_|qk_|sk-|VENICE_)[A-Za-z0-9_-]+$/.test(key);
}
