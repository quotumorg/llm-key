import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { run } from '../lib/main.mjs';
import { codeArgs } from '../lib/code.mjs';
import { MODELS } from '../lib/models.mjs';

const CLI = 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js';
const KEY = 'qf_test0000000000000000';
// stands in for npm and for pi: npm leaves the file pi starts from, pi leaves the facts of a session
function stage({ npm = 0, stderr = '', facts, exit = 0 } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-code-test-')), calls = [];
  const spawn = (bin, args, options) => {
    const child = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    calls.push({ bin, args, options });
    setImmediate(() => {
      if (args.includes('ci')) {
        if (stderr) child.stderr.emit('data', stderr);
        if (npm === 0) { fs.mkdirSync(path.dirname(path.join(options.cwd, CLI)), { recursive: true }); fs.writeFileSync(path.join(options.cwd, CLI), ''); }
        child.emit('close', npm);
      } else { if (facts) fs.writeFileSync(JSON.parse(options.env.LLM_KEY_TERM).receipt, JSON.stringify(facts)); child.emit('close', exit); }
    });
    return child;
  };
  let text = '';
  const sink = { write: (s) => { text += s; } };
  const go = (args, env = {}, extra = {}) => run(['code', ...args], { env: { HOME: home, LLM_KEY_BASE: 'http://127.0.0.1:9/v1', PATH: '/usr/bin', QUOTUM_API_KEY: KEY, OTHER: `x ${KEY}`, KEEP: 'yes', ...env }, stdout: sink, stderr: sink, stdin: {}, spawn, cwd: '/work/shop', nodeVersion: '22.22.0', signals: new EventEmitter(), ...extra });
  return { home, calls, go, text: () => text };
}

test('the first start sets pi up once, from the list with hashes and without install scripts', async () => {
  const s = stage();
  assert.equal(await s.go([]), 0);
  assert.equal(await s.go(['fix', 'the parser']), 0);
  const [npm, first, second] = s.calls;
  assert.equal(s.calls.length, 3);
  assert.ok(npm.args.includes('ci') && npm.args.includes('--ignore-scripts'));
  assert.ok(!JSON.stringify(npm.options.env.LLM_KEY_TERM_KEY || '').includes('qf_'));
  assert.equal(first.args[0], path.join(s.home, '.llm-key', 'pi-1.12.0', CLI));
  assert.equal(second.args.at(-1), 'fix the parser');
  assert.deepEqual(fs.readdirSync(path.join(s.home, '.llm-key')).sort(), ['code', 'pi-1.12.0', 'salt']);
  const lock = JSON.parse(fs.readFileSync(new URL('../term/pi-lock.json', import.meta.url), 'utf8'));
  for (const [name, p] of Object.entries(lock.packages)) if (name) assert.ok(/^sha512-/.test(p.integrity) && p.resolved.startsWith('https://registry.npmjs.org/'), name);
});

test('the key goes to one process only and never into its arguments', async () => {
  const s = stage();
  await s.go([]);
  const { args, options } = s.calls[1], config = JSON.parse(options.env.LLM_KEY_TERM);
  assert.ok(!args.join(' ').includes(KEY));
  assert.deepEqual(Object.entries(options.env).filter(([, v]) => String(v).includes(KEY)).map(([k]) => k), ['LLM_KEY_TERM_KEY']);
  assert.equal(options.env.KEEP, 'yes');
  assert.equal(options.env.PI_CODING_AGENT_DIR, path.join(s.home, '.llm-key', 'code'));
  assert.equal(config.single, true);
  assert.deepEqual(config.models.map((m) => [m.label, m.window, m.vision]), [['deepseek v4.1 flash', 262144, true], ['qwen 4', 131072, false], ['muse glimmer 1.5', 131072, true]]);
  assert.ok(!s.text().includes(KEY));
});

