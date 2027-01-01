import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mcp } from '../lib/mcp.mjs';
import { run } from '../lib/main.mjs';
import { MODELS } from '../lib/models.mjs';
import { KEY, tmpHome, listFiles } from './helpers.mjs';

const MAIN = 'officina-deepseek-v4-1-flash-1214-uncensored';
const PAID = 'qk_FAKEtestKEY_0123456789abcdef';
const BASE = 'http://127.0.0.1:9/v1';

function gateway(handler) {
  const seen = [];
  let inflight = 0;
  const state = { seen, max: 0 };
  state.fetch = async (url, options) => {
    const request = { url, body: JSON.parse(options.body), auth: options.headers.authorization };
    seen.push(request);
    state.max = Math.max(state.max, ++inflight);
    try {
      await new Promise(resolve => setTimeout(resolve, 15));
      return handler ? handler(request) : Response.json({ choices: [{ message: { content: `answer from ${request.body.model}` } }], usage: { prompt_tokens: 7, completion_tokens: 3 } });
    } finally { inflight--; }
  };
  return state;
}

function client(output) {
  const lines = [];
  let buffer = '', waiters = [];
  output.on('data', chunk => {
    buffer += chunk;
    for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) lines.push(JSON.parse(buffer.slice(0, i)));
    waiters.splice(0).forEach(check => check());
  });
  const reply = id => new Promise(resolve => {
    const check = () => { const m = lines.find(l => l.id === id); if (m) resolve(m); else waiters.push(check); };
    check();
  });
  return { lines, reply };
}

function session({ key = KEY, fetch, model = MAIN } = {}) {
  const input = new PassThrough(), output = new PassThrough();
  const { lines, reply } = client(output);
  const done = mcp({ base: BASE, key, model, input, output, fetch, timeoutMs: 5000 });
  let next = 1;
  const send = msg => input.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  return {
    lines,
    raw: line => input.write(line + '\n'),
    request: (method, params) => { const id = next++; send({ id, method, params }); return reply(id); },
    notify: (method, params) => send({ method, params }),
    call: (name, args) => { const id = next++; send({ id, method: 'tools/call', params: { name, arguments: args } }); return reply(id).then(m => m.result ?? m); },
    close: () => { input.end(); return done; },
  };
}

