import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { startAdapter } from '../lib/serve.mjs';
import { MODELS } from '../lib/models.mjs';
import { KEY, server } from './helpers.mjs';
const token = 'local-test-token';
const models = { main: MODELS[0].id, small: MODELS[1].id };
const completion = { id: 'chatcmpl-test', choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } };
const post = (url, body, auth = token) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { 'x-api-key': auth } : {}) }, body: JSON.stringify(body) });

async function fixture(t, handler) {
  const upstream = await server(handler);
  const adapter = await startAdapter({ base: upstream.base, key: KEY, token, models });
  t.after(async () => { await adapter.close(); await upstream.close(); });
  return adapter;
}

test('adapter requires token, ignores query strings, handles count tokens, models and unknown routes', async t => {
  const adapter = await fixture(t, (req, res) => {
    assert.equal(req.url, '/v1/models');
    assert.equal(req.headers.authorization, `Bearer ${KEY}`);
    assert.ok(!JSON.stringify(req.headers).includes(token));
    res.end(JSON.stringify({ data: [{ id: models.main }] }));
  });
  assert.match(adapter.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(new URL(adapter.url).port, String(adapter.port));
  for (const route of ['messages', 'responses']) {
    const r = await post(`${adapter.url}/v1/${route}`, {}, '');
    assert.equal(r.status, 401);
    assert.equal((await r.json()).error.type, 'authentication_error');
  }
  const count = await post(`${adapter.url}/v1/messages/count_tokens?beta=true`, { messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(count.status, 200);
  assert.ok((await count.json()).input_tokens > 0);
  const list = await fetch(`${adapter.url}/v1/models`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).data[0].id, models.main);
  assert.equal((await fetch(`${adapter.url}/missing`, { headers: { 'x-api-key': token } })).status, 404);
  assert.equal((await post(`${adapter.url}/v1/messages`, {}, 'wrong')).status, 401);
});

test('adapter asks again with the same id after a lost answer and with a new one after a delivered answer', async t => {
  const ids = [], frame = x => `data: ${JSON.stringify(x)}\n\n`, words = frame({ choices: [{ delta: { content: 'hi' } }] });
  const adapter = await fixture(t, (req, res) => {
    ids.push(req.headers['idempotency-key']);
    if (ids.length === 1) { res.write(words); setTimeout(() => res.destroy(), 20); return; }
    if (ids.length === 2) { res.writeHead(200, { 'idempotent-replayed': 'true', 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'stop' }], duplicate_response: true })); return; }
    res.end(words + frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + (ids.length === 3 ? '' : 'data: [DONE]\n\n'));
  });
  const ask = (text = 'a') => post(`${adapter.url}/v1/messages`, { stream: true, messages: [{ role: 'user', content: text }] });
  assert.match(await (await ask()).text(), /event: error/);
  const replay = await ask();
  assert.equal(replay.status, 400);
  assert.match(await replay.text(), /counts as a new call/);
  assert.equal(ids[1], ids[0], 'a repeat by the client keeps the id');
  const done = await (await ask()).text();
  assert.match(done, /message_stop/);
  assert.doesNotMatch(done, /event: error/, 'an answer with its finish reason is whole without [DONE]');
  assert.match(await (await ask()).text(), /message_stop/);
  await (await ask('b')).text();
  assert.equal(new Set(ids.slice(1)).size, 4);
});