test('hidden keys have the same names in every session: the salt is made once, for this person only', async () => {
  const s = stage(), file = path.join(s.home, '.llm-key', 'salt'), salt = (i) => JSON.parse(s.calls[i].options.env.LLM_KEY_TERM).salt;
  await s.go([]); await s.go([]);
  assert.match(salt(1), /^[0-9a-f]{64}$/);
  assert.equal(salt(1), salt(2));
  assert.equal(fs.readFileSync(file, 'utf8').trim(), salt(1));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.writeFileSync(file, '');
  await s.go([]);
  assert.match(salt(3), /^[0-9a-f]{64}$/);
});

test('the terminal learns which models have levels and the one asked for', async () => {
  const s = stage();
  await s.go(['--effort', 'max']);
  const config = JSON.parse(s.calls[1].options.env.LLM_KEY_TERM);
  assert.equal(config.effort, 'max');
  assert.deepEqual(config.models.map((m) => m.efforts), [['low', 'medium', 'high', 'max'], undefined, ['low', 'medium', 'high']]);
});

test('a level the model does not have is said before anything starts', async () => {
  for (const [args, like] of [[['--model', 'glimmer', '--effort', 'max'], /--effort takes one of: low, medium, high$/m], [['--effort', 'low', '--model', 'qwen'], /qwen has one level, leave --effort out/]]) {
    const s = stage();
    assert.equal(await s.go(args), 2);
    assert.match(s.text(), like);
    assert.equal(s.calls.length, 0);
  }
  const s = stage();
  await s.go(['--model', 'glimmer', '--effort', 'high']);
  const config = JSON.parse(s.calls[1].options.env.LLM_KEY_TERM);
  assert.deepEqual([config.models[0].id, config.effort], ['officina-muse-glimmer-1-5-30b-uncensored', 'high']);
});

test('a model that came after this release is offered by its name', async () => {
  const built = [...MODELS], s = stage(), seen = [];
  const rows = [...built.map((m) => ({ id: m.id, name: m.name, upstream: 'officina', context_length: m.window, max_output: m.out })), { id: 'officina-next-2-uncensored', name: 'Next 2 Uncensored', upstream: 'officina', context_length: 200000, max_output: 16384 }];
  try {
    assert.equal(await s.go(['--model', 'next'], { LLM_KEY_BASE: '' }, { fetch: async (url) => { seen.push(String(url)); return Response.json({ data: rows }); } }), 0);
  } finally { MODELS.splice(0, MODELS.length, ...built); }
  const { base, models } = JSON.parse(s.calls[1].options.env.LLM_KEY_TERM);
  assert.deepEqual([seen, base], [['https://api.quotum.org/v1/models'], 'https://api.quotum.org/v1']);
  assert.deepEqual([models[0].label, models[0].window, models[0].out, models.length], ['next 2', 200000, 16384, 4]);
});

const never = async () => { throw Error('nobody may be asked'); };
const asks = (rows, seen = []) => Object.assign(async (url, options) => { seen.push(`${url}${options?.headers?.authorization ? ` · ${options.headers.authorization}` : ''}`); if (rows instanceof Error) throw rows; return rows[url] ? Response.json({ data: rows[url] }) : new Response('nope', { status: 404 }); }, { seen });
const OWN = { QUOTUM_API_KEY: '', LLM_KEY_BASE: '', OTHER: 'none of it' };

test('code --url: a model whose name has no latin letters still has a name in the header', async () => {
  const { endpoint } = await import('../lib/own.mjs');
  for (const [id, label] of [['модель', 'model'], ['千问/通义', 'model'], ['通义 7b', '7b'], ['a/b.gguf', 'b']])
    assert.equal((await endpoint({ url: 'http://127.0.0.1:8000/v1', model: id, window: '8192' }, { env: {}, version: '1' })).models[0].label, label);
});

