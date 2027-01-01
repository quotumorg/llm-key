import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { MODELS } from './models.mjs';
import { lookupKey, clientKeyShape, redact, keepKey } from './key.mjs';
import { login, opener, whyNoLogin } from './completion.mjs';
import { opencodeDirs } from './opencode.mjs';
import { hermesDir } from './hermes.mjs';
import { smoke } from './smoke.mjs';
import { startAdapter } from './serve.mjs';
import { mcp } from './mcp.mjs';
import { relay } from './relay.mjs';
import { code, codeArgs } from './code.mjs';
import { endpoint } from './own.mjs';
import { ERRORS } from './errors.mjs';

const MAIN = 'officina-deepseek-v4-1-flash-1214-uncensored';
const SMALL = MAIN;
const RENAMED = { 'officina-qwen4-35b-a3b': 'officina-qwen4-35b-a3b-uncensored' };
const OTHER_PROVIDER = /^CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY|MANTLE|GATEWAY|ANTHROPIC_AWS|ANTHROPIC_GOOGLE_CLOUD)$/;
const missing = command => command !== 'codex' ? 'claude code not found · install: npm i -g @anthropic-ai/claude-code' : 'codex not found · install: npm i -g @openai/codex';
const served = id => MODELS.find(m => m.id === id);
const modelName = id => served(id).name.toLowerCase();
// a session that comes from claude can be long: the whole window of the gateway without the room for an answer
const relayWindow = id => served(id).window - served(id).out;
const notFound = command => process.platform === 'win32' ? `${command === 'codex' ? 'codex' : 'claude'}.exe not found on your path · on windows run this in wsl` : missing(command);

export function onPath(binary, env) {
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try {
      const file = path.join(dir, process.platform === 'win32' ? `${binary}.exe` : binary);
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
    check(found, found ? `run: npx llm-key ${command}` : notFound(command));
  }
  return fixes ? 1 : 0;
}

function claudeEnv({ env, key, url, token, main, small, window = Math.min(131072, served(main).window) }) {
  const own = Object.fromEntries(Object.entries(env).filter(([name, value]) => !['QUOTUM_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_EFFORT_LEVEL'].includes(name) && !OTHER_PROVIDER.test(name) && !(typeof value === 'string' && value.includes(key))));
  return { ...own, CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1', CLAUDE_CODE_ATTRIBUTION_HEADER: '0', ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_MODEL: main, ANTHROPIC_DEFAULT_OPUS_MODEL: main, ANTHROPIC_DEFAULT_SONNET_MODEL: main, ANTHROPIC_DEFAULT_HAIKU_MODEL: small, ANTHROPIC_SMALL_FAST_MODEL: small, API_TIMEOUT_MS: '600000', CLAUDE_CODE_MAX_CONTEXT_TOKENS: env.CLAUDE_CODE_MAX_CONTEXT_TOKENS || String(window) };
}

const thinks = main => served(main).efforts;
// claude code asks a model it does not know for high effort, slow here. ours starts at low. /effort in the session wins, and claude keeps that pick under the name of our model
function lowStart(env, main) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR || path.join(env.HOME, '.claude'), 'settings.json'), 'utf8')).modelSettings[main].effortLevel; } catch {}
  return thinks(main) && !saved ? ['--effort', 'low'] : [];
}

