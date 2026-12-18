import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../lib/main.mjs';
import { look, liveRows, receipt, receiptCard } from '../lib/look.mjs';
import { KEY, tmpHome } from './helpers.mjs';

const tty = () => { const s = { isTTY: true, text: '', write: (x) => (s.text += x) }; return s; };
const timers = { setInterval: () => 1, clearInterval: () => {}, setTimeout: (f) => f() };

test('look picks a palette set and is off without a tty or with TERM=dumb', () => {
  assert.equal(look({ write() {} }, {}).on, false);
  assert.equal(look(tty(), { TERM: 'dumb' }).on, false);
  assert.equal(look({ write() {} }, { TERM: 'xterm-256color' }).acid('x'), 'x');
  assert.equal(look(tty(), { TERM: 'xterm-256color' }).set, 'dark');
  assert.equal(look(tty(), { TERM: 'xterm-256color', COLORFGBG: '0;15' }).set, 'light');
  assert.equal(look(tty(), { TERM: 'xterm' }).set, 'basic');
  const mono = look(tty(), { TERM: 'xterm-256color', NO_COLOR: '1' });
  assert.equal(mono.set, 'mono');
  assert.equal(mono.acid('x'), '\x1b[1mx\x1b[0m');
  assert.equal(mono.dim('x'), 'x');
  assert.doesNotMatch(mono.acid('x') + mono.red('x'), /38;5|\x1b\[9\d/);
});

test('receipt finds overlap, consensus, dissent and fastest', () => {
  const a = (name, ms, answer) => ({ name, ms, answer, usage: { completion_tokens: 5 } });
  const r = receipt([a('one', 300, 'paris is the capital of france'), a('two', 100, 'the capital of france is paris'), a('three', 200, 'bananas grow on tall plants'), { name: 'four', error: 'timeout' }]);
  assert.equal(r.answered, 3);
  assert.equal(r.total, 4);
  assert.equal(r.fastest.name, 'two');
  assert.equal(r.consensus.name, 'two');
  assert.equal(r.dissent.name, 'three');
  assert.equal(r.tokens, 15);
  const card = receiptCard(look({ write() {} }, {}), r).split('\n');
  assert.match(card[0], /^╭─ swarm receipt ─+╮$/);
  assert.ok(card.every((line) => line.length === card[0].length));
  assert.match(card.join('\n'), /dissent +three/);
  assert.equal(receipt([a('solo', 9, 'x')]).overlap, undefined);
});

test('liveRows draws one row per model and redraws in place', () => {
  const s = tty();
  const rows = liveRows(s, look(s, {}), ['a', 'bb'], timers);
  rows.done(1, true, '12 ms · 3 tokens');
  rows.stop();
  assert.match(s.text, /\x1b\[2A/);
  assert.match(s.text, /bb  .*12 ms · 3 tokens/);
  assert.equal(liveRows({ write() {} }, look({ write() {} }, {}), ['a'], timers), null);
});

test('swarm on a tty shows banner, live rows and a receipt on stderr; stdout keeps answers', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 1, completion_tokens: 2 } });
  try {
    const stderr = tty();
    let stdout = '';
    const code = await run(['swarm', 'q'], { env: { HOME: tmpHome(), PATH: '', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1' }, stdout: { write: (x) => (stdout += x) }, stderr, timers });
    assert.equal(code, 0);
    assert.match(stderr.text, /llm-key/);
    assert.match(stderr.text, /swarm receipt/);
    assert.match(stderr.text, /100% overlap/);
    assert.match(stderr.text.replace(/\x1b\[[0-9;]*m/g, ''), /swarmed +3\/3 answered · 6 tokens out/);
    assert.doesNotMatch(stdout, /\x1b/);
    assert.equal((stdout.match(/\nhi/g) || []).length, 3);
    assert.doesNotMatch(stderr.text + stdout, new RegExp(KEY));
  } finally { globalThis.fetch = previous; }
});

test('swarm --json on a tty prints no live rows', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: 'hi' } }], usage: {} });
  try {
    const stderr = tty();
    let stdout = '';
    await run(['swarm', 'q', '--json'], { env: { HOME: tmpHome(), PATH: '', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1' }, stdout: { write: (x) => (stdout += x) }, stderr, timers });
    assert.doesNotMatch(stderr.text, /swarming|swarmed|receipt/);
    assert.equal(JSON.parse(stdout).length, 3);
  } finally { globalThis.fetch = previous; }
});

test('pending rows shimmer through the ramp and the receipt overlap flourishes, then settles', async () => {
  const s = { isTTY: true, text: '', write(x) { this.text += x; } };
  const l = look(s, { TERM: 'xterm-256color' });
  const rows = liveRows(s, l, ['alpha model'], timers);
  assert.match(s.text, /\x1b\[1;38;5;\d+m/);
  rows.done(0, true, '10 ms · 1 tokens');
  s.text = '';
  rows.stop();
  assert.doesNotMatch(s.text, /\x1b\[1;38;5;/);
  const r = { answered: 2, total: 2, overlap: 40, tokens: 2, fastest: { name: 'a', ms: 1 }, consensus: { name: 'a' } };
  const card = receiptCard(l, r);
  s.text = '';
  await rows.flourish(card, r);
  assert.match(s.text, /\x1b\[6A/);
  assert.ok(s.text.endsWith(`${card.split('\n')[1]}\x1b[6B\r`));
  assert.equal(look({ write() {} }, {}).shine('plain'), 'plain');
});

test('the star line prints once per machine after a tty swarm, never with NO_COLOR or CI', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 1, completion_tokens: 2 } });
  try {
    const go = async (env) => {
      const stderr = tty();
      await run(['swarm', 'q'], { env: { PATH: '', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1', ...env }, stdout: { write() {} }, stderr, timers });
      return stderr.text;
    };
    const home = tmpHome();
    assert.match(await go({ HOME: home }), /star github\.com\/quotumorg\/llm-key/);
    assert.doesNotMatch(await go({ HOME: home }), /star github/);
    assert.doesNotMatch(await go({ HOME: tmpHome(), NO_COLOR: '1' }), /star github/);
    assert.doesNotMatch(await go({ HOME: tmpHome(), CI: 'true' }), /star github/);
  } finally { globalThis.fetch = previous; }
});
