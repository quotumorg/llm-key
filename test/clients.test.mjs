import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { run } from '../lib/main.mjs';
import { doctorLine } from '../lib/clients.mjs';
import { KEY, tmpHome, server, listFiles, program, WINDOWS, HERMES } from './helpers.mjs';
import { MODELS } from '../lib/models.mjs';
const main = MODELS[0].id, small = MODELS[1].id;

function write(home, name, text, mode) {
  const file = path.join(home, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, mode ? { mode } : undefined);
}

async function invoke(args, options = {}) {
  const home = options.home || tmpHome(), bin = tmpHome(), calls = [], spawns = [];
  for (const name of options.binaries || ['claude', 'codex']) write(bin, program(name), '#!/bin/sh\n', 0o700);
  let stdout = '', stderr = '', prompts = 0, adapterUrl;
  const signals = new EventEmitter();
  const upstream = await server((req, res, body) => {
    calls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
    res.writeHead(options.status || 200);
    res.end(JSON.stringify(options.reply || { choices: [{ message: { content: 'ok' } }] }));
  });
  const spawn = (binary, argv, opts) => {
    spawns.push({ binary, argv, opts });
    assert.equal(opts.stdio, 'inherit');
    assert.ok(!JSON.stringify({ argv, env: opts.env }).includes(KEY));
    adapterUrl = binary === 'claude' ? opts.env.ANTHROPIC_BASE_URL : argv[3].match(/base_url="([^"]+)\/v1"/)[1];
    const child = new EventEmitter();
    child.kill = signal => { child.emit('close', null, signal); return true; };
    queueMicrotask(async () => {
      if (options.signal) { signals.emit(options.signal); return; }
      if (options.spawnError) { child.emit('error', Object.assign(new Error(KEY), { code: options.spawnError })); return; }
      if (options.clientRequest) {
        const r = await fetch(`${adapterUrl}/v1/${binary === 'claude' ? 'messages' : 'responses'}`, { method: 'POST', headers: { authorization: `Bearer ${opts.env.ANTHROPIC_AUTH_TOKEN || opts.env.LLM_KEY_LOCAL_TOKEN}` }, body: JSON.stringify({ model: 'client-model', input: 'hi', messages: [{ role: 'user', content: 'hi' }] }) });
        assert.equal(r.status, 200);
      }
      child.emit('close', options.exit ?? 7, null);
    });
    return child;
  };
  const before = listFiles(home).map(file => [file, fs.readFileSync(file, 'utf8')]);
  try {
    const code = await run(args, {
      env: { HOME: home, PATH: bin, LLM_KEY_BASE: upstream.base, QUOTUM_API_KEY: KEY, ...options.env },
      stdin: { isTTY: options.tty || false }, stdout: { write: s => stdout += s }, stderr: { write: s => stderr += s },
      prompt: async () => { prompts++; return options.prompt || ''; }, spawn, signals,
      now: () => Date.parse('2026-12-22T22:30:00Z'),
    });
    assert.ok(!(stdout + stderr).includes(KEY));
    if (adapterUrl) await assert.rejects(fetch(`${adapterUrl}/v1/models`));
    assert.deepEqual(listFiles(home).map(file => [file, fs.readFileSync(file, 'utf8')]), before);
    assert.equal(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM'), 0);
    return { code, stdout, stderr, calls, spawns, prompts, home };
  } finally { await upstream.close(); }
}

