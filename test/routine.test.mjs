import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../lib/main.mjs';
import { KEY, tmpHome, listFiles, WINDOWS } from './helpers.mjs';

async function invoke(args, { headers = {}, clock = '2026-12-18T17:00:00Z', fail = false, env = {}, handler } = {}) {
  const home = tmpHome();
  let stdout = '', stderr = '';
  const seen = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    seen.push(JSON.parse(options.body));
    if (fail) throw new Error(KEY);
    if (handler) return handler(seen);
    return Response.json({ choices: [{ message: { content: 'ok' } }] }, { headers });
  };
  try {
    const code = await run(args, { env: { HOME: home, PATH: '', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1', ...env }, prompt: async () => '', now: () => Date.parse(clock), stdout: { write: (s) => { stdout += s; } }, stderr: { write: (s) => { stderr += s; } } });
    assert.deepEqual(listFiles(home), []);
    assert.ok(!(stdout + stderr).includes(KEY));
    return { code, stdout, stderr, seen };
  } finally { globalThis.fetch = previous; }
}

test('routine dry run quotes arguments and does not invoke hermes', async () => {
  const r = await invoke(['routine', 'every day', "say 'ok'; $(false)", '--telegram', '--dry-run'], { env: { QUOTUM_API_KEY: '' } });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, `hermes cron create 'every day' 'say '"'"'ok'"'"'; $(false)' --deliver telegram\n`);
  assert.equal(r.seen.length, 0);
});
test('routine missing hermes prints command and exits 2', async () => {
  const r = await invoke(['routine', 'daily', 'hi']);
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "hermes cron create 'daily' 'hi'\n");
});
for (const exit of [0, 7]) {
  test(`routine PATH stub receives literal args and handles exit ${exit}`, { skip: WINDOWS && 'the stand-in is a shell script' }, async () => {
    const dir = tmpHome();
    const log = path.join(dir, 'args.json');
    fs.writeFileSync(path.join(dir, 'hermes'), `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2))); process.exit(${exit});\n`, { mode: 0o700 });
    const r = await invoke(['routine', '* * * * *', 'hello; $(false)', '--telegram'], { env: { PATH: dir } });
    assert.equal(r.code, exit === 0 ? 0 : 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(log)), ['cron', 'create', '* * * * *', 'hello; $(false)', '--deliver', 'telegram']);
  });
}
for (const args of [['routine'], ['routine', 'daily'], ['routine', '', 'hi'], ['routine', 'daily', 'hi', 'extra']]) {
  test(`routine validates ${JSON.stringify(args)}`, async () => assert.equal((await invoke(args)).code, 2));
}

test('help lists third additions', async () => {
  const r = await invoke(['--help']);
  for (const text of ['status', '--no-call', '--cap', 'routine', '--telegram']) assert.ok(r.stdout.includes(text));
});
