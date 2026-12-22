import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cli, KEY, tmpHome } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';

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

test('help documents client commands and flags, rejects obsolete flags and malformed arguments', async () => {
  const home = tmpHome();
  const h = await cli(['--help'], { home });
  for (const text of ['test', '--model', '--aider', '--continue', '--cline', 'telegram', '--write']) assert.ok(h.stdout.includes(text));
  for (const command of ['claude', 'codex', 'cursor', 'doctor', 'serve']) {
    assert.ok(h.stdout.includes(`llm-key ${command}`));
    const help = await cli([command, '--help'], { home });
    assert.equal(help.code, 0);
    assert.ok(help.stdout.includes(`llm-key ${command}`));
  }
  for (const args of [['--codex'], ['--claude-code'], ['test', '--model'], ['telegram', '--write'], ['--write', 'bot'], ['--model', MODEL]]) {
    assert.equal((await cli(args, { home })).code, 2);
  }
});

for (const command of ['swarm', 'spend']) test(`${command} missing key exits 2`, async () => {
  await mocked(async (seen) => {
    assert.equal((await cli(command === 'swarm' ? ['swarm', 'q'] : ['spend'], { ...options(), env: { QUOTUM_API_KEY: undefined } })).code, 2);
    assert.equal(seen.length, 0);
  });
});

test('help describes all second additions', async () => {
  const r = await cli(['--help'], options());
  for (const word of ['swarm', 'preflight', 'spend', '--uncensored', '--models', '--max-tokens', '--json']) assert.ok(r.stdout.includes(word));
});

