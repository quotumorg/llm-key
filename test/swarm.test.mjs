import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cli, KEY, tmpHome, listFiles } from './helpers.mjs';
import { MODELS } from '../lib/models.mjs';

async function mocked(fn, handler) {
  const previous = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    const request = { url, ...JSON.parse(options.body), auth: options.headers.authorization, ua: options.headers['user-agent'] };
    seen.push(request);
    return handler ? handler(request, options, seen) : Response.json({ choices: [{ message: { content: `answer ${KEY}` } }], usage: { prompt_tokens: 7, completion_tokens: 3 } });
  };
  try { await fn(seen); } finally { globalThis.fetch = previous; }
}

const options = () => ({ home: tmpHome(), base: 'http://127.0.0.1:9/v1' });

test('swarm defaults to three parallel requests with usage, auth, redaction and no writes', async () => {
  const KEY = 'qk_FAKEtestKEY_0123456789abcdef';
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await mocked(async (seen) => {
    const opts = { ...options(), env: { QUOTUM_API_KEY: KEY } };
    const r = await cli(['swarm', 'question'], opts);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(seen.length, 3);
    assert.deepEqual(seen.map((r) => r.model), MODELS.slice(0, 3).map((m) => m.id));
    for (const request of seen) {
      assert.equal(request.url, opts.base + '/chat/completions');
      assert.equal(request.auth, `Bearer ${KEY}`);
      assert.match(request.ua, /^llm-key\/\d+\.\d+\.\d+$/);
      assert.equal(request.max_tokens, 512);
      assert.deepEqual(request.messages, [{ role: 'user', content: 'question' }]);
    }
    for (const m of MODELS.slice(0, 3)) assert.ok(r.stdout.includes(m.name));
    assert.match(r.stdout, / · \d+ ms · 7\/3 tokens\nanswer <key>/);
    assert.ok(!r.stdout.includes(KEY));
    assert.deepEqual(listFiles(opts.home), []);
  }, async (_request, _options, seen) => {
    if (seen.length === 3) release();
    await gate;
    return Response.json({ choices: [{ message: { content: `answer ${KEY}` } }], usage: { prompt_tokens: 7, completion_tokens: 3 } });
  });
});

test('swarm on a free key asks one model at a time, so the one-call limit fails none of them', async () => {
  let open = 0;
  await mocked(async (seen) => {
    const r = await cli(['swarm', 'question'], options());
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(seen.map((r) => r.model), MODELS.slice(0, 3).map((m) => m.id));
    assert.doesNotMatch(r.stdout, /fail · /);
  }, async () => {
    if (open) return Response.json({ error: { code: 'free-busy' } }, { status: 429 });
    open++;
    await new Promise((resolve) => setImmediate(resolve));
    open--;
    return Response.json({ choices: [{ message: { content: 'answer' } }] });
  });
});

test('swarm selected models, token limit and json retain partial successes', async () => {
  await mocked(async (seen) => {
    const r = await cli(['swarm', 'q', '--models', 'a,b,a', '--max-tokens', '24', '--json'], options());
    assert.equal(r.code, 0, r.stderr);
    const answers = JSON.parse(r.stdout);
    assert.deepEqual(answers.map((a) => a.model), ['a', 'b']);
    assert.equal(answers[0].answer, 'yes');
    assert.deepEqual(answers[0].usage, { prompt_tokens: 2, completion_tokens: 1 });
    assert.equal(typeof answers[0].ms, 'number');
    assert.equal(answers[1].error, '401');
    assert.ok(seen.every((r) => r.max_tokens === 24));
  }, (r) => r.model === 'b' ? new Response(KEY, { status: 401 }) : Response.json({ choices: [{ message: { content: 'yes' } }], usage: { prompt_tokens: 2, completion_tokens: 1 } }));
});

for (const kind of ['http', 'invalid', 'connection', 'timeout']) test(`swarm all ${kind} failures exit 1`, async () => {
  await mocked(async () => {
    const r = await cli(['swarm', 'q', '--models', 'a,b'], { ...options(), timeoutMs: 10 });
    assert.equal(r.code, 1);
    assert.equal((r.stdout.match(/fail · /g) || []).length, 2);
    assert.ok(!r.stdout.includes(KEY));
  }, (_r, opts) => {
    if (kind === 'http') return new Response(KEY, { status: 500 });
    if (kind === 'invalid') return Response.json({ choices: [] });
    if (kind === 'connection') throw new Error(KEY);
    return new Promise((_resolve, reject) => opts.signal.addEventListener('abort', () => reject(new Error(KEY))));
  });
});

for (const args of [['swarm'], ['swarm', 'q', '--max-tokens', '0'], ['swarm', 'q', '--max-tokens', '1.5'], ['swarm', 'q', '--models', 'a,,b'], ['swarm', 'q', '--models'], ['swarm', 'q', 'extra']]) test(`invalid arguments ${args.join(' ')} exit 2 before requests`, async () => {
  await mocked(async (seen) => {
    assert.equal((await cli(args, options())).code, 2);
    assert.equal(seen.length, 0);
  });
});

test('swarm json redacts an echoed key before json encoding', async () => {
  const key = 'sk-FAKE"key\\0123456789';
  await mocked(async () => {
    const r = await cli(['swarm', 'q', '--json'], { ...options(), env: { QUOTUM_API_KEY: key } });
    assert.equal(r.code, 0);
    assert.ok(JSON.parse(r.stdout).every((a) => a.answer === '<key>'));
  }, () => Response.json({ choices: [{ message: { content: key } }] }));
});
