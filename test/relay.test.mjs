import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { run } from '../lib/main.mjs';
import { readArgs, planLimit, clock, GO_ON } from '../lib/relay.mjs';
import { KEY, tmpHome, server, program, WINDOWS } from './helpers.mjs';

const MAIN = 'officina-deepseek-v4-1-flash-1214-uncensored', ID = '11111111-2222-3333-4444-555555555555', START = Date.parse('2026-12-28T09:00:00Z');
const LIMIT = "You've hit your 5-hour limit · resets 5:06pm (Asia/Bangkok)";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// a stand-in for claude code: every start runs one step, a step posts hook events like the real client does
async function invoke(args, steps, options = {}) {
  const home = tmpHome(), bin = tmpHome(), transcript = path.join(home, 'session.jsonl'), starts = [], signals = new EventEmitter();
  if (options.claude !== false) fs.writeFileSync(path.join(bin, program('claude')), '#!/bin/sh\n', { mode: 0o700 });
  const time = { now: START };
  let stdout = '', stderr = '';
  const upstream = await server((req, res, body) => {
    const asked = JSON.parse(body);
    if (asked.max_tokens === 1 && options.smoke) { res.writeHead(options.smoke.status); res.end(JSON.stringify({ error: { code: options.smoke.code } })); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 900 } } }));
  });
  const spawn = (binary, argv, opts) => {
    const child = new EventEmitter(), file = argv[argv.indexOf('--settings') + 1];
    const start = { binary, argv, opts, file, settings: JSON.parse(fs.readFileSync(file, 'utf8')), mode: fs.statSync(file).mode & 0o777, killed: [] };
    const url = start.settings.hooks.Stop.at(-1).hooks[0].url;
    let open = true;
    const close = (code, signal = null) => { if (open) { open = false; child.emit('close', code, signal); } };
    child.kill = signal => { start.killed.push(signal); queueMicrotask(() => close(143)); return true; };
    if (Array.isArray(opts.stdio)) child.stdout = new EventEmitter();
    const hook = async (name, fields = {}) => (await fetch(url, { method: 'POST', body: JSON.stringify({ session_id: ID, transcript_path: transcript, cwd: home, permission_mode: 'acceptEdits', hook_event_name: name, ...fields }) })).json();
    const limit = async (fields = {}, row = {}) => {
      fs.appendFileSync(transcript, JSON.stringify({ isApiErrorMessage: true, message: { content: [{ type: 'text', text: LIMIT }] }, apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt: START / 1000 + 3600 } }, ...row }) + '\n');
      return hook('StopFailure', { error: 'rate_limit', last_assistant_message: LIMIT, model: 'claude-opus-5-6', ...fields });
    };
    const ask = () => fetch(`${opts.env.ANTHROPIC_BASE_URL}/v1/messages`, { method: 'POST', headers: { authorization: `Bearer ${opts.env.ANTHROPIC_AUTH_TOKEN}` }, body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }) }).then(r => r.json());
    const step = steps[starts.push(start) - 1];
    queueMicrotask(async () => {
      try { await step({ hook, limit, ask, close, child, time, url, start }); }
      catch (error) { start.error = error; close(99); }
    });
    return child;
  };
  try {
    const code = await run(args, {
      env: { HOME: home, PATH: bin, LLM_KEY_BASE: upstream.base, QUOTUM_API_KEY: KEY, OWN: 'kept', ...options.env },
      stdin: { isTTY: false }, stdout: { write: s => stdout += s }, stderr: { write: s => stderr += s }, spawn, signals, now: () => time.now, timers: options.timers,
    });
    for (const start of starts) if (start.error) throw start.error;
    assert.ok(!(stdout + stderr + JSON.stringify(starts)).includes(KEY));
    for (const start of starts) assert.ok(!fs.existsSync(path.dirname(start.file)));
    assert.equal(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM'), 0);
    return { code, stdout, stderr, starts, home };
  } finally { await upstream.close(); }
}