test('an own endpoint needs no key of ours and quotum hears nothing of it', async () => {
  const s = stage(), fetch = asks({ 'http://127.0.0.1:8000/v1/models': [{ id: '/models/Qwen3.8-30B-Q4.gguf', max_model_len: 40960 }] });
  assert.equal(await s.go(['--url', 'http://127.0.0.1:8000/v1/', 'fix', 'it'], OWN, { fetch, prompt: never }), 0, s.text());
  const { args, options } = s.calls[1], config = JSON.parse(options.env.LLM_KEY_TERM);
  assert.deepEqual(fetch.seen, ['http://127.0.0.1:8000/v1/models']);
  assert.deepEqual([config.base, config.single, config.own], ['http://127.0.0.1:8000/v1', false, '127.0.0.1:8000']);
  assert.deepEqual(config.models, [{ id: '/models/Qwen3.8-30B-Q4.gguf', label: 'Qwen3.8-30B-Q4', window: 40960, out: 8192, vision: false }]);
  assert.ok(args.includes('llm-key//models/Qwen3.8-30B-Q4.gguf') && args.includes('llm-key/**') && args.at(-1) === 'fix it');
  assert.deepEqual([options.env.KEEP, options.env.OTHER, options.env.LLM_KEY_TERM_KEY], ['yes', 'none of it', 'none']);
});

test('with name and window given nobody is asked, and the key stays with one process', async () => {
  const s = stage(), fetch = asks({});
  assert.equal(await s.go(['--url', 'https://models.example/v1', '--model', 'big/one', '--key-env', 'MY_KEY', '--window', '200000', '--out', '16000', '--pictures', '--effort', 'high', '-p', 'hi'], { ...OWN, MY_KEY: 'sk-own-1', COPY: 'x sk-own-1' }, { fetch, prompt: never }), 0, s.text());
  const { args, options } = s.calls[1], config = JSON.parse(options.env.LLM_KEY_TERM);
  assert.deepEqual([fetch.seen, config.effort, config.own], [[], 'high', 'models.example']);
  assert.deepEqual(config.models, [{ id: 'big/one', label: 'one', window: 200000, out: 16000, vision: true, efforts: ['low', 'medium', 'high', 'max'] }]);
  assert.deepEqual(Object.entries(options.env).filter(([, v]) => String(v).includes('sk-own-1')).map(([k]) => k), ['LLM_KEY_TERM_KEY']);
  assert.ok(args.includes('-p') && !args.join(' ').includes('sk-own-1'));
});

test('the address without /v1 works, and the server is asked with the key', async () => {
  const s = stage(), fetch = asks({ 'http://localhost:11434/v1/models': [{ id: 'qwen3.8:30b' }, { id: 'glm' }] });
  assert.equal(await s.go(['--url', 'http://localhost:11434', '--model', 'qwen3.8:30b', '--key-env', 'MY_KEY'], { ...OWN, MY_KEY: 'sk-own-1' }, { fetch, prompt: never }), 0, s.text());
  assert.deepEqual(fetch.seen, ['http://localhost:11434/models · Bearer sk-own-1', 'http://localhost:11434/v1/models · Bearer sk-own-1']);
  const config = JSON.parse(s.calls[1].options.env.LLM_KEY_TERM);
  assert.deepEqual([config.base, config.models[0].window, config.models[0].label], ['http://localhost:11434/v1', 65536, 'qwen3.8:30b']);
});

test('what an own endpoint lacks is said in one line before anything starts', async () => {
  const two = asks({ 'http://h/v1/models': [{ id: 'a' }, { id: 'b' }] });
  for (const [args, like, fetch = two] of [
    [['--url'], /--url takes an address like http:\/\/localhost:8000\/v1/], [['--url', 'localhost:8000'], /--url takes an address like/], [['--url', 'https://me:pw@h/v1'], /the key goes into a variable, name it with --key-env/],
    [['--url', 'http://h/v1'], /--model takes one of: a, b$/m], [['--url', 'http://h/v1', '--key-env', 'NOT_SET'], /NOT_SET is empty/], [['--url', 'http://h/v1', '--key-env', 'sk-own-1'], /--key-env takes the name of a variable, not the key/],
    [['--url', 'http://h/v1', '--model', 'a', '--window', '12'], /--window takes a number of tokens from 8192/], [['--url', 'http://h/v1', '--model', 'a', '--out', 'x'], /--out takes a number of tokens from 256/],
    [['--url', 'http://h/v1'], /no answer from http:\/\/h\/v1 · start the server, or name --model and --window/, asks(new Error('down'))], [['--window', '9000'], /--window goes with --url/], [['--key-env', 'X'], /--key-env goes with --url/]]) {
    const s = stage();
    assert.equal(await s.go(args, OWN, { fetch, prompt: never }), 2, args.join(' '));
    assert.match(s.text(), like);
    assert.ok(!s.text().includes('sk-own-1') && !s.text().includes('me:pw'));
    assert.equal(s.calls.length, 0);
  }
});

