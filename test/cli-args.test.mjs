import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cli, KEY, tmpHome, server } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';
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


test('a failure says what to do next, not only a code', async (t) => {
  const s = await server((req, res) => { res.writeHead(429, { 'content-type': 'application/json' }); res.end('{"error":{"code":"project-rate-limit","message":"slow down"}}'); });
  t.after(s.close);
  const { port } = new URL(s.base);
  for (const [args, code, line] of [
    [['claude', '--resume'], 2, 'invalid-client-option · options for claude itself go after --, for example: npx llm-key claude -- --help'],
    [['mcp', 'x'], 2, 'invalid-client-option · run: npx llm-key --help'],
    [['codex', '--model', 'gpt'], 2, `invalid-client-option · --model takes one of: ${MODELS.map((m) => m.id).join(', ')}`],
    [['serve', '--port', '99999'], 2, 'invalid-client-option · --port takes a number from 0 to 65535'],
    [['serve', '--port', port], 1, `connection-error · port ${port} is in use on 127.0.0.1 · choose another with --port`],
    [['key'], 2, 'invalid-key-command · run: npx llm-key key set'],
    [['swarm', 'q', '--cap', 'x'], 2, 'invalid-cap · give an amount in usd, for example: --cap 1.20'],
    [['routine', 'daily'], 2, 'invalid-routine · give a time and a prompt, for example: npx llm-key routine "every day at 09:00" "summarize my inbox"'],
    [['routine', 'daily', 'hi'], 2, 'hermes not found · install: https://hermes-agent.nousresearch.com · then run:'],
    [['preflight'], 2, 'hermes not found · install: https://hermes-agent.nousresearch.com · then run:'],
    [['telegram', '--write', '../x'], 2, 'invalid-profile · use letters, digits, dots, dashes and underscores in the profile name'],
    [['telegram', '--write', 'bot'], 2, 'missing-input · set QUOTUM_API_KEY, TELEGRAM_BOT_TOKEN and TELEGRAM_ALLOWED_USERS first'],
    [['login'], 1, 'login-failed · run npx llm-key login again in a few minutes, or copy a key by hand: npx llm-key free'],
    [['spend'], 1, 'to see why and what to do, run: npx llm-key doctor'],
    [['test'], 1, 'to see why and what to do, run: npx llm-key doctor'],
    [['swarm', 'q', '--json'], 1, 'to see why and what to do, run: npx llm-key doctor'],
    [[], 1, 'too many requests right now, wait a minute and try again · slow down'],
  ]) {
    const r = await cli(args, { home: tmpHome(), base: s.base });
    assert.deepEqual([r.code, r.stderr], [code, line + '\n'], args.join(' '));
    if (args.includes('--json')) assert.equal(JSON.parse(r.stdout).length, 3);
  }
});

test('a node without fetch gets told which version is needed', () => {
  const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,delete globalThis.fetch', fileURLToPath(new URL('../bin/llm-key.mjs', import.meta.url)), 'spend'], { encoding: 'utf8', env: { HOME: tmpHome(), QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1' } });
  assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', `llm-key needs node 18 or later, this is ${process.version}\n`]);
});