test('without a limit relay is plain claude with its own login, arguments and exit code', async () => {
  const r = await invoke(['relay', '--', '--model', 'opus', '--add-dir', '../a', '../b', '--', 'fix it'], [async ({ hook, close }) => {
    assert.deepEqual(await hook('UserPromptSubmit', { prompt: 'fix it' }), {});
    await hook('Stop');
    close(7);
  }], { env: { ANTHROPIC_API_KEY: 'own-key', ANTHROPIC_BASE_URL: 'https://own.example' } });
  assert.equal(r.code, 7);
  assert.equal(r.starts.length, 1);
  const { argv, opts, file, mode } = r.starts[0];
  assert.deepEqual(argv, ['--model', 'opus', '--add-dir', '../a', '../b', '--settings', file, '--', 'fix it']);
  assert.equal(opts.stdio, 'inherit');
  if (!WINDOWS) assert.equal(mode, 0o600);
  assert.deepEqual([opts.env.OWN, opts.env.ANTHROPIC_API_KEY, opts.env.ANTHROPIC_BASE_URL, opts.env.QUOTUM_API_KEY], ['kept', 'own-key', 'https://own.example', undefined]);
  assert.match(r.stderr, /^relay · claude code as usual · when your plan limit is used up, this session goes on with deepseek v4.1 flash 1214 uncensored via quotum\n$/);
});

test('at the plan limit the same session goes on with our model, and the next message after the reset goes back to claude', async () => {
  const r = await invoke(['relay', '--', '--continue', '--model', 'opus', '--effort', 'max', '--verbose', 'build', 'it'], [
    async ({ hook, limit, time }) => { await hook('UserPromptSubmit', { prompt: 'build it' }); time.now += 600000; await limit(); },
    async ({ hook, ask, time, child }) => {
      assert.deepEqual(await hook('UserPromptSubmit', { prompt: GO_ON }), { systemMessage: `relay · claude's limit is used up, back at ${clock(START + 3600000, START)} · the same session goes on with deepseek v4.1 flash 1214 uncensored · claude bills nothing for it` });
      assert.equal((await ask()).usage.cache_read_input_tokens, 900);
      time.now += 1200000;
      await hook('Stop');
      assert.deepEqual(await hook('UserPromptSubmit', { prompt: 'more' }), {});
      time.now += 60000;
      await hook('Stop', { permission_mode: 'plan' });
      time.now = START + 3600000;
      for (const prompt of ['look at [Image #1]', 'x'.repeat(100001)]) assert.match((await hook('UserPromptSubmit', { prompt, permission_mode: 'plan' })).systemMessage, /^claude is back · a picture .* so deepseek .* answers this one · the next message goes to claude$/);
      await hook('Stop', { permission_mode: 'plan' });
      let closed = false;
      child.once('close', () => { closed = true; });
      assert.deepEqual(await hook('UserPromptSubmit', { prompt: '-- ship "it" $(now)', permission_mode: 'plan' }), {});
      assert.ok(closed);
    },
    async ({ hook, close }) => {
      const said = await hook('UserPromptSubmit', { prompt: '-- ship "it" $(now)' });
      assert.equal(said.systemMessage, 'relay · claude is back · the same session goes on with it');
      assert.match(said.hookSpecificOutput.additionalContext, /another model \(deepseek v4.1 flash 1214 uncensored, through llm-key relay\) worked in this session.*Check its changes/);
      assert.deepEqual(await hook('UserPromptSubmit', { prompt: 'and' }), {});
      await hook('Stop');
      close(0);
    },
  ]);
  assert.equal(r.code, 0);
  const [claude, open, back] = r.starts;
  assert.deepEqual([claude.killed, open.killed, back.killed], [['SIGTERM'], ['SIGTERM'], []]);
  assert.deepEqual(open.argv, ['--verbose', '--effort', 'low', '--settings', open.file, '--resume', ID, '--permission-mode', 'acceptEdits', '--', GO_ON]);
  assert.match(open.opts.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(open.opts.env.ANTHROPIC_MODEL, MAIN);
  assert.deepEqual(back.argv, ['--effort', 'max', '--verbose', '--settings', back.file, '--resume', ID, '--model', 'claude-opus-5-6', '--permission-mode', 'plan', '--', '-- ship "it" $(now)']);
  assert.equal(back.opts.env.ANTHROPIC_BASE_URL, undefined);
  await assert.rejects(fetch(`${open.opts.env.ANTHROPIC_BASE_URL}/v1/models`));
  assert.match(r.stderr, new RegExp(`relay · claude's limit is used up, back at ${clock(START + 3600000, START)} · the same session goes on with deepseek`));
  assert.match(r.stderr, /relay · claude is back · the same session goes on with it\n/);
  const card = r.stderr.slice(r.stderr.indexOf('╭─ relay receipt'));
  assert.match(card, /│ 21m of work while claude's limit was used up/);
  assert.match(card, /│ claude     10m +│/);
  assert.match(card, /│ relay      deepseek v4\.1 flash 1214 uncensored · 21m · 3 turns/);
  assert.match(card, /│ tokens     1k in · 90% from the cache · 20 out/);
  assert.equal(new Set(card.trimEnd().split('\n').map(line => line.length)).size, 1);
});

test('a short throttle, another error or an old limit in the transcript does not switch', async () => {
  const r = await invoke(['relay'], [async ({ hook, limit, close, start }) => {
    const said = 'API Error: Server is temporarily limiting requests (not your usage limit)';
    await limit({ last_assistant_message: said }, { apiError: 'rate_limit', message: { content: [{ type: 'text', text: said }] } });
    await hook('StopFailure', { error: 'rate_limit', last_assistant_message: `${said} again` });
    await hook('StopFailure', { error: 'server_error', last_assistant_message: LIMIT });
    await wait(200);
    assert.deepEqual(start.killed, []);
    close(0);
  }]);
  assert.equal(r.starts.length, 1);
});

test('a level saved for our model while relay runs is used from the next switch on', async () => {
  const dir = tmpHome();
  const r = await invoke(['relay'], [
    async ({ limit }) => { fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ modelSettings: { [MAIN]: { effortLevel: 'medium' } } })); void limit(); },
    async ({ hook, close }) => { await hook('Stop'); close(0); },
  ], { env: { CLAUDE_CONFIG_DIR: dir } });
  assert.deepEqual(r.starts.map(start => start.argv.includes('--effort')), [false, false]);
});