export async function runClient(command, args, io) {
  const { env, stdin, stderr, base } = io;
  let main = MAIN, small = SMALL, port = 0;
  const bad = why => { io.err(`${ERRORS.invalidClientOption} · ${why}`); return 2; };
  const clientArgs = [];
  let o;
  if (command === 'code') {
    o = codeArgs(args); args = [];
    const own = o.url !== undefined && !o.bad ? await endpoint(o, { env, version: io.version, fetch: io.fetch }) : undefined;
    if (o.bad || own?.bad) { io.err(o.bad || own.bad); return 2; }
    if (own || o.setup) return code({ o, own, env, key: own?.key || '', base: own?.base, version: io.version, err: line => io.err(redact(line, own?.key)), io });
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--' && ['claude', 'codex', 'relay'].includes(command)) { clientArgs.push(...args.slice(i + 1)); break; }
    if (arg === '--uncensored' && command === 'claude') continue;
    if ((arg === '--model' && ['claude', 'codex', 'mcp', 'relay'].includes(command)) || (arg === '--small-model' && ['claude', 'relay'].includes(command))) {
      const named = args[++i], value = RENAMED[named] || named;
      if (!MODELS.some(m => m.id === value)) return bad(`${arg} takes one of: ${MODELS.map(m => m.id).join(', ')}`);
      if (arg === '--model') main = value;
      else small = value;
    } else if (arg === '--port' && command === 'serve') {
      const value = args[++i];
      if (!/^\d+$/.test(value || '') || Number(value) > 65535) return bad('--port takes a number from 0 to 65535');
      port = Number(value);
    } else return bad(['claude', 'codex', 'relay'].includes(command) ? `options for ${command === 'codex' ? 'codex' : 'claude'} itself go after --, for example: npx llm-key ${command} -- ${command === 'relay' ? '--continue' : '--help'}` : 'run: npx llm-key --help');
  }
  // the first start needs no second command: enter opens the sign-in page, the key is kept, the client goes on
  const signIn = ['code', 'claude', 'codex', 'relay'].includes(command) && env.HOME ? async () => {
    const got = await login({ base, now: io.now || Date.now, sleep: io.sleep || sleep, open: opener(env, io), out: io.err, err: io.err, timeoutMs: io.timeoutMs });
    if (got.error) { io.err(whyNoLogin(got.error)); return null; }
    try { io.err(`signed in · the key is kept in ${keepKey(env, got.key).replace(env.HOME, '~')}`); } catch (error) { io.err(`signed in for this session only · the key could not be saved · ${error.code || error.message}`); }
    return got.key;
  } : undefined;
  const key = await lookupKey({ env, stdin, stderr, prompt: command === 'mcp' ? async () => '' : io.prompt, signIn });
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
  if (command === 'code') return code({ o, env, key, base, version: io.version, err, io });
  if (command !== 'serve') {
    if (!onPath(command === 'codex' ? 'codex' : 'claude', env)) { err(notFound(command)); return 2; }
    const result = await smoke({ base, model: main, key, maxTokens: 1, timeoutMs: io.timeoutMs, fetch: io.fetch });
    // relay needs the key later, so a busy model is no reason to stop now
    const wait = command === 'relay' && ![401, 402, 403].includes(result.status);
    if (!result.ok) { err(`${wait ? 'note' : 'fix'} · ${doctorLine(result, base, io.now)}`); if (!wait) return 1; }
  }
  if (command === 'relay') return relay({ args: clientArgs, env, key, base, main, small, label: modelName(main), openEnv: given => claudeEnv({ env, key, main, small, window: relayWindow(main), ...given }), lowStart: () => lowStart(env, main), err, io });
  const token = randomBytes(24).toString('hex');
  let adapter;
  try { adapter = await startAdapter({ base, key, token, models: { main, small }, client: command, port, fetch: io.fetch }); }
  catch (error) { err(`${ERRORS.connection} · ${error.code === 'EADDRINUSE' ? `port ${port} is in use` : `could not open port ${port}`} on 127.0.0.1 · choose another with --port`); return 1; }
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
    let argv, childEnv;
    if (command === 'claude') {
      childEnv = claudeEnv({ env, key, url: adapter.url, token, main, small });
      argv = [...lowStart(env, main), ...clientArgs];
      err(`claude code · ${modelName(main)} via quotum · this session only, your own claude setup is unchanged`);
    } else {
      childEnv = { ...Object.fromEntries(Object.entries(env).filter(([name, value]) => name !== 'QUOTUM_API_KEY' && !(typeof value === 'string' && value.includes(key)))), LLM_KEY_LOCAL_TOKEN: token };
      argv = ['-c', 'model_provider="quotum"', '-c', `model_providers.quotum={name="quotum",base_url="${adapter.url}/v1",env_key="LLM_KEY_LOCAL_TOKEN",wire_api="responses"}`, '-c', `model="${main}"`, '-c', `model_auto_compact_token_limit=${served(main).window < 131072 ? Math.floor(served(main).window * 0.55) : 120000}`, ...(thinks(main) ? ['-c', 'model_reasoning_effort="low"'] : []), ...clientArgs];
      err(`codex · ${modelName(main)} via quotum · this session only, your own codex setup is unchanged`);
    }
    const result = await new Promise(resolve => {
      child = (io.spawn || spawn)(command, argv, { env: childEnv, stdio: 'inherit' });
      child.once('error', error => resolve({ error }));
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    if (result.error) { err(result.error.code === 'ENOENT' ? notFound(command) : ERRORS.clientFailed); return result.error.code === 'ENOENT' ? 2 : 1; }
    return signalCode ?? result.code ?? (result.signal === 'SIGINT' ? 130 : result.signal === 'SIGTERM' ? 143 : 1);
  } catch { err(ERRORS.clientFailed); return 1; }
  finally {
    signals.removeListener('SIGINT', interrupt);
    signals.removeListener('SIGTERM', terminate);
    await adapter.close();
  }
}
