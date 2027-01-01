import fs from 'node:fs';
import path from 'node:path';
import { runClient, onPath } from './clients.mjs';
import { ERRORS } from './errors.mjs';
import { validKey, redact, promptHidden, savedKeys, keyHint } from './key.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { login, opener, whyNoLogin } from './completion.mjs';
import { smoke } from './smoke.mjs';
import { opencodeDirs, planOpencode } from './opencode.mjs';
import { hermesDir, planHermes } from './hermes.mjs';
import { planAider, planContinue, clineInstructions } from './targets.mjs';
import { MODELS } from './models.mjs';
import { live, GATEWAY } from './live.mjs';
import { swarm } from './swarm.mjs';
import { asker, change, readable, review } from './review.mjs';
import { completion } from './completion.mjs';
import { short } from './code.mjs';
import { look, banner, liveRows } from './look.mjs';
import { spend } from './spend.mjs';
import { preflight } from './preflight.mjs';
import { bell, status } from './status.mjs';
import { routine } from './routine.mjs';
import { usdNano } from './cap.mjs';
import { testModels } from './model-check.mjs';
import { telegramInstructions, planTelegram } from './telegram.mjs';
import { NEXT } from './errors.mjs';

export const BASE = process.env.LLM_KEY_BASE || GATEWAY;
export const MODEL = 'officina-deepseek-v4-1-flash-1214-uncensored';
export const PROVIDER_ID = 'quotum';
export const ENV_VAR = 'QUOTUM_API_KEY';
export const VERSION = '1.0.1';
const FREE_URL = 'https://app.quotum.org/free';
export const SIGNIN = 'google, discord, github, email or a wallet';

const HELP = `llm-key ${VERSION}
deepseek v4.1 flash 1214 in claude code, codex, opencode and hermes · one command

usage: llm-key [--default] [--subagent] [--aider] [--continue] [--cline] [--uncensored] [--dry-run]
       llm-key code ["task"] [-c] [-r] [-p "question"] [--model <name>] [--effort <level>] [--no-ask]
       llm-key code --url <address> [--model <name>] [--key-env <NAME>] [--window <n>] [--out <n>] [--pictures]
       llm-key claude [--model <id>] [--small-model <id>] [--uncensored] [-- <claude args>]
       llm-key codex [--model <id>] [-- <codex args>]
       llm-key relay [--model <id>] [--small-model <id>] [-- <claude args>]
       llm-key serve [--port N]
       llm-key mcp [--model <id>]
       llm-key cursor
       llm-key doctor
       llm-key free [--open]
       llm-key login [--open] [--no-save]
       llm-key key set [--opencode] [--hermes] [--aider] [--continue] [--all] [--dry-run]
       llm-key test [--model <id>]... [--uncensored] [--cap <usd>]
       llm-key swarm "question" [--models a,b,c] [--max-tokens N] [--json] [--uncensored] [--cap <usd>]
       llm-key review [<branch> | -] [--models a,b,c] [--json]
       llm-key status [--no-call]
       llm-key routine "<when>" "<prompt>" [--telegram] [--dry-run]
       llm-key spend
       llm-key preflight [--dry-run]
       llm-key telegram [--write <profile>] [--uncensored] [--dry-run]

  code        our own terminal agent, built on pi · -c goes on with the last session, -p answers once
  --no-ask    code does not ask before risky commands
  --url       code works with another openai-compatible server, no sign-in, --key-env names the variable with its key
  --effort    how long deepseek thinks in code: low, medium, high or max
  claude      run claude code through a local adapter for this session
  codex       run codex through a local responses adapter for this session
  relay       your own claude code, when its plan limit is used up the same session goes on with an open model
  serve       run a local adapter for anthropic and responses clients
  mcp         run an mcp server so claude code, codex or cursor can ask open models
  cursor      print cursor setup steps
  doctor      check key, base urls, gateway and client binaries
  free        get a free qf_ key
  login       approve a free key in your browser
  --open      open the page in your browser
  --no-save   skip saving the login key
  key set     test a key and configure only chosen tools (default: opencode and hermes)
  --opencode  select opencode for key set
  --hermes    select hermes for key set
  --all       select all four tools for key set
  swarm       ask three public models in parallel, at most 512 output tokens each
  review      look for bugs in your change · every hint is checked against the code before you see it · exit 1 when one stands
              nothing = since the last commit, <branch> = this branch against it, - = a diff from a pipe
  --models    select comma-separated model ids for swarm or review
  --max-tokens  set swarm output token limit
  --json      print swarm or review results as an array
  status      one quota line and time until the daily bell
  --no-call   print only the bell, without a key or request
  --cap       switch later calls to officina below this remaining usd balance
  routine     create a hermes cron routine
  --telegram  deliver routine output to telegram
  spend       make one minimal request and print quota headers
  preflight   install and enable rh-preflight in hermes
  --uncensored  use catalog ids ending in -uncensored for writes, swarm and test
  test        test selected models, or every public model
  --model     select a catalog model for a client or test, repeat for test
  --small-model  select the small model for claude code
  --port      select the local adapter port
  telegram    steps for your own hermes telegram bot
  --write     create a new telegram profile from env vars and print its systemd unit
  --aider     add absent settings to ~/.aider.conf.yml and print key guidance
  --continue  add a model to ~/.continue/config.yaml
  --cline     print four settings to paste, writes nothing when used alone

  --default   switch the default model of opencode and hermes to ${PROVIDER_ID}/${MODEL}
  --subagent  set opencode fast and hermes delegation to ${PROVIDER_ID}/${MODEL}
  --dry-run   show what would change, write nothing
  --help      this text
  --version   print the version

key: $${ENV_VAR} or paste it when asked · free key: ${FREE_URL}
undo: a file's state before the first run is in *.bak next to it, before a later run in *.bak.<time>
`;