test('a claude code that does not close in time hears a refusal, so the message never reaches our model', async () => {
  const r = await invoke(['relay'], [
    ({ limit }) => limit(),
    async ({ hook, time, child, start, close }) => {
      child.kill = signal => { start.killed.push(signal); if (signal === 'SIGKILL') queueMicrotask(() => close(137)); return true; };
      time.now += 3600000;
      assert.deepEqual(await hook('UserPromptSubmit', { prompt: 'more' }), { decision: 'block', reason: 'claude is back, your message goes to it' });
      assert.deepEqual(start.killed, ['SIGTERM']);
    },
    ({ start, close }) => { assert.equal(start.argv.at(-1), 'more'); close(0); },
  ], { timers: { setTimeout: (f, ms) => setTimeout(f, ms / 20), clearTimeout } });
  assert.equal(r.starts.length, 3);
  assert.deepEqual(r.starts[1].killed, ['SIGTERM', 'SIGKILL']);
});

test('used up credit switches without a time to go back', async () => {
  const r = await invoke(['relay'], [
    ({ hook }) => hook('StopFailure', { error: 'billing_error', last_assistant_message: 'Credit balance is too low' }),
    async ({ hook, time, close }) => { time.now += 9e9; assert.deepEqual(await hook('UserPromptSubmit', { prompt: 'go' }), {}); close(0); },
  ]);
  assert.equal(r.starts.length, 2);
  assert.match(r.stderr, /relay · claude's limit is used up · the same session goes on with deepseek/);
  assert.ok(r.stderr.includes(`relay · claude named no reset time · to go back later: claude --resume ${ID}\n`));
});

test('clocks that differ do not make the session jump: claude is asked again after a while, not at once', async () => {
  const early = { apiErrorParams: { rate_limit_info: { resetsAt: START / 1000 - 60, rateLimitType: 'seven_day_opus' } } };
  const own = async ({ hook }) => assert.match((await hook('UserPromptSubmit', { prompt: GO_ON })).systemMessage, /^relay · claude's limit is used up, back at \d\d:\d\d · the same session goes on with deepseek/);
  const r = await invoke(['relay'], [
    ({ limit }) => limit({}, early),
    async io => { await own(io); assert.deepEqual(await io.hook('UserPromptSubmit', { prompt: 'more' }), {}); io.time.now += 5 * 60000; assert.deepEqual(await io.hook('UserPromptSubmit', { prompt: 'and' }), {}); },
    async io => { await io.hook('UserPromptSubmit', { prompt: 'and' }); await io.limit({}, early); },
    async io => { await own(io); io.time.now += 9 * 60000; assert.deepEqual(await io.hook('UserPromptSubmit', { prompt: 'more' }), {}); io.close(0); },
  ]);
  assert.equal(r.starts.length, 4);
  assert.equal(r.stderr.match(/this limit is for opus only · claude --model sonnet still answers/g).length, 2);
});

test('what a script reads from claude -p stays free of the lines for a person', async () => {
  const r = await invoke(['relay', '--', '-p', 'go'], [
    async ({ limit, close }) => { await limit(); close(0); },
    async ({ hook, close }) => { assert.deepEqual(await hook('UserPromptSubmit', { prompt: GO_ON }), {}); close(0); },
  ]);
  assert.match(r.stderr, /relay · claude's limit is used up, back at/);
});

test('claude that ends by itself at the limit does not take the next run with it, one that hangs is ended', async () => {
  const r = await invoke(['relay'], [
    async ({ limit, close }) => { await limit({ permission_mode: 'auto' }); close(0); },
    async ({ start, close }) => { await wait(250); assert.deepEqual(start.killed, []); close(0); },
  ]);
  assert.equal(r.code, 0);
  assert.equal(r.starts.length, 2);
  assert.match(r.stderr, /relay · auto mode goes on, its safety check is now answered by deepseek/);
});

test('an option relay does not know stays out of the later runs, and a claude command is not taken for a task', async () => {
  const r = await invoke(['relay', '--', '--new-thing', 'fix the login', '-vc'], [({ limit }) => limit(), ({ close }) => close(0)]);
  assert.deepEqual(r.starts[1].argv.slice(0, 4), ['-v', '--effort', 'low', '--settings']);
  assert.ok(!r.starts[1].argv.includes('fix the login'));
  const mcp = await invoke(['relay', '--', 'mcp', 'list'], []);
  assert.equal(mcp.code, 2);
  assert.equal(mcp.starts.length, 0);
  assert.match(mcp.stderr, /relay follows a session, run claude mcp without it/);
});

test('when our side is used up too, the session goes back by itself once the limit is over', async () => {
  const r = await invoke(['relay'], [
    ({ limit }) => limit(),
    async ({ hook, time }) => { time.now = START + 3601000; await hook('StopFailure', { error: 'rate_limit', last_assistant_message: 'free-daily-cap' }); },
    async ({ limit, close, start }) => { assert.equal(start.argv.at(-1), GO_ON); await limit(); close(0); },
    async ({ hook, close, start }) => { await hook('StopFailure', { error: 'rate_limit', last_assistant_message: 'free-daily-cap' }); await wait(200); assert.deepEqual(start.killed, []); close(0); },
  ]);
  assert.equal(r.starts.length, 4);
});

test('print mode prints only the answer of the run that finished', async () => {
  const say = (child, text) => child.stdout.emit('data', text);
  const r = await invoke(['relay', '--', '-p', '--output-format', 'json', 'count'], [
    async ({ limit, child, close }) => { say(child, '{"is_error":true}\n'); void limit(); await wait(20); close(1); },
    async ({ hook, child, close }) => { say(child, '{"result":"3"}\n'); await hook('Stop'); close(0); },
  ]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '{"result":"3"}\n');
  assert.deepEqual(r.starts.map(start => start.killed), [[], []]);
  assert.deepEqual(r.starts[1].argv, ['-p', '--output-format', 'json', '--effort', 'low', '--settings', r.starts[1].file, '--resume', ID, '--permission-mode', 'acceptEdits', '--', GO_ON]);
});

test('settings given by the person stay and get our hooks added', async () => {
  const own = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }], PreToolUse: [] } };
  const r = await invoke(['relay', '--', '--settings', JSON.stringify(own)], [({ close }) => close(0)]);
  const { settings } = r.starts[0];
  assert.equal(settings.model, 'opus');
  assert.deepEqual(settings.hooks.Stop[0], own.hooks.Stop[0]);
  assert.deepEqual([settings.hooks.Stop.length, settings.hooks.UserPromptSubmit.length, settings.hooks.StopFailure.length, settings.hooks.PreToolUse.length], [2, 1, 1, 0]);
  const bad = await invoke(['relay', '--', '--settings', '/no/such/file.json'], []);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /invalid-client-option · could not read the --settings you gave/);
});