test('mcp answers initialize, ping and tools/list and ignores notifications', async () => {
  const g = gateway();
  const s = session({ fetch: g.fetch });
  const init = await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(init.result.serverInfo.name, 'llm-key');
  assert.equal((await s.request('initialize', { protocolVersion: '2099-01-01' })).result.protocolVersion, '2025-11-25');
  s.notify('notifications/initialized');
  assert.deepEqual((await s.request('ping')).result, {});
  const { tools } = (await s.request('tools/list')).result;
  assert.deepEqual(tools.map(t => t.name), ['ask', 'swarm']);
  for (const t of tools) assert.deepEqual(t.inputSchema.required, ['question']);
  assert.equal((await s.request('resources/list')).error.code, -32601);
  s.raw('{not json');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(s.lines.at(-1), { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
  assert.equal(s.lines.length, 6);
  assert.equal(await s.close(), 0);
  assert.equal(g.seen.length, 0);
});

test('mcp ask sends one request with the default model and returns the answer with tokens', async () => {
  const g = gateway();
  const s = session({ fetch: g.fetch });
  const r = await s.call('ask', { question: 'is 2+2 4?' });
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /^DeepSeek V4\.1 Flash 1214 Uncensored · \d+ ms · 7\/3 tokens\n\nanswer from officina-deepseek-v4-1-flash-1214-uncensored$/);
  assert.equal(g.seen[0].url, BASE + '/chat/completions');
  assert.equal(g.seen[0].auth, `Bearer ${KEY}`);
  assert.deepEqual(g.seen[0].body, { model: MAIN, messages: [{ role: 'user', content: 'is 2+2 4?' }], max_tokens: 1024 });
  await s.call('ask', { question: 'q', model: 'officina-qwen4-35b-a3b-uncensored', max_tokens: 64 });
  assert.deepEqual([g.seen[1].body.model, g.seen[1].body.max_tokens], ['officina-qwen4-35b-a3b-uncensored', 64]);
  await s.close();
});

test('mcp swarm runs one call at a time on a free key and in parallel on a paid key', async () => {
  for (const [key, max] of [[KEY, 1], [PAID, 3]]) {
    const g = gateway();
    const s = session({ key, fetch: g.fetch });
    const r = await s.call('swarm', { question: 'which is faster?' });
    assert.equal(r.isError, undefined);
    assert.deepEqual(g.seen.map(x => x.body.model), MODELS.slice(0, 3).map(m => m.id));
    assert.ok(g.seen.every(x => x.body.max_tokens === 512));
    assert.equal(g.max, max, key);
    for (const m of MODELS.slice(0, 3)) assert.match(r.content[0].text, new RegExp(`## ${m.name} · \\d+ ms · 7/3 tokens\\n\\nanswer from ${m.id}`));
    await s.close();
  }
});

test('mcp swarm keeps answers when one model fails and errors only when all fail', async () => {
  const busy = gateway(({ body }) => body.model === 'officina-muse-glimmer-1-5-30b-uncensored' ? Response.json({ error: { code: 'officina-busy' } }, { status: 503 }) : Response.json({ choices: [{ message: { content: 'fine' } }] }));
  let s = session({ fetch: busy.fetch });
  let r = await s.call('swarm', { question: 'q' });
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /## Muse Glimmer 1\.5 30B Uncensored\nfail · model busy, try again in a minute/);
  assert.match(r.content[0].text, /## Qwen 4 35B A3B Uncensored · \d+ ms · \?\/\? tokens\n\nfine/);
  await s.close();
  const rejected = gateway(() => new Response('{}', { status: 401 }));
  s = session({ fetch: rejected.fetch });
  r = await s.call('swarm', { question: 'q', models: ['officina-qwen4-35b-a3b-uncensored'] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /fail · key rejected/);
  r = await s.call('ask', { question: 'q' });
  assert.equal(r.isError, true);
  assert.equal(r.content[0].text, 'DeepSeek V4.1 Flash 1214 Uncensored · fail · key rejected');
  await s.close();
});

test('mcp tool calls explain a missing key, bad arguments and unknown tools without calling the gateway', async () => {
  const g = gateway();
  let s = session({ key: '', fetch: g.fetch });
  let r = await s.call('ask', { question: 'q' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /^no key · run npx llm-key login/);
  await s.close();
  s = session({ fetch: g.fetch });
  for (const [name, args, text] of [
    ['ask', {}, /^question is required$/],
    ['ask', { question: ' ' }, /^question is required$/],
    ['ask', { question: 'q', model: 'nope' }, /^unknown model · use one of: /],
    ['ask', { question: 'q', extra: 1 }, /^unknown argument: extra$/],
    ['ask', { question: 'q', max_tokens: 0 }, /^max_tokens must be a whole number from 1 to 8192$/],
    ['swarm', { question: 'q', models: [] }, /^models must list 1 to 5 of: /],
    ['swarm', { question: 'q', models: ['nope'] }, /^models must list 1 to 5 of: /],
  ]) {
    r = await s.call(name, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.content[0].text, text);
  }
  r = await s.call('nope', { question: 'q' });
  assert.equal(r.error.code, -32602);
  await s.close();
  assert.equal(g.seen.length, 0);
});

test('mcp redacts the key from answers', async () => {
  const g = gateway(() => Response.json({ choices: [{ message: { content: `echo ${KEY}` } }] }));
  const s = session({ fetch: g.fetch });
  const r = await s.call('ask', { question: 'q' });
  assert.match(r.content[0].text, /echo <key>$/);
  assert.ok(!JSON.stringify(s.lines).includes(KEY));
  await s.close();
});

test('llm-key mcp runs from the cli, takes --model and never prompts for a key', async () => {
  const g = gateway();
  const cli = async (argv, env) => {
    const home = tmpHome(), stdin = new PassThrough(), stdout = new PassThrough();
    stdin.isTTY = true;
    const { reply } = client(stdout);
    let stderr = '', prompted = false;
    const code = run(argv, { env: { HOME: home, PATH: '', LLM_KEY_BASE: BASE, ...env }, stdin, stdout, stderr: { write: s => (stderr += s) }, prompt: async () => { prompted = true; return KEY; }, fetch: g.fetch });
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'q' } } }) + '\n');
    const answer = (await reply(1)).result;
    stdin.end();
    return { code: await code, answer, stderr, prompted, files: listFiles(home) };
  };
  let r = await cli(['mcp', '--model', 'officina-qwen4-35b-a3b'], { QUOTUM_API_KEY: KEY });
  assert.equal(r.code, 0);
  assert.match(r.answer.content[0].text, /^Qwen 4 35B A3B Uncensored · /);
  assert.equal(g.seen.at(-1).body.model, 'officina-qwen4-35b-a3b-uncensored');
  assert.match(r.stderr, /llm-key mcp · Qwen 4 35B A3B Uncensored · waiting for an mcp client on stdin/);
  assert.deepEqual(r.files, []);
  r = await cli(['mcp'], {});
  assert.equal(r.prompted, false);
  assert.equal(r.answer.isError, true);
  assert.match(r.answer.content[0].text, /^no key · /);
  let stderr = '';
  assert.equal(await run(['mcp', '--model', 'nope'], { env: { HOME: tmpHome(), QUOTUM_API_KEY: KEY, LLM_KEY_BASE: BASE }, stdout: { write() {} }, stderr: { write: s => (stderr += s) } }), 2);
  assert.match(stderr, /invalid-client-option/);
});

test('a seat key works in the mcp server, a cut key does not', async () => {
  const ask = async key => {
    const g = gateway(), input = new PassThrough(), output = new PassThrough(), lines = [];
    output.on('data', d => lines.push(String(d)));
    const done = mcp({ base: BASE, key, model: MAIN, input, output, fetch: g.fetch });
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'hi' } } }) + '\n');
    for (let i = 0; i < 50 && !lines.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
    input.end(); await done;
    return { sent: g.seen.length, result: JSON.parse(lines[0]).result };
  };
  const seat = await ask('VENICE_INFERENCE_KEY_FAKEtest0123456789abcdefFAKEtest');
  assert.equal(seat.sent, 1);
  assert.match(seat.result.content[0].text, /answer from/);
  const cut = await ask('VENICE_INF');
  assert.equal(cut.sent, 0);
  assert.equal(cut.result.isError, true);
});
