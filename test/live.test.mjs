import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpHome } from './helpers.mjs';
import { MODELS } from '../lib/models.mjs';
import { live, GATEWAY } from '../lib/live.mjs';

const built = [...MODELS], [main, qwen, glimmer] = built;
afterEach(() => MODELS.splice(0, MODELS.length, ...built));
const served = (m, more) => ({ id: m.id, name: m.name, upstream: 'officina', context_length: m.window, max_output: m.out, reasoning_effort_cap: m.efforts?.at(-1) || 'none', ...(m.vision && { capabilities: { vision: true } }), ...more });
const fresh = { id: 'officina-next-2-uncensored', name: 'Next 2 Uncensored', window: 200000, out: 16384, vision: true, efforts: ['low', 'medium'] };
const venice = { id: 'deepseek-v4-1-flash-1214', name: 'DeepSeek V4.1 Flash', upstream: 'venice', context_length: 1000000, max_output: 32768 };
function gateway(data, { now = 1e12 } = {}) {
  const seen = [], home = tmpHome(), g = { seen, home, now, data, file: path.join(home, '.llm-key', 'models.json') };
  g.go = (more) => live({ env: { HOME: home }, base: GATEWAY, version: '1.0.0', now: () => g.now, fetch: async (url, options) => { seen.push({ url: String(url), options }); if (g.data instanceof Error) throw g.data; return typeof g.data === 'string' ? new Response(g.data) : Response.json({ data: g.data }); }, ...more });
  return g;
}
const ids = () => MODELS.map((m) => m.id);

test('the models served now replace the built-in ones, asked once a day and without a key', async () => {
  const g = gateway([venice, served(glimmer, { context_length: 98304 }), served(fresh), served(main)]);
  await g.go();
  assert.deepEqual(MODELS, [main, { ...glimmer, window: 98304 }, { ...fresh, uncensored: true, officina: true }]);
  assert.equal(g.seen[0].url, `${GATEWAY}/models`);
  assert.deepEqual(Object.keys(g.seen[0].options.headers), ['user-agent']);
  g.data = [served(main), served(qwen)];
  g.now += 86399000; await g.go();
  assert.deepEqual([g.seen.length, ids()], [1, [main.id, glimmer.id, fresh.id]]);
  g.now += 2000; await g.go();
  assert.deepEqual([g.seen.length, ids()], [2, [main.id, qwen.id]]);
});

test('the built-in list stays when the gateway says nothing useful, a list from before is better', async () => {
  for (const data of [new Error('no net'), '<html>', '{}', '{"data":[]}', [venice]]) {
    const g = gateway(data);
    await g.go();
    assert.deepEqual(MODELS, built);
    assert.ok(!fs.existsSync(g.file));
  }
  const g = gateway([served(main), served(fresh)]);
  await g.go(); MODELS.splice(0, MODELS.length, ...built);
  g.data = new Error('no net'); g.now += 9 * 86400000; await g.go();
  assert.deepEqual(ids(), [main.id, fresh.id]);
  fs.writeFileSync(g.file, '{"at":'); MODELS.splice(0, MODELS.length, ...built); await g.go();
  assert.deepEqual(MODELS, built);
});

test('a slow gateway costs the start at most the time given', async () => {
  const g = gateway([]), t = Date.now();
  await g.go({ timeoutMs: 40, fetch: (url, { signal }) => new Promise((resolve, reject) => { const hold = setTimeout(resolve, 5000); signal.addEventListener('abort', () => { clearTimeout(hold); reject(signal.reason); }); }) });
  assert.ok(Date.now() - t < 1000);
  assert.deepEqual(MODELS, built);
});

test('the default model stays, and an odd or censored row is left out', async () => {
  const g = gateway([served(qwen), served(fresh, { id: 'officina-next-2' }), served(fresh, { name: 'x\u001b[31m' }), served(fresh, { id: 'officina-a: b-uncensored' }), served(fresh, { context_length: '9' }), null]);
  await g.go();
  assert.deepEqual(ids(), [main.id, qwen.id]);
});

test('a dry run keeps no file, and no home is fine', async () => {
  const g = gateway([served(main), served(fresh)]);
  await g.go({ keep: false });
  assert.ok(ids().includes(fresh.id) && !fs.existsSync(path.dirname(g.file)));
  await g.go({ env: {} });
  assert.ok(ids().includes(fresh.id));
});

test('another gateway is not asked', async () => {
  const g = gateway([served(fresh)]);
  await g.go({ base: 'http://127.0.0.1:9/v1' });
  assert.deepEqual([g.seen.length, MODELS], [0, built]);
});
