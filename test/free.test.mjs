import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../lib/main.mjs';
import { KEY, tmpHome, listFiles, WINDOWS } from './helpers.mjs';

async function invoke(args, { home = tmpHome(), env = {}, status = 200, prompt, platform } = {}) {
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
      stdout: { write: (s) => { stdout += s; } }, stderr: { write: (s) => { stderr += s; } },
      prompt: async () => { prompts++; return prompt || ''; }, platform,
    });
    assert.ok(!(stdout + stderr).includes(KEY));
    return { code, stdout, stderr, calls, prompts, home };
  } finally { globalThis.fetch = previous; }
}

test('free names every way to sign in without a key, request or writes', async () => {
  const r = await invoke(['free'], { env: { QUOTUM_API_KEY: '' } });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /https:\/\/app.quotum.org\/free/);
  assert.match(r.stdout, /sign in with google, discord, github, email or a wallet, then copy your free qf_ key/);
  assert.match(r.stdout, /qf_/);
  assert.equal(r.prompts, 0);
  assert.equal(r.calls.length, 0);
  assert.deepEqual(listFiles(r.home), []);
});

for (const [platform, bin] of [['darwin', 'open'], ['linux', 'xdg-open']]) {
  test(`free opens only with --open using a ${bin} PATH stub`, { skip: WINDOWS && 'the stand-in is a shell script' }, async () => {
    const home = tmpHome();
    const log = path.join(home, 'opened.json');
    fs.writeFileSync(path.join(home, bin), `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
    const env = { PATH: home, QUOTUM_API_KEY: '' };
    assert.equal((await invoke(['free'], { home, env, platform })).code, 0);
    assert.ok(!fs.existsSync(log));
    const r = await invoke(['free', '--open'], { home, env, platform });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(log, 'utf8')), ['https://app.quotum.org/free']);
    assert.equal(r.calls.length, 0);
    assert.equal(r.prompts, 0);
  });
}

test('free opener failure keeps the url and reports a stable error', async () => {
  const r = await invoke(['free', '--open'], { platform: 'linux' });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /https:\/\/app.quotum.org\/free/);
  assert.match(r.stderr, /browser-open-failed/);
});
