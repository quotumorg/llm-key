import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { startAdapter } from './serve.mjs';
import { look, relayCard } from './look.mjs';
import { ERRORS } from './errors.mjs';

export const GO_ON = 'The previous model hit its limit in the middle of this work. Go on from where it stopped, in the language of this conversation.';
const HEARD = ['UserPromptSubmit', 'Stop', 'StopFailure'];
const set = names => new Set(names.split(' '));
// options of claude code by what follows them: nothing, one value, maybe a value, a list
const NONE = set('--allow-account-switch --allow-dangerously-skip-permissions --ax-screen-reader --brief --chrome -c --continue --dangerously-skip-permissions --disable-slash-commands --exclude-dynamic-system-prompt-sections --fork-session --forward-subagent-text -h --help --ide --include-hook-events --include-partial-messages --no-chrome -p --print --replay-user-messages --restricted --strict-mcp-config --verbose -v --version');
const ONE = set('--agent --agents --append-system-prompt --autocompact --debug-file --effort --environment --fallback-model --json-schema --max-budget-usd --model -n --name --output-format --permission-mode --permission-prompts --plugin-dir --plugin-url --remote-control-session-name-prefix --session-id --setting-sources --settings --system-prompt --system-prompt-snapshot');
const LIST = set('--add-dir --allowedTools --allowed-tools --betas --disallowedTools --disallowed-tools --file --mcp-config --tools');
const REFUSED = set('--bare --bg --background --cloud --desktop --input-format --no-session-persistence --safe-mode --teleport --tmux');
const ONCE = set('-c --continue --fork-session --from-pr --permission-mode -r --resume --session-id --settings -w --worktree');
const CLAUDE_ONLY = set('--betas --effort --fallback-model --model');
const COMMANDS = set('agents auth config doctor install mcp plugin plugins setup-token update upgrade');
const PLAN_WORDS = /\bhit your\b.{0,40}\blimit\b|\busage limit reached\b/i;
const FEW = 5 * 60000;

export function readArgs(args) {
  const parts = [], words = [];
  args = args.flatMap(arg => /^-[cphv]{2,}$/.test(arg) ? [...arg.slice(1)].map(letter => `-${letter}`) : [arg]);
  for (let i = 0; i < args.length;) {
    const arg = args[i++];
    if (arg === '--') { words.push(...args.slice(i)); break; }
    if (!/^-./.test(arg)) { words.push(arg); continue; }
    const name = arg.split('=')[0], tokens = [arg];
    const value = () => i < args.length && !args[i].startsWith('-');
    if (name === arg && !NONE.has(name)) {
      if (LIST.has(name)) while (value()) tokens.push(args[i++]);
      else if (value() || ONE.has(name) && i < args.length) tokens.push(args[i++]);
    }
    parts.push({ name, tokens, value: name === arg ? tokens[1] : arg.slice(name.length + 1), known: [NONE, ONE, LIST, REFUSED, ONCE].some(names => names.has(name)) });
  }
  return { parts, words };
}

function lastError(file, said, since) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const { size } = fs.fstatSync(fd), start = Math.max(0, size - 262144), buffer = Buffer.alloc(size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      for (const line of buffer.toString('utf8').split('\n').reverse()) {
        if (!line.includes('"isApiErrorMessage":true')) continue;
        const row = JSON.parse(line);
        return said && row.message?.content?.[0]?.text === said || Date.parse(row.timestamp) >= since ? row : null;
      }
    } finally { fs.closeSync(fd); }
  } catch {}
  return null;
}

// only a plan that is used up counts. a short "try again in a moment" has the same error name, so the transcript decides
export async function planLimit({ error, transcript_path: file, last_assistant_message: said = '' }, wait = sleep, now = Date.now) {
  const since = now() - 5000;
  if (error === 'billing_error') return { until: 0 };
  if (error !== 'rate_limit') return null;
  for (let i = 0; i < 10; i++) {
    const row = lastError(file, said, since), info = row?.apiErrorParams?.rate_limit_info;
    if (row?.apiError) return row.apiError === 'usage_limit_reached' ? { until: (info?.resetsAt || 0) * 1000, kind: info?.rateLimitType } : null;
    await wait(100);
  }
  return PLAN_WORDS.test(said) ? { until: 0 } : null;
}

async function listen(hear) {
  const secret = `/${randomBytes(24).toString('hex')}`;
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== secret) { res.writeHead(404, { connection: 'close' }).end(); return; }
    let raw = '', reply = {};
    try {
      req.setEncoding('utf8');
      for await (const chunk of req) raw += chunk;
      reply = await hear(JSON.parse(raw)) || {};
    } catch {}
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { url: `http://127.0.0.1:${server.address().port}${secret}`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); }) };
}

