import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cli, KEY, tmpHome, listFiles } from './helpers.mjs';

async function mocked(fn, handler) {
  const previous = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    const request = { url, ...JSON.parse(options.body), auth: options.headers.authorization };
    seen.push(request);
    return handler ? handler(request, options, seen) : Response.json({ choices: [{ message: { content: `answer ${KEY}` } }], usage: { prompt_tokens: 7, completion_tokens: 3 } });
  };
  try { await fn(seen); } finally { globalThis.fetch = previous; }
}

const options = () => ({ home: tmpHome(), base: 'http://127.0.0.1:9/v1' });

for (const [name, headers, expected] of [
  ['modern', { 'x-quotum-quota': 'model=a; limit=100; left=90; reset=2026-12-19T20:00:00Z' }, /model=a · limit=100 · left=90 · reset=2026-12-19T20:00:00Z/],
  ['legacy', { 'x-quota-limit-usd': '0.10', 'x-quota-remaining-usd': '0.09', 'x-quota-reset': '2026-12-19T20:00:00Z' }, /limit-usd=0.10 · remaining-usd=0.09 · reset=2026-12-19T20:00:00Z/],
  ['gateway', { 'x-ratelimit-limit-tokens': '20000000', 'x-ratelimit-remaining-tokens': '19916000', 'x-ratelimit-reset-tokens': '5400s' }, /^quota · model=officina-deepseek-v4-1-flash-1214-uncensored · limit=20000000 · left=19916000 · reset=\d{4}-\d\d-\d\dT[\d:.]+Z\n$/],
  ['account key', { 'x-ratelimit-limit-tokens': '0', 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '0s' }, /^quota · not reported by the gateway\n$/],
  ['none', {}, /^quota · not reported by the gateway\n$/],
  ['malformed', { 'x-quotum-quota': 'model=a; limit=oops; left=1; reset=no' }, /^quota · not reported by the gateway\n$/],
]) test(`spend parses ${name} quota with one minimal call`, async () => {
  await mocked(async (seen) => {
    const opts = options();
    const r = await cli(['spend'], opts);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, expected);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].max_tokens, 1);
    assert.equal(seen[0].auth, `Bearer ${KEY}`);
    assert.deepEqual(listFiles(opts.home), []);
  }, () => new Response('{}', { headers }));
});

test('spend reports unsuccessful request', async () => {
  await mocked(async () => assert.equal((await cli(['spend'], options())).code, 1), () => new Response(KEY, { status: 401 }));
});

for (const kind of ['connection', 'timeout']) test(`spend ${kind} failure is stable and private`, async () => {
  await mocked(async () => {
    const r = await cli(['spend'], { ...options(), timeoutMs: 10 });
    assert.equal(r.code, 1);
    assert.equal(r.stdout, `fail · ${kind === 'timeout' ? 'timeout' : 'connection-error'}\n`);
  }, (_request, options) => {
    if (kind === 'connection') throw new Error(KEY);
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error(KEY))));
  });
});

test('spend falls back from invalid modern quota to partial legacy headers', async () => {
  await mocked(async () => {
    const r = await cli(['spend'], options());
    assert.equal(r.code, 0);
    assert.equal(r.stdout, 'quota · limit-usd=? · remaining-usd=0.5 · reset=?\n');
  }, () => new Response('{}', { headers: { 'x-quotum-quota': 'no', 'x-quota-remaining-usd': '0.5' } }));
});
