import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { mcp } from '../lib/mcp.mjs';
import { startAdapter } from '../lib/serve.mjs';
import { MODELS } from '../lib/models.mjs';
import { cli, server, tmpHome, WINDOWS } from './helpers.mjs';

const KEY = 'qk_FAKEtestKEY_0123456789abcdef';
const env = { QUOTUM_API_KEY: KEY };

// The gateway's rule for an account key: a body it answered in the last ten minutes is refused, unless the call names itself.
async function gateway(t) {
  const answered = new Set();
  const s = await server((req, res, body) => {
    const name = req.headers['idempotency-key'] ?? body;
    if (req.headers['idempotency-key'] !== undefined) assert.match(name, /^[\w.-]{8,128}$/);
    const again = answered.has(name);
    answered.add(name);
    res.writeHead(again ? 409 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(again ? { error: { code: 'duplicate-request', message: 'duplicate request' } } :
      { model: JSON.parse(body).model, choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
  });
  t.after(() => s.close());
  return s.base;
}

function clients(home) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['claude', 'codex']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return bin;
}

test('a dry run does not use up the install that follows it', async (t) => {
  const base = await gateway(t), home = tmpHome();
  for (const argv of [['--dry-run'], [], []]) {
    const r = await cli(argv, { home, base, env });
    assert.equal(r.code, 0, `${argv}: ${r.stderr}`);
  }
  assert.ok(fs.existsSync(path.join(home, '.config', 'opencode', 'opencode.json')));
});

test('doctor, claude and codex start one after the other', { skip: WINDOWS && 'the stand-in is a shell script' }, async (t) => {
  const base = await gateway(t), home = tmpHome(), PATH = clients(home);
  for (const command of ['doctor', 'claude', 'codex', 'claude']) {
    const r = await cli([command], { home, base, env: { ...env, PATH } });
    assert.equal(r.code, 0, `${command}: ${r.stdout}${r.stderr}`);
  }
});

for (const argv of [['test', '--model', MODELS[0].id], ['swarm', 'is a hot dog a sandwich?'], ['spend']]) test(`${argv[0]} can be run again at once`, async (t) => {
  const base = await gateway(t), home = tmpHome();
  for (let i = 0; i < 2; i++) {
    const r = await cli(argv, { home, base, env });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /409/);
  }
});

test('mcp ask answers the same question twice', async (t) => {
  const base = await gateway(t), input = new PassThrough(), output = new PassThrough();
  const done = mcp({ base, key: KEY, model: MODELS[0].id, input, output });
  const replies = [];
  output.on('data', (chunk) => { for (const line of String(chunk).split('\n').filter(Boolean)) replies.push(JSON.parse(line)); if (replies.length === 1) ask(2); else input.end(); });
  const ask = (id) => input.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'ask', arguments: { question: 'hi' } } }) + '\n');
  ask(1);
  await done;
  assert.deepEqual(replies.map((r) => Boolean(r.result.isError)), [false, false], JSON.stringify(replies));
});

for (const route of ['messages', 'responses']) test(`the adapter sends a repeated ${route} request again`, async (t) => {
  const base = await gateway(t);
  const adapter = await startAdapter({ base, key: KEY, token: 'local', models: { main: MODELS[0].id, small: MODELS[1].id } });
  t.after(() => adapter.close());
  for (let i = 0; i < 2; i++) {
    const r = await fetch(`${adapter.url}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'local' }, body: JSON.stringify({ model: 'client-model', input: 'hi', messages: [{ role: 'user', content: 'hi' }] }) });
    assert.equal(r.status, 200, await r.text());
  }
});