for (const command of ['claude', 'codex']) {
  test(`${command} uses one-token smoke, session token, local adapter and passes through exit`, async () => {
    const r = await invoke([command, '--', '--client-option', 'literal; $(false)'], { clientRequest: true, env: { ANTHROPIC_API_KEY: 'own-key' } });
    assert.equal(r.code, 7);
    assert.equal(r.calls.length, 2);
    assert.equal(r.calls[0].body.max_tokens, 1);
    assert.equal(r.calls[0].body.model, main);
    assert.equal(r.calls[0].auth, `Bearer ${KEY}`);
    const { argv, opts } = r.spawns[0];
    assert.match(opts.env[command === 'claude' ? 'ANTHROPIC_AUTH_TOKEN' : 'LLM_KEY_LOCAL_TOKEN'], /^[a-f0-9]{48}$/);
    if (command === 'claude') {
      assert.deepEqual(argv, ['--effort', 'low', '--client-option', 'literal; $(false)']);
      assert.ok(!('ANTHROPIC_API_KEY' in opts.env));
      for (const name of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL']) assert.equal(opts.env[name], main);
      for (const name of ['ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL']) assert.equal(opts.env[name], main);
      assert.equal(opts.env.API_TIMEOUT_MS, '600000');
      assert.equal(opts.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '131072');
      assert.match(r.stderr, /claude code · deepseek v4.1 flash 1214 uncensored via quotum · this session only, your own claude setup is unchanged/);
    } else {
      assert.deepEqual(argv.slice(0, 3), ['-c', 'model_provider="quotum"', '-c']);
      assert.match(argv[3], /^model_providers\.quotum=\{name="quotum",base_url="http:\/\/127\.0\.0\.1:\d+\/v1",env_key="LLM_KEY_LOCAL_TOKEN",wire_api="responses"\}$/);
      assert.deepEqual(argv.slice(4), ['-c', `model="${main}"`, '-c', 'model_auto_compact_token_limit=120000', '-c', 'model_reasoning_effort="low"', '--client-option', 'literal; $(false)']);
      assert.match(r.stderr, /codex · deepseek v4.1 flash 1214 uncensored via quotum · this session only, your own codex setup is unchanged/);
    }
  });
  test(`${command} missing binary exits 2 without smoke or spawn`, async () => {
    const r = await invoke([command], { binaries: [] });
    assert.equal(r.code, 2);
    assert.match(r.stderr, WINDOWS ? new RegExp(`${command}\\.exe not found on your path`) : command === 'claude' ? /claude code not found · install: npm i -g @anthropic-ai\/claude-code/ : /codex not found · install: npm i -g @openai\/codex\b/);
    assert.equal(r.calls.length + r.spawns.length, 0);
  });
  test(`${command} smoke failure exits 1 before adapter or spawn`, async () => {
    const r = await invoke([command], { status: 429, reply: { error: { code: 'officina-busy', message: KEY } } });
    assert.equal(r.code, 1);
    assert.equal(r.calls.length, 1);
    assert.equal(r.spawns.length, 0);
    assert.match(r.stderr, /fix · the free models are busy right now · retry in a minute, nothing is wrong with your key/);
  });
  test(`${command} explicit model and signal cleanup`, async () => {
    const r = await invoke([command, '--model', MODELS[2].id], { signal: 'SIGTERM' });
    assert.equal(r.code, 143);
    assert.equal(r.calls[0].body.model, MODELS[2].id);
  });
  test(`${command} spawn errors redact keys and close the adapter`, async () => {
    const r = await invoke([command], { spawnError: 'EACCES' });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /client-failed/);
  });
}