export function detect(env) {
  const oc = opencodeDirs(env);
  return {
    opencode: fs.existsSync(oc.config) || fs.existsSync(oc.data) || onPath('opencode', env),
    hermes: fs.existsSync(hermesDir(env)) || onPath('hermes', env),
  };
}

// a dry run shows what llm-key writes. text that was in the file before can hold keys of others under any name, so it is hidden
export function shownDiff(before, after, ours) {
  if (before === null) return diff(before, after);
  const bare = (s) => s.replace(/\s/g, ''), old = bare(before);
  return diff(before, after).split('\n').map((row) => {
    const sign = row.slice(0, 2), line = row.slice(2);
    if (row === '  …' || /^[\s{}[\],]*$/.test(line)) return row;
    if (sign === '- ') return `- ${line.match(/^\s*(?:"[\w$.-]+"|[\w$.-]+)\s*:/)?.[0] ?? ''} <hidden>`;
    if (old.includes(bare(line).replace(/,$/, '')) && !ours.includes(line.replace(/^[^:]*:\s*/, '').replace(/,\s*$/, '').replace(/^"(.*)"$/, '$1'))) return `+ ${line.match(/^\s*(?:"[\w$.-]+"|[\w$.-]+)\s*:/)?.[0] ?? ''} <hidden>`;
    return `+ ${line.replace(/"(?:[^"\\]|\\.)*"(\s*:)?/g, (v, colon) => !colon && before.includes(v) && !ours.includes(v.slice(1, -1)) ? '"<hidden>"' : v).replace(/ #.*$/, (v) => (before.includes(v.trim()) ? ' # <hidden>' : v))}`;
  }).join('\n');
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
    if (i < n && j < m && a[i] === b[j]) { if (out.at(-1) !== '  …') out.push('  …'); i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { out.push(`+ ${b[j]}`); j++; }
    else { out.push(`- ${a[i]}`); i++; }
  }
  return out.join('\n');
}

function backup(file, ts) {
  if (!fs.existsSync(file)) return;
  fs.accessSync(file, fs.constants.W_OK);
  const bak = fs.existsSync(`${file}.bak`) ? `${file}.bak.${ts}` : `${file}.bak`;
  try {
    fs.copyFileSync(file, bak);
    fs.chmodSync(bak, fs.statSync(file).mode & 0o777);
  } catch (error) { fs.rmSync(bak, { force: true }); throw error; }
  return bak;
}

