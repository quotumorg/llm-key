import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { MODELS } from './models.mjs';
import { lookupKey, clientKeyShape, redact } from './key.mjs';
import { opencodeDirs } from './opencode.mjs';
import { hermesDir } from './hermes.mjs';
import { smoke } from './smoke.mjs';
import { startAdapter } from './serve.mjs';
import { mcp } from './mcp.mjs';
import { ERRORS } from './errors.mjs';

const MAIN = 'officina-deepseek-v4-1-flash-1214-uncensored';
const SMALL = 'officina-qwen4-35b-a3b';
const missing = command => command === 'claude' ? 'claude code not found · install: npm i -g @anthropic-ai/claude-code' : 'codex not found · install: npm i -g @openai/codex';
const modelName = id => MODELS.find(m => m.id === id).name.toLowerCase();

export function onPath(binary, env) {
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try {
      const file = path.join(dir, binary);
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return true;
    } catch {}
  }
  return false;
}

export function doctorLine(result, base, now = Date.now) {
  if (result.ok) return result.line;
  const busy = 'the free models are busy right now · retry in a minute, nothing is wrong with your key';
  if (result.code === ERRORS.officinaBusy || result.code === ERRORS.freeQueueFull) return busy;
  if (result.code === ERRORS.freeBusy) return 'this key has another call running · free keys run one call at a time, retry when it ends';
  if (result.code === ERRORS.invalidKey || result.status === 401) return 'copy the key again whole · run: npx llm-key login';
  if (result.code === ERRORS.freeJoinDiscord) return 'join the quotum discord at https://quotum.org/discord, then run llm-key login again';
  if (result.code === ERRORS.freeGuildUnavailable) return 'could not check discord membership right now · try again in a minute';
  const reset = Date.parse(result.reset), at = now();
  if (reset > at) {
    const minutes = Math.ceil((reset - at) / 60000);
    return `free tokens for today are used up · they renew at ${new Date(reset).toISOString().slice(11, 16)} utc, in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }
  if (result.code === ERRORS.freeDailyCap) return 'free tokens for today are used up · they renew at 00:00 utc';
  if (result.status === 429) return busy;
  if (!result.status) return `could not reach ${base}`;
  return result.line;
}

function configUrls(env) {
  const sources = ['OPENAI_BASE_URL', 'OPENAI_API_BASE', 'ANTHROPIC_BASE_URL', 'LLM_KEY_BASE'].map(name => ({ text: env[name] || '', anthropic: name === 'ANTHROPIC_BASE_URL' }));
  if (!env.HOME) return sources;
  const config = opencodeDirs(env).config;
  for (const [file, anthropic] of [[path.join(config, 'opencode.json'), false], [path.join(config, 'opencode.jsonc'), false], [path.join(hermesDir(env), 'config.yaml'), false], [path.join(env.HOME, '.codex', 'config.toml'), false], [path.join(env.HOME, '.claude/settings.json'), true]]) {
    try { sources.push({ text: fs.readFileSync(file, 'utf8'), anthropic }); } catch {}
  }
  return sources;
}

function invalidQuotumUrls({ text, anthropic }) {
  return (text.match(/https?:\/\/api\.quotum\.org\b[^\s"'<>\\,}\]]*/gi) || []).filter(value => {
    try {
      const url = new URL(value);
      return url.hostname === 'api.quotum.org' && !((url.pathname === '/' && anthropic) || url.pathname === '/v1' || url.pathname === '/v1/');
    } catch { return true; }
  });
}

async function doctor({ env, key, base, main, out, io }) {
  let fixes = 0;
  const check = (ok, line) => { out(`${ok ? 'ok' : 'fix'} · ${line}`); if (!ok) fixes++; };
  const shape = clientKeyShape(key);
  check(shape, shape ? 'quotum key found' : 'the key looks cut off, copy it again whole');
  const invalid = configUrls(env).flatMap(invalidQuotumUrls).length;
  for (let i = 0; i < invalid; i++) check(false, 'use https://api.quotum.org/v1');
  if (!invalid) check(true, 'base urls');
  if (env.ANTHROPIC_API_KEY) check(false, 'ANTHROPIC_API_KEY overrides claude code\'s login and makes it ask "use this api key?"; llm-key claude removes it for its session only');
  else check(true, 'claude code session auth');
  if (shape) {
    const result = await smoke({ base, model: main, key, maxTokens: 1, timeoutMs: io.timeoutMs, fetch: io.fetch });
    check(result.ok, result.ok ? `${modelName(main)} via quotum` : doctorLine(result, base, io.now));
  }
  for (const command of ['claude', 'codex']) {
    const found = onPath(command, env);
    check(found, found ? `run: npx llm-key ${command}` : missing(command));
  }
  return fixes ? 1 : 0;
}

export async function runClient(command, args, io) {
  const { env, stdin, stderr, base } = io;
  let main = MAIN, small = SMALL, port = 0, uncensored = false, explicitSmall = false;
  const clientArgs = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--' && ['claude', 'codex'].includes(command)) { clientArgs.push(...args.slice(i + 1)); break; }
    if (arg === '--uncensored' && command === 'claude') { uncensored = true; continue; }
    if ((arg === '--model' && ['claude', 'codex', 'mcp'].includes(command)) || (arg === '--small-model' && command === 'claude')) {
      const value = args[++i];
      if (!MODELS.some(m => m.id === value)) { io.err(ERRORS.invalidClientOption); return 2; }
      if (arg === '--model') main = value;
      else { small = value; explicitSmall = true; }
    } else if (arg === '--port' && command === 'serve') {
      const value = args[++i];
      if (!/^\d+$/.test(value || '') || Number(value) > 65535) { io.err(ERRORS.invalidClientOption); return 2; }
      port = Number(value);
    } else { io.err(ERRORS.invalidClientOption); return 2; }
  }
  if (uncensored && !explicitSmall) small = `${SMALL}-uncensored`;
  const key = await lookupKey({ env, stdin, stderr, prompt: command === 'mcp' ? async () => '' : io.prompt });
  const out = line => io.out(redact(line, key)), err = line => io.err(redact(line, key));
  if (command === 'mcp') return mcp({ base, key, model: main, input: stdin, output: io.stdout, err, fetch: io.fetch, timeoutMs: io.timeoutMs });
  if (!key) { err('no key · run: npx llm-key login'); return 2; }
  if (command === 'doctor') return doctor({ env, key, base, main, out, io });
  if (!clientKeyShape(key)) { err('fix · the key looks cut off, copy it again whole'); return 2; }
  if (command === 'cursor') {
    out('openai api key · your quotum key (paste it whole, it starts with qf_ or qk_)');
    out(`override openai base url · ${base}`);
    out(`add model · ${main}`);
    out('then quit cursor fully and reopen it, a reload is not enough');
    out('cursor calls the base url from its own servers, so a local adapter or 127.0.0.1 url does not work there');
    return 0;
  }
  if (command !== 'serve') {
    if (!onPath(command, env)) { err(missing(command)); return 2; }
    const result = await smoke({ base, model: main, key, maxTokens: 1, timeoutMs: io.timeoutMs, fetch: io.fetch });
    if (!result.ok) { err(`fix · ${doctorLine(result, base, io.now)}`); return 1; }
  }
  const token = randomBytes(24).toString('hex');
  let adapter;
  try { adapter = await startAdapter({ base, key, token, models: { main, small }, client: command, port, fetch: io.fetch }); }
  catch { err(ERRORS.connection); return 1; }
  const signals = io.signals || process;
  let child, signalCode, resolveStopped;
  const stopped = command === 'serve' ? new Promise(resolve => { resolveStopped = resolve; }) : null;
  const stop = signal => {
    signalCode = signal === 'SIGINT' ? 130 : 143;
    void adapter.close();
    if (child) child.kill(signal);
    resolveStopped?.();
  };
  const interrupt = () => stop('SIGINT'), terminate = () => stop('SIGTERM');
  signals.on('SIGINT', interrupt);
  signals.on('SIGTERM', terminate);
  try {
    if (command === 'serve') {
      out(`anthropic base url · ${adapter.url}`);
      out(`openai responses base url · ${adapter.url}/v1`);
      out(`token: ${token}`);
      await stopped;
      return signalCode;
    }
    const childEnv = Object.fromEntries(Object.entries(env).filter(([name, value]) => name !== 'QUOTUM_API_KEY' && !(typeof value === 'string' && value.includes(key))));
    let argv;
    if (command === 'claude') {
      delete childEnv.ANTHROPIC_API_KEY;
      Object.assign(childEnv, { ANTHROPIC_BASE_URL: adapter.url, ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_MODEL: main, ANTHROPIC_DEFAULT_OPUS_MODEL: main, ANTHROPIC_DEFAULT_SONNET_MODEL: main, ANTHROPIC_DEFAULT_HAIKU_MODEL: small, ANTHROPIC_SMALL_FAST_MODEL: small, API_TIMEOUT_MS: '600000', CLAUDE_CODE_MAX_CONTEXT_TOKENS: env.CLAUDE_CODE_MAX_CONTEXT_TOKENS || '131072' });
      argv = clientArgs;
      err(`claude code · ${modelName(main)} via quotum · this session only, your own claude setup is unchanged`);
    } else {
      childEnv.LLM_KEY_LOCAL_TOKEN = token;
      argv = ['-c', 'model_provider="quotum"', '-c', `model_providers.quotum={name="quotum",base_url="${adapter.url}/v1",env_key="LLM_KEY_LOCAL_TOKEN",wire_api="responses"}`, '-c', `model="${main}"`, '-c', 'model_auto_compact_token_limit=120000', ...clientArgs];
      err(`codex · ${modelName(main)} via quotum · this session only, your own codex setup is unchanged`);
    }
    const result = await new Promise(resolve => {
      child = (io.spawn || spawn)(command, argv, { env: childEnv, stdio: 'inherit' });
      child.once('error', error => resolve({ error }));
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    if (result.error) { err(result.error.code === 'ENOENT' ? missing(command) : ERRORS.clientFailed); return result.error.code === 'ENOENT' ? 2 : 1; }
    return signalCode ?? result.code ?? (result.signal === 'SIGINT' ? 130 : result.signal === 'SIGTERM' ? 143 : 1);
  } catch { err(ERRORS.clientFailed); return 1; }
  finally {
    signals.removeListener('SIGINT', interrupt);
    signals.removeListener('SIGTERM', terminate);
    await adapter.close();
  }
}