test('claude small default is uncensored with and without the flag, and the old qwen id still works', async () => {
  const plain = await invoke(['claude']);
  assert.equal(plain.spawns[0].opts.env.ANTHROPIC_SMALL_FAST_MODEL, 'officina-deepseek-v4-1-flash-1214-uncensored');
  const old = await invoke(['claude', '--model', 'officina-qwen4-35b-a3b']);
  assert.equal(old.spawns[0].opts.env.ANTHROPIC_MODEL, 'officina-qwen4-35b-a3b-uncensored');
  const r = await invoke(['claude', '--uncensored']);
  assert.equal(r.spawns[0].opts.env.ANTHROPIC_SMALL_FAST_MODEL, 'officina-deepseek-v4-1-flash-1214-uncensored');
  const custom = await invoke(['claude', '--small-model', MODELS[2].id, '--model', small]);
  assert.equal(custom.spawns[0].opts.env.ANTHROPIC_SMALL_FAST_MODEL, MODELS[2].id);
  assert.equal(custom.spawns[0].opts.env.ANTHROPIC_MODEL, small);
});
test('claude session ignores a provider set in the shell or in claude settings', async () => {
  const providers = Object.fromEntries(['BEDROCK', 'VERTEX', 'FOUNDRY', 'MANTLE', 'GATEWAY', 'ANTHROPIC_AWS', 'ANTHROPIC_GOOGLE_CLOUD'].map(name => [`CLAUDE_CODE_USE_${name}`, '1']));
  const r = await invoke(['claude'], { env: { ...providers, ANTHROPIC_BASE_URL: 'https://other.example', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' } });
  const { env } = r.spawns[0].opts;
  assert.deepEqual(Object.keys(env).filter(name => name.startsWith('CLAUDE_CODE_USE_')), ['CLAUDE_CODE_USE_POWERSHELL_TOOL']);
  assert.match(env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST, '1');
  const codex = await invoke(['codex'], { env: { CLAUDE_CODE_USE_BEDROCK: '1' } });
  assert.equal(codex.spawns[0].opts.env.CLAUDE_CODE_USE_BEDROCK, '1');
  assert.ok(!('CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST' in codex.spawns[0].opts.env));
});
for (const args of [['claude', '--model', 'unknown'], ['claude', '--small-model'], ['codex', '--uncensored'], ['codex', '--model'], ['serve', '--port', '65536'], ['serve', '--port', '-1'], ['cursor', '--model', main], ['doctor', '--bad']]) {
  test(`client arguments rejected before requests: ${args.join(' ')}`, async () => {
    const r = await invoke(args);
    assert.equal(r.code, 2);
    assert.equal(r.calls.length + r.spawns.length, 0);
  });
}

test('saved key lookup uses opencode auth before tty prompt and never prompts a pipe', async () => {
  const home = tmpHome();
  write(home, '.local/share/opencode/auth.json', JSON.stringify({ quotum: { type: 'api', key: KEY } }));
  const saved = await invoke(['claude'], { home, env: { QUOTUM_API_KEY: '' } });
  assert.equal(saved.calls[0].auth, `Bearer ${KEY}`);
  const prompt = await invoke(['claude'], { env: { QUOTUM_API_KEY: '' }, tty: true, prompt: KEY });
  assert.equal(prompt.prompts, 1);
  assert.equal(prompt.code, 7);
  const noKey = await invoke(['claude'], { env: { QUOTUM_API_KEY: '' } });
  assert.equal(noKey.code, 2);
  assert.equal(noKey.prompts + noKey.calls.length, 0);
  assert.match(noKey.stderr, /no key · run: npx llm-key login/);
});

test('saved key lookup reads fake hermes content in memory and env takes precedence', async t => {
  const home = tmpHome(), original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === path.join(home, HERMES, '.env') ? 'export QUOTUM_API_KEY="qf_in_memory_fake_key"\n' : original(file, ...args));
  const saved = await invoke(['claude'], { home, env: { QUOTUM_API_KEY: '' } });
  assert.equal(saved.calls[0].auth, 'Bearer qf_in_memory_fake_key');
  const env = await invoke(['claude'], { home });
  assert.equal(env.calls[0].auth, `Bearer ${KEY}`);
});

test('cursor prints settings only, without requests or writes', async () => {
  const r = await invoke(['cursor']);
  assert.equal(r.code, 0);
  assert.equal(r.calls.length + r.spawns.length, 0);
  const lines = r.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 5);
  assert.equal(lines[0], 'openai api key · your quotum key (paste it whole, it starts with qf_ or qk_)');
  assert.match(lines[1], /^override openai base url · http:\/\/127\.0\.0\.1:\d+\/v1$/);
  assert.equal(lines[2], `add model · ${main}`);
  assert.equal(lines[3], 'then quit cursor fully and reopen it, a reload is not enough');
  assert.equal(lines[4], 'cursor calls the base url from its own servers, so a local adapter or 127.0.0.1 url does not work there');
});

test('doctor clean home gives all ok and one smoke request', async () => {
  const r = await invoke(['doctor']);
  assert.equal(r.code, 0);
  assert.ok(r.stdout.trim().split('\n').every(line => line.startsWith('ok · ')));
  assert.match(r.stdout, /ok · run: npx llm-key claude/);
  assert.match(r.stdout, /ok · run: npx llm-key codex\b/);
  assert.equal(r.calls.length, 1);
});

test('doctor diagnoses config and env urls, conflicting anthropic key and missing clients', async () => {
  const home = tmpHome();
  for (const [file, content] of [['.config/opencode/opencode.json', '{"provider":{"quotum":{"options":{"baseURL":"https://api.quotum.org"}}}}'], [`${HERMES}/config.yaml`, 'providers:\n  quotum:\n    api: https://api.quotum.org/v1/v1\n'], [path.join('.codex', 'config.toml'), 'base_url="https://api.quotum.org/v1/responses"'], ['.claude/settings.json', '{"env":{"ANTHROPIC_BASE_URL":"https://api.quotum.org/v1/v1"}}']]) write(home, file, content);
  const r = await invoke(['doctor'], { home, binaries: [], env: { OPENAI_BASE_URL: 'https://api.quotum.org/', OPENAI_API_BASE: 'https://api.quotum.org/v1/chat/completions', ANTHROPIC_API_KEY: 'fake' } });
  assert.equal(r.code, 1);
  assert.equal(r.stdout.split('fix · use https://api.quotum.org/v1').length - 1, 6);
  assert.match(r.stdout, /fix · ANTHROPIC_API_KEY overrides claude code's login/);
  assert.match(r.stdout, WINDOWS ? /fix · claude\.exe not found/ : /fix · claude code not found/);
  assert.match(r.stdout, /fix · codex(\.exe)? not found/);
});
for (const [status, code, expected] of [[401, 'invalid-key', /copy the key again/], [429, 'free-daily-cap', /free tokens for today are used up · they renew at 00:00 utc/], [429, 'free-queue-full', /the free models are busy right now/], [429, 'free-busy', /free keys run one call at a time/], [429, 'officina-busy', /the free models are busy right now/], [403, 'free-join-discord', /join the quotum discord/], [503, 'free-guild-unavailable', /could not check discord membership/]]) {
  test(`doctor smoke diagnosis ${code}`, async () => {
    const r = await invoke(['doctor'], { status, reply: { error: { code, message: KEY } } });
    assert.equal(r.code, 1);
    assert.match(r.stdout, expected);
  });
}
for (const key of ['qf_short', 'qf_fake key with spaces', 'qf_fake_key_with_a_newline\n', 'wrongprefix0123456789']) {
  test(`doctor rejects invalid key shape ${JSON.stringify(key)}`, async () => {
    const r = await invoke(['doctor'], { env: { QUOTUM_API_KEY: key } });
    assert.equal(r.code, 1);
    assert.match(r.stdout, /fix · the key looks cut off, copy it again whole/);
    assert.ok(!(r.stdout + r.stderr).includes(key));
    assert.equal(r.calls.length, 0);
  });
}

test('plain configure offers installed client commands after normal output', async () => {
  const home = tmpHome(), bin = tmpHome();
  for (const name of ['claude', 'codex']) write(bin, program(name), '#!/bin/sh\n', 0o700);
  const upstream = await server((req, res) => res.end('{}'));
  let stdout = '';
  try {
    const code = await run([], { env: { HOME: home, PATH: bin, LLM_KEY_BASE: upstream.base, QUOTUM_API_KEY: KEY }, stdout: { write: s => stdout += s }, stderr: { write() {} } });
    assert.equal(code, 0);
    assert.match(stdout, /also: npx llm-key claude\nalso: npx llm-key codex\n$/);
    assert.ok(!stdout.includes(KEY));
  } finally { await upstream.close(); }
});

test('serve uses requested port, prints local urls and token, then closes on ctrl-c', { timeout: 3000 }, async () => {
  const home = tmpHome(), signals = new EventEmitter();
  let stdout = '', stderr = '', localUrl, localToken, probe;
  const running = run(['serve', '--port', '0'], {
    env: { HOME: home, PATH: '', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1' }, signals,
    stdin: { isTTY: false }, stderr: { write: s => stderr += s },
    stdout: { write(s) {
      stdout += s;
      if (s.startsWith('token: ')) {
        localUrl = stdout.match(/anthropic base url · (\S+)/)[1];
        localToken = s.trim().slice(7);
        probe = (async () => {
          try {
            const response = await fetch(`${localUrl}/v1/messages/count_tokens`, { method: 'POST', headers: { 'x-api-key': localToken }, body: '{"messages":[]}' });
            assert.equal(response.status, 200);
          } finally { signals.emit('SIGINT'); }
        })();
      }
    } },
  });
  assert.equal(await running, 130);
  await probe;
  assert.equal(stderr, '');
  assert.match(localToken, /^[a-f0-9]{48}$/);
  assert.ok(stdout.includes(`openai responses base url · ${localUrl}/v1`));
  assert.ok(!stdout.includes(KEY));
  await assert.rejects(fetch(`${localUrl}/v1/models`));
  assert.equal(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM'), 0);
  assert.deepEqual(listFiles(home), []);
});

for (const command of ['cursor', 'doctor', 'codex', 'serve']) {
  test(`${command} missing key returns 2 without requests or prompt on a pipe`, async () => {
    const r = await invoke([command], { env: { QUOTUM_API_KEY: '' } });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /no key · run: npx llm-key login/);
    assert.equal(r.calls.length + r.spawns.length + r.prompts, 0);
  });
}

test('doctor connection failure uses configured base and never echoes exceptions', async () => {
  let stdout = '', stderr = '', requests = 0;
  const code = await run(['doctor'], {
    env: { HOME: tmpHome(), PATH: '', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1' }, stdin: { isTTY: false },
    stdout: { write: s => stdout += s }, stderr: { write: s => stderr += s },
    fetch: async () => { requests++; throw new Error(KEY); },
  });
  assert.equal(code, 1);
  assert.equal(requests, 1);
  assert.match(stdout, /fix · could not reach http:\/\/127\.0\.0\.1:9\/v1/);
  assert.ok(!(stdout + stderr).includes(KEY));
});

test('claude options after separator never change adapter model defaults', async () => {
  const r = await invoke(['claude', '--uncensored', '--', '--small-model', 'client-value']);
  assert.equal(r.spawns[0].opts.env.ANTHROPIC_SMALL_FAST_MODEL, 'officina-deepseek-v4-1-flash-1214-uncensored');
  assert.deepEqual(r.spawns[0].argv, ['--effort', 'low', '--small-model', 'client-value']);
});

for (const [code, reset, clock, expected] of [['free-daily-cap', '2026-12-23T00:00:00.000Z', '2026-12-22T22:30:00Z', 'free tokens for today are used up · they renew at 00:00 utc, in 1h 30m'], ['free-daily-cap', '2026-12-23T00:00:00.000Z', '2026-12-22T00:00:30Z', 'free tokens for today are used up · they renew at 00:00 utc, in 24h 0m'], ['free-pool-spent', '2026-12-22T20:00:00.000Z', '2026-12-22T19:59:30Z', 'free tokens for today are used up · they renew at 20:00 utc, in 0h 1m']]) {
  test(`doctor quota line counts down to the gateway reset ${code} at ${clock}`, () => {
    assert.equal(doctorLine({ ok: false, status: 429, code, reset }, 'https://api.quotum.org/v1', () => Date.parse(clock)), expected);
  });
}
test('doctor reads the reset from a real gateway 429 body', async () => {
  const r = await invoke(['doctor'], { status: 429, reply: { error: { code: 'free-daily-cap', reset: '2026-12-23T00:00:00.000Z', reset_at: '2026-12-23T00:00:00.000Z', message: 'free daily tokens are used up; retry after 00:00 utc' } } });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /fix · free tokens for today are used up · they renew at 00:00 utc, in 1h 30m/);
});

test('our model starts at low effort, a level the person saved for it or gives now wins', async () => {
  const home = tmpHome(), argv = async (args, options) => (await invoke(args, options)).spawns[0].argv;
  write(home, '.claude/settings.json', JSON.stringify({ effortLevel: 'xhigh', modelSettings: { 'claude-opus-5-6': { effortLevel: 'max' } } }));
  assert.deepEqual(await argv(['claude', '--', '--effort', 'high'], { home }), ['--effort', 'low', '--effort', 'high']);
  write(home, '.claude/settings.json', JSON.stringify({ modelSettings: { [main]: { effortLevel: 'medium' } } }));
  assert.deepEqual(await argv(['claude'], { home }), []);
  assert.deepEqual(await argv(['claude'], { env: { CLAUDE_CONFIG_DIR: path.join(home, '.claude') } }), []);
  for (const command of ['claude', 'codex']) assert.ok(!(await argv([command, '--model', small])).some(arg => arg.includes('effort')));
  // a level from the shell would beat /effort inside the session
  const shell = await invoke(['claude'], { env: { CLAUDE_CODE_EFFORT_LEVEL: 'max' } });
  assert.ok(!('CLAUDE_CODE_EFFORT_LEVEL' in shell.spawns[0].opts.env));
});

test('claude keeps a context window the user already set', async () => {
  const r = await invoke(['claude'], { env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '65536' } });
  assert.equal(r.spawns[0].opts.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '65536');
});

test('claude and codex compact before the window of a smaller model is full', async () => {
  for (const [id, window, limit] of [[MODELS[1].id, '131072', 120000], [MODELS[2].id, '131072', 120000]]) {
    const claude = await invoke(['claude', '--model', id]);
    assert.equal(claude.spawns[0].opts.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, window);
    const codex = await invoke(['codex', '--model', id]);
    assert.ok(codex.spawns[0].argv.includes(`model_auto_compact_token_limit=${limit}`));
  }
});
