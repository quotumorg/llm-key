import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KEY, tmpHome, server, okServer, cli, listFiles } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';

test('smoke ok sends bearer key and model, prints ok line', async () => {
  let seen;
  const s = await server((req, res, body) => {
    seen = { auth: req.headers.authorization, ua: req.headers['user-agent'], url: req.url, body: JSON.parse(body) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ model: MODEL }));
  });
  const home = tmpHome();
  const r = await cli([], { home, base: s.base });
  await s.close();
  assert.equal(r.code, 0);
  assert.equal(seen.auth, `Bearer ${KEY}`);
  assert.equal(seen.url, '/v1/chat/completions');
  assert.equal(seen.body.model, MODEL);
  assert.equal(seen.body.max_tokens, 16);
  assert.match(seen.ua, /^llm-key\/\d+\.\d+\.\d+$/);
  assert.match(r.stdout, new RegExp(`^ok · ${MODEL} · \\d+ ms`));
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
});

const cases = [
  [401, 'key rejected'],
  [403, 'key rejected'],
  [402, 'no credit on this key'],
  [429, 'daily free quota used up, it resets at the next daily reset'],
  [500, 'quotum api is not answering, try again in a minute'],
  [503, 'quotum api is not answering, try again in a minute'],
  [403, 'join the quotum discord at https://quotum.org/discord, then run llm-key login again', 'free-join-discord'],
  [503, 'could not check discord membership right now · try again in a minute', 'free-guild-unavailable'],
  [429, 'model busy, try again in a minute', 'free-queue-full'],
  [503, 'model busy, try again in a minute', 'officina-busy'],
  [429, 'this free key has another call running, free keys run one call at a time', 'free-busy'],
];

for (const [status, msg, code] of cases) {
  test(`smoke ${status}${code ? ' ' + code : ''} prints plain line, redacts key, writes nothing`, async () => {
    const s = await server((req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code, message: `bad key ${KEY} for you` } }));
    });
    const home = tmpHome();
    fs.mkdirSync(`${home}/.hermes`);
    const r = await cli([], { home, base: s.base });
    await s.close();
    assert.equal(r.code, 1);
    assert.ok(r.stderr.includes(msg), r.stderr);
    assert.ok(r.stderr.includes('bad key <key> for you'));
    assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
    assert.deepEqual(listFiles(home), []);
  });
}

test('smoke timeout reports api not answering', async () => {
  const s = await server(() => {});
  const home = tmpHome();
  const r = await cli([], { home, base: s.base, timeoutMs: 200 });
  await s.close();
  assert.equal(r.code, 1);
  assert.match(r.stderr, /quotum api is not answering, try again in a minute/);
  assert.ok(!r.stderr.includes(KEY));
  assert.deepEqual(listFiles(home), []);
});

test('connection refused reports api not answering', async () => {
  const s = await okServer();
  const base = s.base;
  await s.close();
  const r = await cli([], { home: tmpHome(), base });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /quotum api is not answering/);
});

test('bad key format exits 1 without echoing it', async () => {
  const r = await cli([], { home: tmpHome(), base: 'http://127.0.0.1:9/v1', env: { QUOTUM_API_KEY: 'short key' } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /that does not look like a key/);
  assert.match(r.stderr, /app\.quotum\.org\/free/);
  assert.ok(!r.stderr.includes('short key'));
});

test('missing key prompts and empty answer exits 1', async () => {
  const r = await cli([], { home: tmpHome(), base: 'http://127.0.0.1:9/v1', env: { QUOTUM_API_KEY: undefined } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /https:\/\/app\.quotum\.org\/free/);
});

test('--help and --version', async () => {
  const h = await cli(['--help'], { home: tmpHome() });
  assert.equal(h.code, 0);
  assert.match(h.stdout, /--dry-run/);
  const v = await cli(['--version'], { home: tmpHome() });
  assert.equal(v.stdout.trim(), '0.6.0');
});
