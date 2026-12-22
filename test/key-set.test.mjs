import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { run, MODEL } from '../lib/main.mjs';
import { KEY, tmpHome, listFiles } from './helpers.mjs';

const files = {
  opencode: ['.config/opencode/opencode.json', '.local/share/opencode/auth.json'],
  hermes: ['.hermes/config.yaml', '.hermes/.env'],
  aider: ['.aider.conf.yml'],
  continue: ['.continue/config.yaml'],
};

function pasted(text, tty) {
  const stdin = Object.assign(new PassThrough(), { isTTY: tty, setRawMode: () => stdin });
  if (tty) stdin.write(`${text}\r`);
  else stdin.end(`${text}\n`);
  return stdin;
}

async function invoke(args, { home = tmpHome(), env = {}, status = 200, prompt, platform, stdin } = {}) {
  let stdout = '', stderr = '', prompts = 0;
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return Response.json({ error: { message: KEY }, choices: [{ message: { content: 'ok' } }] }, { status });
  };
  try {
    const code = await run(args, {
      env: { HOME: home, PATH: '', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1', ...env },
      stdout: { write: (s) => { stdout += s; } }, stderr: Object.assign(new EventEmitter(), { write: (s) => { stderr += s; } }),
      ...(stdin ? { stdin } : { prompt: async () => { prompts++; return prompt || ''; } }), platform,
    });
    assert.ok(!(stdout + stderr).includes(KEY));
    return { code, stdout, stderr, calls, prompts, home };
  } finally { globalThis.fetch = previous; }
}

test('key set refuses invalid shape without a request or writes', async () => {
  const r = await invoke(['key', 'set'], { env: { QUOTUM_API_KEY: 'bad' } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /that does not look like a key/);
  assert.equal(r.calls.length, 0);
  assert.deepEqual(listFiles(r.home), []);
});

test('key set failed test request writes nothing and redacts the key', async () => {
  const r = await invoke(['key', 'set', '--all'], { status: 401 });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /key rejected/);
  assert.equal(r.calls.length, 1);
  assert.deepEqual(listFiles(r.home), []);
});

for (const targets of [[], ['opencode'], ['hermes'], ['aider'], ['continue'], ['all']]) {
  test(`key set selects only ${targets.join(',') || 'default tools'} after one smoke request`, async () => {
    const r = await invoke(['key', 'set', ...targets.map((t) => `--${t}`)]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].headers.authorization, `Bearer ${KEY}`);
    assert.deepEqual(r.calls[0].body, { model: MODEL, messages: [{ role: 'user', content: 'reply with: ok' }], max_tokens: 16 });
    const chosen = targets.includes('all') ? Object.keys(files) : targets.length ? targets : ['opencode', 'hermes'];
    assert.deepEqual(listFiles(r.home).map((f) => path.relative(r.home, f)), chosen.flatMap((t) => files[t]).sort());
    for (const tool of ['opencode', 'hermes']) if (!chosen.includes(tool)) assert.ok(!r.stdout.includes(`${tool} not found`) && !r.stdout.includes(`run: ${tool}`));
  });
}

test('key set hidden prompt supplies the key', async () => {
  const r = await invoke(['key', 'set', '--opencode'], { env: { QUOTUM_API_KEY: '' }, prompt: KEY });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.prompts, 1);
  assert.equal(r.calls.length, 1);
});

for (const [name, args, tty] of [['key set', ['key', 'set', '--opencode'], true], ['the plain run', [], true], ['key set from a pipe', ['key', 'set', '--opencode'], false]]) {
  test(`the real hidden prompt takes the pasted key · ${name}`, async () => {
    const r = await invoke(args, { env: { QUOTUM_API_KEY: '' }, stdin: pasted(KEY, tty) });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /paste your quotum key/);
    assert.equal(r.calls[0].headers.authorization, `Bearer ${KEY}`);
  });
}

test('key set dry run preserves files and writes keep backups', async () => {
  const home = tmpHome();
  const file = path.join(home, files.opencode[0]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const original = '{"model":"keep","other":true}\n';
  fs.writeFileSync(file, original);
  const dry = await invoke(['key', 'set', '--opencode', '--dry-run'], { home });
  assert.equal(dry.code, 0, dry.stderr);
  assert.deepEqual(listFiles(home), [file]);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  const r = await invoke(['key', 'set', '--opencode'], { home });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(file + '.bak', 'utf8'), original);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).model, 'keep');
  assert.equal(fs.statSync(path.join(home, files.opencode[1])).mode & 0o777, 0o600);
});

test('help lists fourth additions and malformed command arguments are refused', async () => {
  const r = await invoke(['--help']);
  for (const text of ['free [--open]', 'key set', '--opencode', '--hermes', '--all']) assert.ok(r.stdout.includes(text));
  for (const args of [['key'], ['key', 'get'], ['key', 'set', '--codex'], ['key', 'set', '--cline'], ['free', '--all'], ['--open'], ['--all']]) {
    const bad = await invoke(args);
    assert.equal(bad.code, 2);
    assert.equal(bad.calls.length, 0);
    assert.deepEqual(listFiles(bad.home), []);
  }
});