function writeSettings(dir, url, given) {
  const own = given ? JSON.parse(/^\s*\{/.test(given) ? given : fs.readFileSync(given, 'utf8')) : {};
  const hooks = { ...own.hooks };
  for (const name of HEARD) hooks[name] = [...hooks[name] || [], { hooks: [{ type: 'http', url, timeout: 5 }] }];
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ ...own, hooks }), { mode: 0o600 });
  return file;
}

export function clock(at, now) {
  const time = new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return at - now < 20 * 3600000 ? time : `${new Date(at).toLocaleDateString('en-GB', { weekday: 'short' }).toLowerCase()} ${time}`;
}

export async function relay({ args, env, key, base, main, small, label, openEnv, lowStart, err, io }) {
  const { parts, words } = readArgs(args);
  const refused = parts.find(part => REFUSED.has(part.name));
  if (COMMANDS.has(words[0])) { err(`${ERRORS.invalidClientOption} · relay follows a session, run claude ${words[0]} without it`); return 2; }
  if (refused) { err(`${ERRORS.invalidClientOption} · relay follows a session in this terminal, claude's ${refused.name} does not run there`); return 2; }
  const has = (...names) => parts.some(part => names.includes(part.name));
  const { setTimeout: later = setTimeout, clearTimeout: cancel = clearTimeout } = io.timers || {};
  const now = io.now || Date.now, signals = io.signals || process, stdout = io.stdout || process.stdout;
  const print = has('-p', '--print'), held = print && parts.findLast(part => part.name === '--output-format')?.value !== 'stream-json';
  const legs = [];
  let child, next, session, root, mode, model, kind, until = 0, tried = 0, misses = 0, stuck = false, told = true, timer, ended, hearing, killers = [];

  // claude draws the old conversation over a printed line at once, so it is shown again inside, under the message
  const say = (leg, line) => { err(line); if (!print) leg.said = line; };
  const swap = (plan, wait = 150) => {
    if (next || ended) return;
    next = plan;
    const leaving = child;
    if (!print) killers = [later(() => leaving.kill('SIGTERM'), wait), later(() => leaving.kill('SIGKILL'), 5000)];
  };
  const back = () => {
    if (legs.at(-1).place !== 'open' || !stuck || !until || now() < until || tried === until) return;
    tried = until;
    swap({ place: 'claude', prompt: GO_ON });
  };
  const hear = async event => {
    const leg = legs.at(-1), name = event.hook_event_name;
    if (next) return;
    session = event.session_id;
    root ??= event.cwd;
    mode = event.permission_mode || mode;
    const own = name === 'UserPromptSubmit' && leg.start && event.prompt === leg.start;
    if (own) leg.start = undefined;
    if (name === 'UserPromptSubmit') leg.since ??= now();
    else if (leg.since) { leg.worked += now() - leg.since; leg.since = undefined; }
    if (name === 'Stop') leg.turns++;
    if (leg.place === 'claude') {
      model = event.model || model;
      if (name === 'UserPromptSubmit' && !told) {
        told = true;
        const open = legs.at(-2);
        return { systemMessage: leg.said, hookSpecificOutput: { hookEventName: name, additionalContext: `From ${clock(open.from, now())} to ${clock(open.to, now())} another model (${label}, through llm-key relay) worked in this session while the plan limit was used up. Check its changes before you build on them.` } };
      }
      if (name !== 'StopFailure') return;
      const limit = await planLimit(event);
      if (!limit) return;
      kind = limit.kind;
      // refused again although the reset is over: the clocks differ or the plan is lifted later. ask again after a while, not at once
      until = limit.until && (limit.until <= now() || limit.until === tried) ? now() + FEW * 2 ** Math.min(misses++, 4) : limit.until;
      swap({ place: 'open', prompt: GO_ON });
      return;
    }
    if (name === 'StopFailure') { stuck = true; back(); return; }
    if (name !== 'UserPromptSubmit') return;
    stuck = false;
    if (own) return { systemMessage: leg.said };
    if (print || !until || now() < until || !event.prompt?.trim()) return;
    // an image does not travel with the text, and a very long text does not fit on a command line
    if (/\[Image #\d+\]/.test(event.prompt) || Buffer.byteLength(event.prompt) > 100000) return { systemMessage: `claude is back · a picture or a very long text cannot move by itself, so ${label} answers this one · the next message goes to claude` };
    tried = until;
    swap({ place: 'claude', prompt: event.prompt }, 0);
    // a refusal stays in the session as a line about a blocked message, so claude code is closed before it hears one
    return new Promise(resolve => {
      child.once('close', () => resolve({}));
      killers.push(later(() => resolve({ decision: 'block', reason: 'claude is back, your message goes to it' }), 1500));
    });
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-relay-'));
  let ears, adapter;
  const stop = signal => { ended = { SIGINT: 130, SIGHUP: 129 }[signal] || 143; child?.kill(signal); };
  const interrupt = () => stop('SIGINT'), terminate = () => stop('SIGTERM'), hang = () => stop('SIGHUP');
  signals.on('SIGINT', interrupt);
  signals.on('SIGTERM', terminate);
  signals.on('SIGHUP', hang);
  try {
    ears = await listen(event => hearing = hear(event));
    let settings;
    try { settings = writeSettings(dir, ears.url, parts.findLast(part => part.name === '--settings')?.value); }
    catch { err(`${ERRORS.invalidClientOption} · could not read the --settings you gave`); return 2; }
    const own = Object.fromEntries(Object.entries(env).filter(([name, value]) => name !== 'QUOTUM_API_KEY' && !(typeof value === 'string' && value.includes(key))));
    err(`relay · claude code as usual · when your plan limit is used up, this session goes on with ${label} via quotum`);
    let plan = { place: 'claude' }, result;
    while (plan) {
      const leg = { place: plan.place, start: plan.prompt, from: now(), since: plan.prompt && now(), worked: 0, turns: 0, calls: 0, input: 0, cached: 0, output: 0 };
      legs.push(leg);
      next = undefined;
      stuck = false;
      cancel(timer);
      const open = leg.place === 'open', first = legs.length === 1;
      if (open) {
        const token = randomBytes(24).toString('hex');
        adapter = await startAdapter({ base, key, token, models: { main, small }, client: 'relay', fetch: io.fetch, used: usage => {
          leg.calls++;
          leg.input += usage.prompt_tokens || 0;
          leg.cached += usage.prompt_tokens_details?.cached_tokens || 0;
          leg.output += usage.completion_tokens || 0;
        } });
        leg.env = openEnv({ url: adapter.url, token });
        say(leg, `relay · claude's limit is used up${until ? `, back at ${clock(until, now())}` : ''} · the same session goes on with ${label} · claude bills nothing for it`);
        if (/opus/.test(kind)) err('relay · this limit is for opus only · claude --model sonnet still answers');
        if (!until) err(`relay · claude named no reset time · to go back later: claude --resume ${session}`);
        if (mode === 'auto') err(`relay · auto mode goes on, its safety check is now answered by ${label}`);
        if (until > now()) timer = later(back, until - now() + 1000);
      } else if (!first) {
        told = false;
        say(leg, 'relay · claude is back · the same session goes on with it');
      }
      // a resumed session asks for the model it used last. on the way back that is ours, so claude's own has to be named
      const named = !first && !open && model;
      const kept = parts.filter(part => part.name !== '--settings' && (first || part.known) && (first || !ONCE.has(part.name)) && !(open && CLAUDE_ONLY.has(part.name)) && !(named && part.name === '--model')).flatMap(part => part.tokens);
      const task = first ? words : [plan.prompt];
      const argv = [...kept, ...(open ? lowStart() : []), '--settings', settings, ...(first ? [] : ['--resume', session, ...(named ? ['--model', named] : []), ...(mode && !has('--dangerously-skip-permissions') ? ['--permission-mode', mode] : [])]), ...(task.length ? ['--', ...task] : [])];
      let text = '';
      result = await new Promise(resolve => {
        child = (io.spawn || spawn)('claude', argv, { env: open ? leg.env : own, stdio: held ? ['inherit', 'pipe', 'inherit'] : 'inherit', ...(!first && has('-w', '--worktree') ? { cwd: root } : {}) });
        child.stdout?.setEncoding?.('utf8');
        child.stdout?.on('data', chunk => { text += chunk; });
        child.once('error', error => resolve({ error }));
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      killers.forEach(killer => cancel(killer));
      await hearing;
      leg.to = now();
      await adapter?.close();
      adapter = undefined;
      plan = result.error || ended ? undefined : next;
      if (!plan && text) stdout.write(text);
    }
    if (result.error) { err(ERRORS.clientFailed); return 1; }
    if (legs.length > 1) err(relayCard(look(io.stderr || process.stderr, env), { legs, label, until }));
    return ended ?? result.code ?? (result.signal === 'SIGINT' ? 130 : result.signal === 'SIGTERM' ? 143 : 1);
  } finally {
    cancel(timer);
    signals.removeListener('SIGINT', interrupt);
    signals.removeListener('SIGTERM', terminate);
    signals.removeListener('SIGHUP', hang);
    await adapter?.close();
    await ears?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
