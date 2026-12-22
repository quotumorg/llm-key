import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { opencodeDirs } from './opencode.mjs';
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
    rl.once('close', () => resolve(''));
  });
}

export async function lookupKey({ env, stdin, stderr, prompt = promptHidden }) {
  if (env.QUOTUM_API_KEY) return env.QUOTUM_API_KEY;
  if (env.HOME) {
    try {
      const auth = JSON.parse(fs.readFileSync(path.join(opencodeDirs(env).data, 'auth.json'), 'utf8'));
      if (typeof auth.quotum?.key === 'string' && auth.quotum.key) return auth.quotum.key;
    } catch {}
    try {
      const source = fs.readFileSync(path.join(hermesDir(env), '.env'), 'utf8');
      const value = source.match(/^(?:export\s+)?QUOTUM_API_KEY\s*=\s*(.*)$/m)?.[1]?.trim();
      if (value) return value.replace(/^(["'])(.*)\1$/, '$2');
    } catch {}
  }
  return stdin.isTTY ? await prompt('paste your quotum key: ', stdin, stderr) : '';
}

export function clientKeyShape(key) {
  return typeof key === 'string' && key.length >= 16 && /^(qf_|qk_|sk-)[A-Za-z0-9_-]+$/.test(key);
}