test('events without the secret address are not heard', async () => {
  const r = await invoke(['relay'], [async ({ url, close, start }) => {
    const answer = await fetch(new URL('/other', url), { method: 'POST', body: JSON.stringify({ hook_event_name: 'StopFailure', error: 'billing_error', session_id: ID }) });
    assert.equal(answer.status, 404);
    await wait(200);
    assert.deepEqual(start.killed, []);
    assert.ok(!start.argv.join(' ').includes('127.0.0.1'));
    close(0);
  }]);
  assert.equal(r.starts.length, 1);
});

for (const option of ['--bg', '--cloud', '--bare', '--no-session-persistence']) test(`relay refuses ${option} before a start`, async () => {
  const r = await invoke(['relay', '--', option], []);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /invalid-client-option · relay follows a session in this terminal/);
});

test('a bad key stops relay, a busy model does not', async () => {
  const bad = await invoke(['relay'], [], { smoke: { status: 401, code: 'invalid-key' } });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /^fix · copy the key again whole/);
  const busy = await invoke(['relay'], [({ close }) => close(0)], { smoke: { status: 503, code: 'officina-busy' } });
  assert.equal(busy.code, 0);
  assert.match(busy.stderr, /^note · the free models are busy right now/);
  const none = await invoke(['relay'], [], { claude: false });
  assert.equal(none.code, 2);
  assert.match(none.stderr, /claude(\.exe| code) not found/);
});