test('--setup only prepares the terminal, for an image that is built once', async () => {
  const s = stage();
  assert.equal(await s.go(['--setup'], OWN, { fetch: asks({}), prompt: never }), 0, s.text());
  assert.deepEqual([s.calls.length, s.calls[0].args.includes('ci')], [1, true]);
  assert.match(s.text(), /the terminal is ready/);
});

test('settings are written once and then belong to the person', async () => {
  const s = stage(), file = path.join(s.home, '.llm-key', 'code', 'settings.json');
  await s.go([]);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).quietStartup, true);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).defaultThinkingLevel, 'low');
  fs.writeFileSync(file, '{"mine":1}');
  await s.go(['-c']);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"mine":1}');
  assert.ok(s.calls.at(-1).args.includes('-c'));
});

test('what goes wrong is said in one line and leaves nothing behind', async () => {
  const old = stage();
  assert.equal(await old.go([], {}, { nodeVersion: '20.11.0' }), 2);
  assert.match(old.text(), /needs node 22\.19 or newer, this is 20\.11\.0/);
  assert.equal(old.calls.length, 0);
  const off = stage({ npm: 1, stderr: 'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org failed\n' });
  assert.equal(await off.go([]), 1);
  assert.match(off.text(), /could not set up the terminal · network request to https:\/\/registry\.npmjs\.org failed · run it again/);
  assert.deepEqual(fs.readdirSync(path.join(off.home, '.llm-key')), []);
  for (const [args, like] of [[['--nope'], /unknown option: --nope/], [['--model', 'gpt'], /takes one of: deepseek, qwen, glimmer/], [['--effort', 'huge'], /--effort takes one of: low, medium, high, max/], [['-p'], /say what to answer/]]) { const s = stage(); assert.equal(await s.go(args), 2); assert.match(s.text(), like); }
});

test('options turn into those of pi, a short model name is enough', () => {
  assert.equal(codeArgs(['--model', 'qwen', 'hi']).model, 'officina-qwen4-35b-a3b-uncensored');
  assert.equal(codeArgs(['--effort', 'high', 'hi']).effort, 'high');
  assert.deepEqual(codeArgs(['-c', '--no-ask', '--', '--thinking', 'off']), { pass: ['-c', '--thinking', 'off'], text: [], ask: false });
  assert.deepEqual(codeArgs(['-p', 'what', 'is this']), { pass: [], text: ['what', 'is this'], print: true });
});

test('after the session a receipt says what it came to', async () => {
  const s = stage({ exit: 0, facts: { worked: 2280000, turns: 17, files: 4, plus: 61, minus: 18, left: 600000, models: [{ label: 'deepseek v4.1 flash', calls: 31, input: 1200000, cached: 996000, output: 14000 }, { label: 'qwen 4', calls: 4, input: 0, cached: 0, output: 0 }] } });
  await s.go([]);
  assert.match(s.text(), /session receipt/);
  for (const like of [/38m of work · 17 turns · 4 files changed/, /model +deepseek v4\.1 flash · 31 calls/, /then +qwen 4 · 4 calls/, /changed +\+61 -18/, /tokens +1\.2M in · 83% from the cache · 14k out/, /left today +600k/, /go on later · npx llm-key code -c/]) assert.match(s.text(), like);
  assert.equal(await stage({ exit: 3 }).go([]), 3);
});