test('adapter answers a request path that is not a url and keeps running', { timeout: 3000 }, async t => {
  const adapter = await fixture(t, (req, res) => res.end(JSON.stringify(completion)));
  for (const target of ['//', '/\\', 'http://[', '//[']) for (const [headers, status] of [[{}, 401], [{ 'x-api-key': token }, 404]]) {
    const socket = net.connect(adapter.port, '127.0.0.1');
    socket.end(`GET ${target} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
    let text = '';
    for await (const chunk of socket) text += chunk;
    assert.match(text, new RegExp(`^HTTP/1\\.1 ${status} `), target);
  }
  assert.equal((await post(`${adapter.url}/v1/messages`, { messages: [] })).status, 200);
});

for (const route of ['messages', 'responses']) {
  test(`adapter ${route} translates non-stream requests without forwarding local auth`, async t => {
    const adapter = await fixture(t, (req, res, body) => {
      assert.equal(req.url, '/v1/chat/completions');
      assert.equal(req.headers.authorization, `Bearer ${KEY}`);
      const chat = JSON.parse(body);
      assert.equal(chat.model, models.main);
      assert.deepEqual(chat.messages, [{ role: 'user', content: 'hi' }]);
      assert.ok(!body.includes(token));
      res.end(JSON.stringify(completion));
    });
    const r = await post(`${adapter.url}/v1/${route}?beta=true`, { model: 'client-model', input: 'hi', messages: [{ role: 'user', content: 'hi' }] });
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.equal(body.model, 'client-model');
    assert.equal(route === 'messages' ? body.content[0].text : body.output[0].content[0].text, 'hello');
    assert.ok(!JSON.stringify(body).includes(KEY));
  });

  test(`adapter ${route} streams before upstream completes and reads fragmented SSE`, async t => {
    let finish;
    const adapter = await fixture(t, (req, res, body) => {
      assert.equal(JSON.parse(body).stream_options.include_usage, true);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': heartbeat\r\ndata: {"id":"chatcmpl-test","choices":[{"delta":{"content":"hel');
      res.write('lo"}}]}\r\n\r\n');
      finish = () => res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n\n');
    });
    const r = await post(`${adapter.url}/v1/${route}`, { model: 'client-model', input: 'hi', messages: [], stream: true });
    assert.equal(r.headers.get('content-type'), 'text/event-stream');
    const reader = r.body.getReader();
    const first = await reader.read();
    let text = new TextDecoder().decode(first.value);
    assert.ok(text.includes('hello'));
    finish();
    for (;;) { const part = await reader.read(); if (part.done) break; text += new TextDecoder().decode(part.value); }
    assert.ok(text.includes(route === 'messages' ? 'message_stop' : 'response.completed'));
    assert.ok(!text.includes(KEY));
  });

  test(`adapter ${route} preserves upstream status and error code and redacts keys`, async t => {
    const adapter = await fixture(t, (req, res) => { res.writeHead(429); res.end(JSON.stringify({ error: { code: 'officina-busy', message: `retry ${KEY}` } })); });
    const r = await post(`${adapter.url}/v1/${route}`, { messages: [], input: 'hi' });
    assert.equal(r.status, 429);
    const body = await r.json();
    assert.equal(body.error.type, 'rate_limit_error');
    assert.match(body.error.message, /officina-busy/);
    assert.ok(!JSON.stringify(body).includes(KEY));
  });

  for (const [how, tail, expected] of [
    ['with an error frame', 'data: {"error":{"code":"provider-failure"},"usage":{"prompt_tokens":3,"completion_tokens":1}}\n\n', /provider-failure/],
    ['without [DONE]', '', /upstream-error/],
  ]) test(`adapter ${route} reports a stream cut off ${how} as an error, not as a finished answer`, async t => {
    const adapter = await fixture(t, (req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"id":"chatcmpl-test","choices":[{"delta":{"content":"half an ans"}}]}\n\n');
      res.end(tail);
    });
    const text = await (await post(`${adapter.url}/v1/${route}`, { model: 'client-model', input: 'hi', messages: [], stream: true })).text();
    assert.match(text, /half an ans/);
    assert.doesNotMatch(text, /message_stop|end_turn|response\.completed/);
    const last = text.trim().split('\n\n').at(-1);
    assert.match(last, /^event: error\ndata: /);
    assert.match(last, expected);
    assert.match(last, /send the message again/);
  });
}

test('adapter connection failure is 502 and malformed JSON is 400', async t => {
  const adapter = await startAdapter({ base: 'http://127.0.0.1:9/v1', key: KEY, token, models, fetch: async () => { throw new Error(KEY); } });
  t.after(adapter.close);
  const r = await post(`${adapter.url}/v1/messages`, {});
  assert.equal(r.status, 502);
  assert.match((await r.json()).error.message, /connection-error/);
  const bad = await fetch(`${adapter.url}/v1/responses`, { method: 'POST', headers: { 'x-api-key': token }, body: '{' });
  assert.equal(bad.status, 400);
});

test('adapter aborts upstream on client disconnect', { timeout: 3000 }, async t => {
  let upstreamClosed;
  const closed = new Promise(resolve => { upstreamClosed = resolve; });
  const adapter = await fixture(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n');
    res.once('close', upstreamClosed);
  });
  const req = http.request(`${adapter.url}/v1/messages`, { method: 'POST', headers: { 'x-api-key': token, 'content-type': 'application/json' } });
  req.end(JSON.stringify({ messages: [], stream: true }));
  const [res] = await once(req, 'response');
  await once(res, 'data');
  res.destroy();
  await closed;
});

test('adapter preserves request unicode split across HTTP chunks', async t => {
  const adapter = await fixture(t, (req, res, body) => {
    assert.equal(JSON.parse(body).messages[0].content, 'hello 🙂');
    res.end(JSON.stringify(completion));
  });
  const body = Buffer.from(JSON.stringify({ messages: [{ role: 'user', content: 'hello 🙂' }] }));
  const split = body.indexOf(Buffer.from('🙂')) + 1;
  const req = http.request(`${adapter.url}/v1/messages`, { method: 'POST', headers: { 'x-api-key': token } });
  const received = once(req, 'response');
  req.write(body.subarray(0, split));
  req.end(body.subarray(split));
  const [res] = await received;
  res.resume();
  await once(res, 'end');
  assert.equal(res.statusCode, 200);
});

test('adapter tags upstream requests with the llm-key client name', async t => {
  const seen = [];
  const upstream = await server((req, res) => {
    seen.push({ url: req.url, ua: req.headers['user-agent'], title: req.headers['x-title'] });
    res.end(JSON.stringify(req.url === '/v1/models' ? { data: [] } : completion));
  });
  const adapter = await startAdapter({ base: upstream.base, key: KEY, token, models, client: 'claude' });
  t.after(async () => { await adapter.close(); await upstream.close(); });
  assert.equal((await post(`${adapter.url}/v1/messages`, { model: 'x', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] })).status, 200);
  assert.equal((await fetch(`${adapter.url}/v1/models`, { headers: { 'x-api-key': token } })).status, 200);
  assert.equal(seen.length, 2);
  for (const request of seen) {
    assert.match(request.ua, /^llm-key\/\d+\.\d+\.\d+$/);
    assert.equal(request.title, 'llm-key claude');
  }
});

test('the effort of a claude or codex session goes on, an open adapter leaves it to the model', async t => {
  const seen = [], upstream = await server((req, res, body) => { seen.push(JSON.parse(body).reasoning_effort); res.end(JSON.stringify(completion)); });
  t.after(() => upstream.close());
  for (const client of ['claude', 'relay', 'codex', 'serve']) {
    const adapter = await startAdapter({ base: upstream.base, key: KEY, token, models, client });
    await post(`${adapter.url}/v1/${client === 'codex' ? 'responses' : 'messages'}`, { messages: [{ role: 'user', content: 'hi' }], input: 'hi', output_config: { effort: 'high' }, reasoning: { effort: 'max' } });
    await adapter.close();
  }
  assert.deepEqual(seen, ['high', 'high', 'max', undefined]);
});

test('adapter passes the upstream retry-after on errors to both clients', async t => {
  const adapter = await fixture(t, (req, res) => {
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '30' });
    res.end(JSON.stringify({ error: { code: 'free-queue-full', message: 'free model capacity is full; retry shortly' } }));
  });
  for (const [route, body] of [['messages', { model: 'x', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] }], ['responses', { model: 'x', input: 'hi' }]]) {
    const r = await post(`${adapter.url}/v1/${route}`, body);
    assert.equal(r.status, 429);
    assert.equal(r.headers.get('retry-after'), '30');
    assert.match(JSON.stringify(await r.json()), /free-queue-full/);
  }
});

for (const [key, expected] of [[KEY, 1], ['q_FAKEpaidKEY_0123456789abcdef', 2]]) {
  test(`adapter runs ${expected === 1 ? 'one upstream call at a time on a free key' : 'calls in parallel on a paid key'}`, async t => {
    let open = 0, peak = 0;
    const upstream = await server(async (req, res) => {
      peak = Math.max(peak, ++open);
      await new Promise(resolve => setTimeout(resolve, 50));
      open--;
      res.end(JSON.stringify(completion));
    });
    const adapter = await startAdapter({ base: upstream.base, key, token, models });
    t.after(async () => { await adapter.close(); await upstream.close(); });
    const body = { model: 'x', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] };
    const results = await Promise.all([post(`${adapter.url}/v1/messages`, body), post(`${adapter.url}/v1/messages`, body), post(`${adapter.url}/v1/responses`, { model: 'x', input: 'hi' })]);
    assert.deepEqual(results.map(r => r.status), [200, 200, 200]);
    assert.equal(peak, expected === 1 ? 1 : 3);
  });
}

test('a queued free-key call that the client drops never reaches upstream', async t => {
  let calls = 0, releaseFirst;
  const upstream = await server(async (req, res) => {
    calls++;
    if (calls === 1) await new Promise(resolve => { releaseFirst = resolve; });
    res.end(JSON.stringify(completion));
  });
  const adapter = await startAdapter({ base: upstream.base, key: KEY, token, models });
  t.after(async () => { await adapter.close(); await upstream.close(); });
  const body = JSON.stringify({ model: 'x', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] });
  const first = post(`${adapter.url}/v1/messages`, JSON.parse(body));
  while (!releaseFirst) await new Promise(resolve => setTimeout(resolve, 5));
  const dropped = new AbortController();
  const second = fetch(`${adapter.url}/v1/messages`, { method: 'POST', headers: { 'x-api-key': token }, body, signal: dropped.signal }).catch(() => 'aborted');
  await new Promise(resolve => setTimeout(resolve, 50));
  dropped.abort();
  assert.equal(await second, 'aborted');
  releaseFirst();
  assert.equal((await first).status, 200);
  assert.equal((await post(`${adapter.url}/v1/messages`, JSON.parse(body))).status, 200);
  assert.equal(calls, 2);
});