test('arguments of claude are split into options with their values and the task', () => {
  const read = (...args) => { const { parts, words } = readArgs(args); return [parts.map(part => part.tokens.join(' ')), words]; };
  assert.deepEqual(read('-p', 'do it'), [['-p'], ['do it']]);
  assert.deepEqual(read('--allowedTools', 'Read', 'Bash(ls:*)', '--resume', '--', 'go'), [['--allowedTools Read Bash(ls:*)', '--resume'], ['go']]);
  assert.deepEqual(read('--append-system-prompt', '- be brief', '--resume', 'abc', '-c'), [['--append-system-prompt - be brief', '--resume abc', '-c'], []]);
  assert.deepEqual(read('--model=opus', 'task', '--new-option', 'value', '--new-flag', '--verbose'), [['--model=opus', '--new-option value', '--new-flag', '--verbose'], ['task']]);
});

test('the limit is read from the transcript, and from the words when the transcript has none', async () => {
  const none = { error: 'rate_limit', transcript_path: '/no/file' }, quick = () => {};
  assert.deepEqual(await planLimit({ ...none, last_assistant_message: LIMIT }, quick), { until: 0 });
  assert.equal(await planLimit({ ...none, last_assistant_message: 'temporarily limiting requests (not your usage limit)' }, quick), null);
  assert.equal(await planLimit({ ...none, error: 'server_error', last_assistant_message: LIMIT }, quick), null);
  assert.equal(await planLimit({ ...none, last_assistant_message: "API Error: 429 This request would exceed your organization's rate limit" }, quick), null);
  const file = path.join(tmpHome(), 's.jsonl'), row = { isApiErrorMessage: true, timestamp: new Date(START).toISOString(), message: { content: [{ text: LIMIT }] }, apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt: 7, rateLimitType: 'five_hour' } } };
  fs.writeFileSync(file, JSON.stringify(row) + '\n');
  assert.deepEqual(await planLimit({ error: 'rate_limit', transcript_path: file }, quick, () => START + 1000), { until: 7000, kind: 'five_hour' });
  assert.equal(await planLimit({ error: 'rate_limit', transcript_path: file }, quick, () => START + 60000), null);
});
