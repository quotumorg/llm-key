import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, MODEL } from '../lib/main.mjs';
import { MODELS } from '../lib/models.mjs';
import { look, liveRows, plainAnswer, receipt, receiptCard } from '../lib/look.mjs';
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

const say = (name, answer) => ({ name, ms: 1, answer, usage: {} });
const dissent = (question, ...answers) => receipt(answers.map((text, i) => say(String(i), text)), question).dissent?.name;

test('short answers that say the same thing have no dissent', () => {
  const question = 'which goddess has three faces and holds a key? one line';
  const answers = [
    'Hecate — the three-faced/triform goddess often depicted holding keys.',
    "Most likely **Hecate** — she's shown as three-faced (*Hecate Triformis*) and is often depicted holding keys as guardian of gates and doorways.",
    '**Hecate** is the goddess with three faces who holds a key.',
  ];
  assert.equal(dissent(question, ...answers), undefined);
  const card = receiptCard(look({ write() {} }, {}), receipt(answers.map((text, i) => say(String(i), text)), question));
  assert.match(card, /dissent +none found/);
  assert.match(card, /\d+% word overlap/);
});

test('a different answer is the dissent even when it repeats the question', () => {
  const question = 'what is the capital of france?';
  assert.equal(dissent(question, 'The capital of France is Paris.', 'Paris', 'The capital of France is Lyon.'), '2');
  assert.equal(dissent('tea or coffee? one word', 'tea', 'coffee', 'Tea.'), '1');
  assert.equal(dissent('what is 2+2?', '4', '2+2 is 4', '5'), '2');
});

test('yes and no split the answers, three different answers name no single dissent', () => {
  const question = 'is a hot dog a sandwich?';
  assert.equal(dissent(question, '**No.** it is its own food', 'Yes, bread around a filling', 'No, the bun is one piece'), '1');
  assert.equal(dissent(question, 'Yes, bread around a filling', 'Yes.', 'yes: the law says so'), undefined);
  assert.equal(dissent('best fruit?', 'apple', 'mango', 'plum'), undefined);
  const r = receipt([say('a', 'No, bread around a filling'), say('b', 'Yes, bread around a filling'), say('c', 'Yes')], question);
  assert.notEqual(r.consensus.name, r.dissent.name);
});

test('plainAnswer drops markdown marks outside code and paints bold', () => {
  const bold = (s) => `<${s}>`;
  assert.equal(plainAnswer('**Hecate** and *Hecate Triformis*', bold), '<Hecate> and Hecate Triformis');
  assert.equal(plainAnswer('## title\ntext', bold), '<title>\ntext');
  assert.equal(plainAnswer('2 * 3 * 4 and a**b and snake_case_name', bold), '2 * 3 * 4 and a**b and snake_case_name');
  assert.equal(plainAnswer('use `**kwargs**` here', bold), 'use `**kwargs**` here');
  assert.equal(plainAnswer('```py\n# note\nf(**a, **b)\n```\n**done**', bold), '```py\n# note\nf(**a, **b)\n```\n<done>');
});

test('markdown is cleaned on a terminal only, a pipe and --json keep the answer as sent', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '**Hecate** holds it' } }], usage: {} });
  try {
    const go = async (stdout, ...flags) => {
      await run(['swarm', 'q', ...flags], { env: { HOME: tmpHome(), PATH: '', TERM: 'xterm-256color', QUOTUM_API_KEY: KEY, LLM_KEY_BASE: 'http://127.0.0.1:9/v1' }, stdout, stderr: tty(), timers });
      return stdout.text;
    };
    const pipe = () => ({ text: '', write(x) { this.text += x; } });
    assert.match(await go(tty()), /\x1b\[1mHecate\x1b\[0m holds it/);
    assert.match(await go(pipe()), /\*\*Hecate\*\* holds it/);
    assert.match(await go(tty(), '--json'), /\*\*Hecate\*\* holds it/);
  } finally { globalThis.fetch = previous; }
});

test('liveRows draws one row per model and redraws in place', () => {
  const s = tty();
  const rows = liveRows(s, look(s, {}), ['a', 'bb'], timers);
  rows.done(1, true, '12 ms · 3 tokens');
  rows.stop();
  assert.match(s.text, /\x1b\[2A/);
  assert.match(s.text, /bb  .*12 ms · 3 tokens/);
  assert.equal(liveRows({ write() {} }, look({ write() {} }, {}), ['a'], timers), null);
  const narrow = { ...tty(), columns: 29 };
  assert.equal(liveRows(narrow, look(narrow, {}), ['a', 'bb'], timers), null, 'a row that wraps would be drawn again on every tick');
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
    assert.ok(stderr.text.includes(MODELS.find((m) => m.id === MODEL).name.toLowerCase()));
    assert.match(stderr.text, /swarm receipt/);
    assert.match(stderr.text, /100% word overlap/);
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