function apply(change, ts) {
  let fresh = false;
  try {
    fs.mkdirSync(path.dirname(change.path), { recursive: true });
    fresh = !fs.lstatSync(change.path, { throwIfNoEntry: false });
    change.backup = backup(change.path, ts);
    if (change.backup && change.mode) fs.chmodSync(change.path, change.mode);
    fs.writeFileSync(change.path, change.after, change.mode ? { mode: change.mode } : undefined);
  } catch (error) {
    change.error = error;
    try {
      if (change.backup) fs.copyFileSync(change.backup, change.path);
      else if (fresh) fs.rmSync(change.path, { force: true });
    } catch {}
  }
}

const WHY = { EACCES: 'no permission', EPERM: 'no permission', EROFS: 'the disk is read-only', ENOSPC: 'the disk is full', EISDIR: 'it is a folder', ENOTDIR: 'a file is where its folder should be', ENOENT: 'its folder is missing' };
const why = (error) => WHY[error.code] || error.code || 'unexpected error';

export async function run(argv, io = {}) {
  const env = io.env || process.env;
  if (!env.HOME && env.USERPROFILE) env.HOME = env.USERPROFILE;
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const stdin = io.stdin || process.stdin;
  let key = '';
  const out = (s) => stdout.write(redact(s, key) + '\n');
  const err = (s) => stderr.write(redact(NEXT[s] ? `${s} · ${NEXT[s]}` : s, key) + '\n');
  const base = (env.LLM_KEY_BASE || GATEWAY).replace(/\/+$/, '');
  const ended = (code) => { if (code === 1) err('to see why and what to do, run: npx llm-key doctor'); return code; };

  if (['code', 'claude', 'codex', 'relay', 'serve', 'cursor', 'doctor', 'mcp'].includes(argv[0])) {
    const ownArgs = argv.slice(1, argv.includes('--') ? argv.indexOf('--') : argv.length);
    if (ownArgs.includes('--help') || ownArgs.includes('-h')) { stdout.write(HELP); return 0; }
    if (ownArgs.includes('--version') || ownArgs.includes('-v')) { out(VERSION); return 0; }
    if (argv[0] !== 'doctor' && !ownArgs.some((a) => ['--url', '--setup'].includes(a))) await live({ env, base, version: VERSION, now: io.now, fetch: io.fetch });
    return runClient(argv[0], argv.slice(1), { ...io, version: VERSION, env, stdin, stdout, stderr, out, err, base });
  }

  const flags = new Set();
  const command = ['test', 'telegram', 'swarm', 'review', 'preflight', 'spend', 'status', 'routine', 'free', 'login', 'key'].includes(argv[0]) ? argv[0] : 'configure';
  if (command === 'key' && argv[1] !== 'set') { err(ERRORS.invalidKeyCommand); return 2; }
  const ids = [];
  let profile, question, cap;
  const positional = [];
  const now = io.now || Date.now;
  let maxTokens = 512;
  const allowed = command === 'login' ? ['--open', '--no-save'] :
    command === 'free' ? ['--open'] : command === 'key' ? ['--opencode', '--hermes', '--aider', '--continue', '--all', '--dry-run'] : command === 'status' ? ['--no-call'] : command === 'routine' ? ['--telegram', '--dry-run'] : command === 'test' ? ['--uncensored'] : command === 'swarm' ? ['--uncensored', '--json'] : command === 'review' ? ['--uncensored', '--json'] : command === 'preflight' ? ['--dry-run'] : command === 'spend' ? [] : command === 'telegram' ? ['--dry-run', '--uncensored'] :
    ['--uncensored', '--default', '--subagent', '--dry-run', '--aider', '--continue', '--cline'];
  for (let i = command === 'configure' ? 0 : command === 'key' ? 2 : 1; i < argv.length; i++) {
    const a = argv[i];
    if (command === 'routine' && !a.startsWith('-')) { positional.push(a); continue; }
    if (a === '--cap' && ['swarm', 'test'].includes(command)) {
      const value = argv[++i];
      cap = usdNano(value);
      if (cap === null) { err(ERRORS.invalidCap); return 2; }
      continue;
    }
    if ((command === 'swarm' && !a.startsWith('-') || command === 'review' && (a === '-' || !a.startsWith('-'))) && question === undefined) { question = a; continue; }
    if ((a === '--models' && ['swarm', 'review'].includes(command)) || (a === '--max-tokens' && command === 'swarm') || (a === '--model' && command === 'test') || (a === '--write' && command === 'telegram')) {
      const value = argv[++i];
      if (!value || value.startsWith('-') || /[\r\n]/.test(value)) { err(`missing or invalid value for ${a}`); return 2; }
      if (a === '--model') ids.push(value);
      else if (a === '--models') {
        if (value.split(',').some((id) => !id.trim() || /\s/.test(id))) { err('invalid --models'); return 2; }
        ids.push(...value.split(','));
      } else if (a === '--max-tokens') {
        if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) { err('invalid --max-tokens'); return 2; }
        maxTokens = Number(value);
      } else if (profile === undefined) profile = value;
      else { err('duplicate --write'); return 2; }
    } else if ([...allowed, '--help', '-h', '--version', '-v'].includes(a)) flags.add(a);
    else { err(`unknown option: ${a}`); stderr.write(HELP); return 2; }
  }
  if (flags.has('--help') || flags.has('-h')) { stdout.write(HELP); return 0; }
  if (flags.has('--version') || flags.has('-v')) { out(VERSION); return 0; }
  const open = opener(env, io);
  if (command === 'free') {
    out(FREE_URL);
    out(`sign in with ${SIGNIN}, then copy your free qf_ key`);
    if (!flags.has('--open')) return 0;
    if (!await open(FREE_URL)) { err(ERRORS.browserOpenFailed); return 1; }
    return 0;
  }
  if (command === 'routine' && (positional.length !== 2 || positional.some((value) => !value.trim() || /[\r\n]/.test(value)))) { err(ERRORS.invalidRoutine); return 2; }
  if (command === 'swarm' && !question?.trim()) { err('missing question'); return 2; }
  let seen;
  if (command === 'review') {
    if (question === '-') { let diff = ''; for await (const part of stdin) diff += part; seen = readable(diff); } else seen = change(io.cwd || process.cwd(), question);
    if (seen.bad) { err(seen.bad); return 2; }
    if (!seen.files.length) { err(seen.hidden ? 'nothing to review · the changed files hold keys and are left out' : 'nothing to review · no change'); return 0; }
  }
  const dry = flags.has('--dry-run'), models = MODELS;
  if (flags.has('--uncensored') && ids.some((id) => !models.some((m) => m.id === id))) { err('model outside uncensored preset'); return 2; }
  const model = flags.has('--uncensored') ? models[0].id : MODEL;
  const setDefault = flags.has('--default');
  const ts = Math.floor(Date.now() / 1000);
  const failed = new Set();
  const render = (name, { changes, notes, manual, paste }) => {
    for (const n of notes) out(n);
    for (const c of changes) {
      if (dry) {
        out(`--- ${c.path}${c.before === null ? ' (new)' : ''}`);
        out(c.secret ? '+ <secret env values>' : c.shown ? `+ ${c.shown}${c.before === null || c.shown === '<key>' ? '' : '\n  other keys in this file stay and are not shown'}` : shownDiff(c.before === null ? null : redact(c.before, key), redact(c.after, key), [PROVIDER_ID, base, ENV_VAR, '@ai-sdk/openai-compatible', 'llm-key opencode', 'https://opencode.ai/config.json', ...MODELS.flatMap((m) => [m.id, m.name, `${PROVIDER_ID}/${m.id}`])]));
      } else if (c.needs?.error || c.needs?.left) c.left = true;
      else apply(c, ts);
    }
    const done = changes.filter((c) => !c.error && !c.left);
    if (dry) out(`${name} · would write ${changes.map((c) => c.path).join(' · ') || 'nothing'}`);
    else if (!changes.length) { if (!manual && !paste) out(`${name} · already set`); }
    else if (done.length) out(`${name} · wrote ${done.map((c) => c.path).join(' · ')}`);
    const backups = done.flatMap((c) => c.backup || []);
    if (backups.length) out(`${name} · backup · ${backups.join(' · ')}`);
    for (const c of changes) if (c.left) err(`${name} · ${c.path} · left as it was, it needs the file above`);
    else if (c.error) { failed.add(name); err(`${name} · could not write ${c.path} · ${why(c.error)}${c.backup ? ` · your old file is in ${c.backup}` : ''}`); }
  };
  if (command === 'routine') return routine({ when: positional[0], prompt: positional[1], telegram: flags.has('--telegram'), dry, env, out, err });
  if (command === 'status' && flags.has('--no-call')) { out(bell(now)); return 0; }
  if (command === 'preflight') return preflight({ env, dry, out, err });
  const noHome = () => { err(`${ERRORS.noHome} · set HOME to your home folder, then run the same command again`); return 2; };
  if (command === 'telegram') {
    if (profile === undefined) { out(telegramInstructions()); return 0; }
    if (!env.HOME) return noHome();
    try {
      const plan = planTelegram({ env, profile, base, model, models });
      render('telegram', plan);
      if (dry) out('dry run · nothing written');
      return failed.size ? 1 : 0;
    } catch (error) {
      err(Object.values(ERRORS).includes(error.message) ? error.message : 'telegram · could not create profile');
      return error.message === ERRORS.profileExists ? 1 : 2;
    }
  }
  if (flags.has('--cline')) {
    out(clineInstructions(base, model));
    if (![...flags].some((f) => !['--cline', '--dry-run', '--uncensored'].includes(f))) return 0;
  }
  if (!env.HOME && ['configure', 'login', 'key'].includes(command) && !flags.has('--no-save')) return noHome();

  const l = look(stderr, env);
  if (l.on && ['configure', 'login', 'key', 'swarm', 'review'].includes(command)) stderr.write(banner(l, VERSION));
  let loggedIn;
  if (command === 'login') {
    const result = await login({ base, now, sleep: io.sleep || sleep, open: flags.has('--open') && open, out, err, timeoutMs: io.timeoutMs });
    if (result.error) {
      err(whyNoLogin(result.error));
      return 1;
    }
    key = result.key;
    await live({ env, base, version: VERSION, now: io.now, fetch: io.fetch });
    loggedIn = `logged in · key expires ${result.expiry.toLocaleString()} · ${result.count} models`;
    if (flags.has('--no-save')) { out(loggedIn); return 0; }
  } else {
    key = (env[ENV_VAR] || '').trim();
    const kept = key ? [] : savedKeys(env);
    if (command === 'key' && flags.has('--hermes') && !flags.has('--opencode') && !flags.has('--all')) kept.reverse();
    const saved = kept[0]?.key || '';
    if (kept[1] && kept[1].key !== saved) err(`two saved keys · ${kept.map((k) => `${k.from} ${keyHint(k.key)}`).join(' · ')} · the ${kept[0].from} one is used · set ${ENV_VAR} to use another`);
    if (['test', 'swarm', 'review', 'spend', 'status'].includes(command)) key ||= saved;
    if (!key) {
      if (!saved) err(`no key? get a free one: ${FREE_URL}`);
      key = await (io.prompt || promptHidden)(saved ? `paste your quotum key, or press enter to use the one saved in ${kept[0].from} (${keyHint(saved)}): ` : 'paste your quotum key (qf_… or seat key): ', stdin, stderr);
      if (key === '') key = saved;
    }
    if (!validKey(key)) {
      key = '';
      err('that does not look like a key');
      err(`get a free key: ${FREE_URL}`);
      return ['test', 'swarm', 'review', 'spend', 'status'].includes(command) ? 2 : 1;
    }
    if (['test', 'swarm', 'review', 'configure', 'key'].includes(command)) await live({ env, base, version: VERSION, keep: !dry, now: io.now, fetch: io.fetch });
    if (command === 'swarm') {
      const swarmIds = [...new Set(ids.length ? ids : models.slice(0, 3).map((m) => m.id))];
      const live = flags.has('--json') ? null : liveRows(stderr, l, swarmIds.map((id) => MODELS.find((m) => m.id === id)?.name || id), io.timers);
      const code = await swarm({ base, ids: swarmIds, question, maxTokens, key, timeoutMs: io.timeoutMs || 180000, json: flags.has('--json'), out, err, cap, models, live, screen: look(stdout, env) });
      if (code === 0 && live) starHint(stderr, l, env);
      return ended(code);
    }
    if (command === 'review') {
      const picked = [...new Set(ids.length ? ids : [models[0].id])].map((id) => ({ id, name: short(MODELS.find((m) => m.id === id)?.name || id) }));
      if (!flags.has('--json')) err(`${seen.files.length} ${seen.files.length === 1 ? 'file' : 'files'} · +${seen.plus} -${seen.minus}${seen.long ? ' · only the first part, it is long' : ''}${seen.hidden ? ` · ${seen.hidden} with keys left out` : ''}`);
      const live = flags.has('--json') ? null : liveRows(stderr, l, [...picked.map((m) => m.name), 'check'], { ...io.timers, word: 'next' });
      const ask = asker({ base, key, agent: `llm-key/${VERSION}`, timeoutMs: io.timeoutMs || 300000 });
      const code = await review({ models: picked, seen, ask, single: key.startsWith('qf_'), json: flags.has('--json'), out, err, live });
      if (code === 2) err('to see why and what to do, run: npx llm-key doctor');
      return code;
    }
    if (command === 'status') return status({ base, model, key, timeoutMs: io.timeoutMs || 60000, out, now });
    if (command === 'spend') return ended(await spend({ base, model, key, timeoutMs: io.timeoutMs || 60000, out }));
    if (command === 'test') return ended(await testModels({ base, ids: ids.length ? ids : models.map((m) => m.id), key, timeoutMs: io.timeoutMs || 60000, out, err, cap, models }));

    const res = await smoke({ base, model, key, timeoutMs: io.timeoutMs || 60000 });
    if (!res.ok) { err(res.line); return 1; }
    out(res.line);
  }

  const found = detect(env);
  const selected = ['opencode', 'hermes', 'aider', 'continue'].filter((name) => flags.has('--all') || flags.has(`--${name}`));
  const targets = command === 'key' && selected.length ? selected : ['opencode', 'hermes', ...selected.filter((name) => !['opencode', 'hermes'].includes(name))];
  if (targets.includes('opencode') && !found.opencode) out('opencode not found, config written anyway · install: npm i -g opencode-ai');
  if (targets.includes('hermes') && !found.hermes) out('hermes not found, config written anyway · install: https://hermes-agent.nousresearch.com');

  const opts = { env, base, model, models, key, envVar: ENV_VAR, setDefault, subagent: flags.has('--subagent') };
  for (const [name, planner] of [['opencode', planOpencode], ['hermes', planHermes], ['aider', planAider], ['continue', planContinue]]) {
    if (!targets.includes(name)) continue;
    try {
      const plan = planner(opts);
      render(name, plan);
      if (plan.manual) failed.add(name);
    } catch (error) { failed.add(name); err(`${name} · could not read ${error.path || 'its config'} · ${why(error)}`); }
  }
  if (loggedIn) out(loggedIn);
  if (dry) out('dry run · nothing written');
  if (failed.size) { err(`not finished · ${[...failed].join(' and ')} · fix what is named above, then run the same command again`); return 1; }
  if (loggedIn) { starHint(stderr, l, env); return 0; }
  if (targets.includes('opencode')) out(`run: opencode   (model ${PROVIDER_ID}/${model})`);
  if (targets.includes('hermes')) out('run: hermes');
  if (!dry && (command !== 'key' || (targets.includes('opencode') && targets.includes('hermes')))) out('tip: send subagents to it · opencode: llm-key --subagent · hermes: delegation.model in ~/.hermes/config.yaml');
  if (command === 'configure') for (const client of ['claude', 'codex']) if (onPath(client, env)) out(`also: npx llm-key ${client}`);
  return 0;
}

function starHint(stderr, l, env) {
  if (!l.on || 'NO_COLOR' in env || env.CI || !env.HOME) return;
  const mark = path.join(env.HOME, '.config', 'llm-key', 'star-hint');
  if (fs.existsSync(mark)) return;
  try { fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, ''); } catch { return; }
  stderr.write(`${l.dim('like it? star github.com/quotumorg/llm-key')}\n`);
}
