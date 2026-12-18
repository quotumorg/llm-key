import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY, tmpHome, cli, server, okServer, listFiles } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';
import { MODELS } from '../lib/models.mjs';

test('test command calls every catalog model once, with bearer, say ok and 16 tokens, without writes', async () => {
  const seen = [];
  const s = await server((req, res, body) => {
    seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
    res.end('{}');
  });
  try {
    const home = tmpHome();
    const r = await cli(['test'], { home, base: s.base });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(seen.map((x) => x.body.model), MODELS.map((m) => m.id));
    for (const x of seen) {
      assert.equal(x.auth, `Bearer ${KEY}`);
      assert.equal(x.url, '/v1/chat/completions');
      assert.equal(x.body.max_tokens, 16);
      assert.deepEqual(x.body.messages, [{ role: 'user', content: 'say ok' }]);
    }
    assert.equal(r.stdout.trim().split('\n').length, MODELS.length);
    for (const m of MODELS) assert.ok(r.stdout.includes(`ok · ${m.name} · `));
    assert.deepEqual(listFiles(home), []);
    assert.ok(!r.stdout.includes(KEY));
  } finally { await s.close(); }
});

for (const status of [401, 500]) test(`test command reports ${status} and continues selected models`, async () => {
  const seen = [];
  const s = await server((req, res, body) => {
    seen.push(JSON.parse(body).model);
    res.writeHead(seen.length === 1 ? status : 200);
    res.end(KEY);
  });
  try {
    const r = await cli(['test', '--model', MODEL, '--model', 'custom'], { home: tmpHome(), base: s.base });
    assert.equal(r.code, 1);
    assert.deepEqual(seen, [MODEL, 'custom']);
    assert.ok(r.stdout.includes(`fail · ${MODELS.find((m) => m.id === MODEL).name} · ${status}\n`));
    assert.match(r.stdout, /ok · custom · \d+ ms/);
    assert.ok(!r.stdout.includes(KEY));
  } finally { await s.close(); }
});

test('test command timeout has stable error code', async () => {
  const s = await server(() => {});
  try {
    const r = await cli(['test', '--model', 'custom'], { home: tmpHome(), base: s.base, timeoutMs: 30 });
    assert.equal(r.code, 1);
    assert.equal(r.stdout, 'fail · custom · timeout\n');
  } finally { await s.close(); }
});

test('test command missing key exits 2 without writes', async () => {
  const home = tmpHome();
  const r = await cli(['test'], { home, env: { QUOTUM_API_KEY: undefined } });
  assert.equal(r.code, 2);
  assert.deepEqual(listFiles(home), []);
});

test('test command hidden prompt supplies key and connection failure is stable', async () => {
  const { run } = await import('../lib/main.mjs');
  const s = await okServer();
  const base = s.base;
  let stdout = '', stderr = '', prompts = 0;
  const io = {
    env: { HOME: tmpHome(), LLM_KEY_BASE: base },
    stdout: { write: (s) => { stdout += s; } },
    stderr: { write: (s) => { stderr += s; } },
    prompt: async () => { prompts++; return KEY; },
  };
  try { assert.equal(await run(['test', '--model', MODEL], io), 0); }
  finally { await s.close(); }
  assert.equal(prompts, 1);
  assert.ok(!stdout.includes(KEY) && !stderr.includes(KEY));
  const failed = await cli(['test', '--model', 'custom'], { home: tmpHome(), base });
  assert.equal(failed.code, 1);
  assert.equal(failed.stdout, 'fail · custom · connection-error\n');
});
