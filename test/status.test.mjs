import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../lib/main.mjs';
import { KEY, tmpHome, listFiles } from './helpers.mjs';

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

for (const [clock, expected] of [['17:00:00', '3h'], ['19:30:00', '30m'], ['19:59:59', '1m'], ['20:00:00', '24h'], ['21:00:00', '23h']]) {
  test(`status no-call bell at ${clock} needs no key or request`, async () => {
    const r = await invoke(['status', '--no-call'], { clock: `2026-12-18T${clock}Z`, env: { QUOTUM_API_KEY: '' } });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, `bell in ${expected}\n`);
    assert.equal(r.seen.length, 0);
  });
}

test('status reads money and tokens from one minimal request', async () => {
  const r = await invoke(['status'], { headers: { 'x-quota-remaining-usd': '1.20', 'x-quotum-quota': 'model=free;limit=100000;left=84000;reset=2026-12-18T20:00:00Z' } });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'quotum · $1.20 left · 84k free tokens · bell in 3h\n');
  assert.equal(r.seen.length, 1);
  assert.equal(r.seen[0].max_tokens, 1);
});
for (const opts of [{}, { fail: true }, { headers: { 'x-quota-remaining-usd': 'bad', 'x-quotum-quota': 'bad' } }]) {
  test(`status missing or failed quota stays successful ${JSON.stringify(opts)}`, async () => {
    const r = await invoke(['status'], opts);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, 'quotum · quota n/a · quota n/a · bell in 3h\n');
  });
}
test('status missing key exits 2', async () => {
  const r = await invoke(['status'], { env: { QUOTUM_API_KEY: '' } });
  assert.equal(r.code, 2);
  assert.equal(r.seen.length, 0);
});

test('status uses actual duration for hour boundary', async () => {
  const r = await invoke(['status', '--no-call'], { clock: '2026-12-18T18:00:01Z' });
  assert.equal(r.stdout, 'bell in 1h\n');
});
for (const [headers, slots] of [
  [{ 'x-quota-remaining-usd': '0.009999999' }, '$0.00 left · quota n/a'],
  [{ 'x-quotum-quota': 'model=free;limit=100000;left=84001;reset=2026-12-18T20:00:00Z' }, 'quota n/a · 84001 free tokens'],
]) {
  test(`status handles partial quota ${slots}`, async () => {
    const r = await invoke(['status'], { headers });
    assert.equal(r.stdout, `quotum · ${slots} · bell in 3h\n`);
  });
}
test('status http error still exits 0 with available headers', async () => {
  const r = await invoke(['status'], { handler: () => new Response('', { status: 429, headers: { 'x-quota-remaining-usd': '0' } }) });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'quotum · $0.00 left · quota n/a · bell in 3h\n');
});
