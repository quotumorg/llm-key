import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../lib/main.mjs';
import { MODELS } from '../lib/models.mjs';
import { capTracker } from '../lib/cap.mjs';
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

for (const command of ['test', 'swarm']) {
  const args = command === 'test' ? ['test', '--model', 'paid-a', '--model', 'paid-b', '--model', 'paid-c'] : ['swarm', 'q', '--models', 'paid-a,paid-b,paid-c'];
  test(`${command} cap switches only later requests below the threshold`, async () => {
    const r = await invoke([...args, '--cap', '1.20'], { handler: (seen) => Response.json({ choices: [{ message: { content: 'ok' } }] }, { headers: { 'x-quota-remaining-usd': seen.length === 1 ? '1.20' : '1.199999999' } }) });
    assert.equal(r.code, 0);
    assert.deepEqual(r.seen.slice(0, 2).map((r) => r.model), ['paid-a', 'paid-b']);
    assert.ok(MODELS.find((m) => m.id === r.seen[2].model)?.officina);
    assert.equal((r.stdout.match(/cap reached · switched to /g) || []).length, 1);
  });
  test(`${command} missing money headers skips cap with one warning`, async () => {
    const r = await invoke([...args, '--cap', '1']);
    assert.equal(r.code, 0);
    assert.deepEqual(r.seen.map((r) => r.model), ['paid-a', 'paid-b', 'paid-c']);
    assert.equal((r.stderr.match(/cap skipped/g) || []).length, 1);
  });
  for (const value of ['-1', 'NaN', '1e3', '0.0000000001', '']) {
    test(`${command} refuses invalid cap ${value}`, async () => {
      const r = await invoke([...args, '--cap', value]);
      assert.equal(r.code, 2);
      assert.equal(r.seen.length, 0);
    });
  }
}

test('capped swarm json stays parseable and stays on officina after balance increases', async () => {
  const r = await invoke(['swarm', 'q', '--models', 'a,b,c', '--cap', '1', '--json'], { handler: (seen) => Response.json({ choices: [{ message: { content: 'ok' } }] }, { headers: { 'x-quota-remaining-usd': seen.length === 1 ? '0.99' : '10' } }) });
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).length, 3);
  assert.ok(r.seen.slice(1).every((call) => MODELS.find((m) => m.id === call.model)?.officina));
  assert.equal((r.stderr.match(/cap reached/g) || []).length, 1);
});
for (const value of ['bad', undefined]) {
  test(`cap warns once when money quota disappears ${value}`, async () => {
    const r = await invoke(['test', '--model', 'a', '--model', 'b', '--model', 'c', '--cap', '1'], { handler: (seen) => Response.json({}, { headers: seen.length === 1 ? { 'x-quota-remaining-usd': '2' } : value ? { 'x-quota-remaining-usd': value } : {} }) });
    assert.equal(r.code, 0);
    assert.equal((r.stderr.match(/cap skipped/g) || []).length, 1);
    assert.deepEqual(r.seen.map((call) => call.model), ['a', 'b', 'c']);
  });
}
test('zero cap and large balances use exact integer money', async () => {
  const r = await invoke(['test', '--model', 'a', '--model', 'b', '--cap', '9007199254740993.000000001'], { headers: { 'x-quota-remaining-usd': '9007199254740993.000000000' } });
  assert.equal(r.code, 0);
  assert.ok(MODELS.find((m) => m.id === r.seen[1].model)?.officina);
  const zero = await invoke(['test', '--model', 'a', '--model', 'b', '--cap', '0'], { headers: { 'x-quota-remaining-usd': '0' } });
  assert.deepEqual(zero.seen.map((call) => call.model), ['a', 'b']);
});

test('cap fallback uses catalog metadata rather than id prefixes', () => {
  const lines = [];
  const tracker = capTracker({ cap: 1n, models: [{ id: 'officina-fake', officina: false }, { id: 'hosted', name: 'hosted', officina: true }], out: (s) => lines.push(s), err: assert.fail });
  tracker.observe(new Headers({ 'x-quota-remaining-usd': '0' }));
  assert.equal(tracker.select('officina-fake'), 'hosted');
  assert.deepEqual(lines, ['cap reached · switched to hosted']);
});
test('cap without an eligible catalog model warns once and skips', () => {
  const lines = [];
  const tracker = capTracker({ cap: 1n, models: [], out: assert.fail, err: (s) => lines.push(s) });
  tracker.observe(new Headers({ 'x-quota-remaining-usd': '0' }));
  assert.equal(tracker.select('a'), 'a');
  assert.equal(tracker.select('b'), 'b');
  assert.deepEqual(lines, ['cap skipped · no-officina-model']);
});
