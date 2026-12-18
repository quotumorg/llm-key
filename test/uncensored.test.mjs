import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cli, KEY, tmpHome, listFiles } from './helpers.mjs';
import { MODELS } from '../lib/models.mjs';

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

for (const command of ['test', 'swarm', 'configure', 'telegram']) test(`uncensored preset for ${command} selects suffix ids`, async () => {
  await mocked(async (seen) => {
    const opts = options();
    const args = command === 'swarm' ? ['swarm', 'q', '--uncensored'] : command === 'configure' ? ['--uncensored', '--dry-run'] : command === 'telegram' ? ['telegram', '--write', 'fake', '--uncensored', '--dry-run'] : ['test', '--uncensored'];
    if (command === 'telegram') opts.env = { TELEGRAM_BOT_TOKEN: 'fake', TELEGRAM_ALLOWED_USERS: '123' };
    const r = await cli(args, opts);
    assert.equal(r.code, 0, r.stderr);
    const selected = MODELS.filter((m) => m.id.endsWith('-uncensored'));
    if (command === 'test') assert.deepEqual(seen.map((r) => r.model), selected.map((m) => m.id));
    if (command === 'swarm') assert.deepEqual(seen.map((r) => r.model), selected.slice(0, 3).map((m) => m.id));
    if (command === 'configure' || command === 'telegram') {
      assert.ok(!r.stdout.includes('"officina-qwen4-35b-a3b"'));
      for (const m of selected) assert.ok(r.stdout.includes(m.id));
    }
    assert.deepEqual(listFiles(opts.home), []);
  });
});

test('uncensored rejects explicit models outside preset', async () => {
  await mocked(async (seen) => {
    for (const args of [['test', '--uncensored', '--model', 'custom'], ['swarm', 'q', '--uncensored', '--models', 'custom']]) assert.equal((await cli(args, options())).code, 2);
    assert.equal(seen.length, 0);
  });
});

test('uncensored selected catalog model works with test and swarm', async () => {
  await mocked(async (seen) => {
    const id = MODELS.findLast((m) => m.id.endsWith('-uncensored')).id;
    assert.equal((await cli(['test', '--uncensored', '--model', id], options())).code, 0);
    assert.equal((await cli(['swarm', 'q', '--uncensored', '--models', id], options())).code, 0);
    assert.deepEqual(seen.map((r) => r.model), [id, id]);
  });
});
