import fs from 'node:fs';
import path from 'node:path';
import { validKey, redact, promptHidden } from './key.mjs';
import { smoke } from './smoke.mjs';
import { opencodeDirs, planOpencode } from './opencode.mjs';
import { hermesDir, planHermes } from './hermes.mjs';

export const BASE = process.env.LLM_KEY_BASE || 'https://api.quotum.org/v1';
export const MODEL = 'officina-deepseek-v4-1-flash-1214-uncensored';
export const PROVIDER_ID = 'quotum';
export const ENV_VAR = 'QUOTUM_API_KEY';
export const VERSION = '0.1.0';
const FREE_URL = 'https://app.quotum.org/free';

const HELP = `llm-key ${VERSION}
deepseek v4.1 flash 1214 in opencode and hermes · one command

usage: llm-key [--default] [--dry-run] [--help] [--version]

  --default   switch the default model of opencode and hermes to ${PROVIDER_ID}/${MODEL}
  --dry-run   show what would change, write nothing
  --help      this text
  --version   print the version

key: $${ENV_VAR} or paste it when asked · free key: ${FREE_URL}
undo: restore the *.bak files next to each written file
`;

function onPath(bin, env) {
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try {
      fs.accessSync(path.join(dir, bin), fs.constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}

export function detect(env) {
  const oc = opencodeDirs(env);
  return {
    opencode: fs.existsSync(oc.config) || fs.existsSync(oc.data) || onPath('opencode', env),
    hermes: fs.existsSync(hermesDir(env)) || onPath('hermes', env),
  };
}

export function diff(before, after) {
  const a = before === null ? [] : before.split('\n');
  const b = after.split('\n');
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push(`  ${a[i]}`); i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { out.push(`+ ${b[j]}`); j++; }
    else { out.push(`- ${a[i]}`); i++; }
  }
  return out.join('\n');
}

function backup(file, ts) {
  if (!fs.existsSync(file)) return;
  const bak = fs.existsSync(`${file}.bak`) ? `${file}.bak.${ts}` : `${file}.bak`;
  fs.copyFileSync(file, bak);
  fs.chmodSync(bak, fs.statSync(file).mode & 0o777);
}

function apply(change, ts) {
  fs.mkdirSync(path.dirname(change.path), { recursive: true });
  backup(change.path, ts);
  fs.writeFileSync(change.path, change.after, change.mode ? { mode: change.mode } : undefined);
  if (change.mode) fs.chmodSync(change.path, change.mode);
}

export async function run(argv, io = {}) {
  const env = io.env || process.env;
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const stdin = io.stdin || process.stdin;
  let key = '';
  const out = (s) => stdout.write(redact(s, key) + '\n');
  const err = (s) => stderr.write(redact(s, key) + '\n');

  const flags = new Set();
  for (const a of argv) {
    if (!['--default', '--dry-run', '--help', '-h', '--version', '-v'].includes(a)) {
      err(`unknown option: ${a}`);
      stderr.write(HELP);
      return 2;
    }
    flags.add(a);
  }
  if (flags.has('--help') || flags.has('-h')) { stdout.write(HELP); return 0; }
  if (flags.has('--version') || flags.has('-v')) { out(VERSION); return 0; }
  const dry = flags.has('--dry-run');
  const setDefault = flags.has('--default');
  const base = (env.LLM_KEY_BASE || 'https://api.quotum.org/v1').replace(/\/+$/, '');

  key = (env[ENV_VAR] || '').trim();
  if (!key) {
    err(`no key? get a free one: ${FREE_URL}`);
    key = await (io.prompt || promptHidden)('paste your quotum key (qf_… or seat key): ', stdin, stderr);
  }
  if (!validKey(key)) {
    key = '';
    err('that does not look like a key');
    err(`get a free key: ${FREE_URL}`);
    return 1;
  }

  const res = await smoke({ base, model: MODEL, key, timeoutMs: io.timeoutMs || 60000 });
  if (!res.ok) { err(res.line); return 1; }
  out(res.line);

  const found = detect(env);
  const targets = ['opencode', 'hermes'];
  if (!found.opencode) out('opencode not found, config written anyway · install: npm i -g opencode-ai');
  if (!found.hermes) out('hermes not found, config written anyway · install: https://hermes-agent.nousresearch.com');

  const ts = Math.floor(Date.now() / 1000);
  const opts = { env, base, model: MODEL, key, envVar: ENV_VAR, setDefault };
  for (const name of targets) {
    const { changes, notes } = name === 'opencode' ? planOpencode(opts) : planHermes(opts);
    for (const n of notes) out(n);
    if (dry) {
      for (const c of changes) {
        out(`--- ${c.path}${c.before === null ? ' (new)' : ''}`);
        out(diff(c.before === null ? null : redact(c.before, key), redact(c.after, key)));
      }
      out(`${name} · would write ${changes.map((c) => c.path).join(' · ') || 'nothing'}`);
    } else {
      for (const c of changes) apply(c, ts);
      out(changes.length ? `${name} · wrote ${changes.map((c) => c.path).join(' · ')}` : `${name} · already set`);
    }
  }
  if (dry) out('dry run · nothing written');
  if (targets.includes('opencode')) out(`run: opencode   (model ${PROVIDER_ID}/${MODEL})`);
  if (targets.includes('hermes')) out('run: hermes');
  return 0;
}
