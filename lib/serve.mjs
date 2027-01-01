import http from 'node:http';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import * as anthropic from './anthropic.mjs';
import * as responses from './responses.mjs';
import { ERRORS } from './errors.mjs';
import { redact } from './key.mjs';
import { VERSION } from './main.mjs';

export async function startAdapter({ base, key, token, models, client = 'serve', fetch: upstreamFetch = globalThis.fetch, port = 0, used = () => {} }) {
  const active = new Set(), serial = key.startsWith('qf_');
  let queue = Promise.resolve();
  // the id of a call whose answer did not reach the client: a client that asks again by itself must not pay twice
  const lost = new Map();
  const server = http.createServer(async (req, res) => {
    let pathname = '';
    try { pathname = new URL(req.url, 'http://127.0.0.1').pathname; } catch {}
    const api = pathname.startsWith('/v1/messages') ? anthropic : responses;
    const controller = new AbortController();
    let release = () => {}, digest, id, delivered = false;
    const keep = () => { if (id) lost.set(digest, id); if (lost.size > 200) lost.delete(lost.keys().next().value); };
    active.add(controller);
    const abort = () => { if (!res.writableFinished) controller.abort(); };
    req.once('aborted', abort);
    res.once('close', abort);
    const safe = value => redact(value, key);
    const fail = (status, code, message, retryAfter) => {
      if (res.destroyed) return;
      const body = api.errorBody(status, safe(code), safe(message));
      if (res.headersSent) { res.end(`event: error\ndata: ${JSON.stringify(body)}\n\n`); return; }
      // a day limit does not end in a minute, without this header claude code asks again and again
      res.writeHead(status, { 'content-type': 'application/json', ...(/^\d+$/.test(retryAfter || '') ? { 'retry-after': retryAfter } : {}), ...(code === ERRORS.freeDailyCap ? { 'x-should-retry': 'false' } : {}) });
      res.end(JSON.stringify(body));
    };
    const json = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(safe(JSON.stringify(body)));
    };
    try {
      if (!token || (req.headers['x-api-key'] !== token && req.headers.authorization !== `Bearer ${token}`)) { fail(401, ERRORS.unauthorized, 'local token required'); return; }
      const list = req.method === 'GET' && pathname === '/v1/models';
      const count = req.method === 'POST' && pathname === '/v1/messages/count_tokens';
      if (!list && !count && !(req.method === 'POST' && ['/v1/messages', '/v1/responses'].includes(pathname))) { fail(404, ERRORS.notFound, 'route not found'); return; }
      let body, chat;
      if (!list) {
        let raw = '';
        req.setEncoding('utf8');
        for await (const chunk of req) raw += chunk;
        try {
          body = JSON.parse(raw);
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
          if (count) { json(anthropic.countTokens(body)); return; }
          chat = api.toChat(body, models);
          // claude code asks for high by itself. nobody told it here that this is slow, so the model keeps its own level
          if (client === 'serve') delete chat.reasoning_effort;
        } catch { fail(400, ERRORS.invalidRequest, 'invalid request body'); return; }
      }
      if (serial && !list) {
        const previous = queue;
        queue = new Promise(resolve => { release = resolve; });
        await previous;
        if (controller.signal.aborted) return;
      }
      if (!list) {
        digest = createHash('sha256').update(JSON.stringify(chat)).digest('hex');
        id = lost.get(digest) || randomUUID();
        lost.delete(digest);
        res.once('close', () => { if (delivered && !res.writableFinished) keep(); });
      }
      const upstream = await upstreamFetch(`${base.replace(/\/+$/, '')}/${list ? 'models' : 'chat/completions'}`, {
        method: list ? 'GET' : 'POST', redirect: 'manual', signal: controller.signal,
        headers: { authorization: `Bearer ${key}`, 'user-agent': `llm-key/${VERSION}`, 'x-title': `llm-key ${client}`, ...(list ? {} : { 'content-type': 'application/json', 'idempotency-key': id }) },
        ...(list ? {} : { body: JSON.stringify(chat) }),
      });
      if (!upstream.ok) {
        const error = await upstream.json().catch(() => ({}));
        const { code = error.code, message, prompt_tokens: asked, context_length: window } = error.error || {};
        // claude code makes the history shorter by itself only when it reads these words
        if (api === anthropic && code === 'context_length_exceeded') { fail(400, '', `prompt is too long: ${asked || window + 1} tokens > ${window} maximum`); return; }
        fail(upstream.status, code || ERRORS.upstreamError, message || 'upstream request failed', upstream.headers.get('retry-after'));
        return;
      }
      if (list) { json(await upstream.json()); return; }
      if (upstream.headers.get('idempotent-replayed') === 'true') {
        await upstream.body?.cancel();
        id = undefined;
        fail(400, ERRORS.answerLost, 'the answer to this message was made but got lost on the way. send it again for a new answer, that counts as a new call');
        return;
      }
      if (!body.stream) {
        const answer = await upstream.json();
        if (answer.usage) used(answer.usage);
        json(api.fromChat(answer, body.model, chat.customNames ?? chat));
        delivered = true;
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.flushHeaders();
      const translator = api.streamFromChat(body.model, chat.customNames ?? chat);
      const write = async events => {
        for (const event of events) {
          if (res.destroyed) return;
          if (!res.write(safe(`event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`))) await once(res, 'drain', { signal: controller.signal });
        }
      };
      let pending = '', data = [], done = false, finished = false, failure, usage;
      const dispatch = async () => {
        if (!data.length) return;
        const value = data.join('\n');
        data = [];
        if (value === '[DONE]') { done = true; return; }
        const frame = JSON.parse(value);
        if (frame.error) failure = frame.error;
        else { usage = frame.usage || usage; finished ||= !!frame.choices?.some(c => c.finish_reason); await write(translator.push(frame)); }
      };
      const decoder = new TextDecoder();
      for await (const chunk of upstream.body) {
        pending += decoder.decode(chunk, { stream: true });
        let newline;
        while ((newline = pending.indexOf('\n')) !== -1) {
          const line = pending.slice(0, newline).replace(/\r$/, '');
          pending = pending.slice(newline + 1);
          if (line === '') await dispatch();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          if (done) break;
        }
        if (done) break;
      }
      pending += decoder.decode();
      if (!done) {
        if (pending.startsWith('data:')) data.push(pending.slice(5).trim());
        await dispatch();
      }
      if (usage) used(usage);
      if (failure || !done && !finished) { fail(503, failure?.code || ERRORS.upstreamError, failure?.message || 'the answer was cut off, send the message again'); return; }
      await write(translator.end());
      res.end();
      delivered = true;
    } catch {
      if (!controller.signal.aborted) fail(502, ERRORS.connection, 'could not reach upstream');
    } finally {
      if (!delivered) keep();
      release();
      active.delete(controller);
      req.removeListener('aborted', abort);
      res.removeListener('close', abort);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  const actualPort = server.address().port;
  let closing;
  return {
    port: actualPort, url: `http://127.0.0.1:${actualPort}`,
    close() {
      if (!closing) closing = new Promise((resolve, reject) => {
        for (const controller of active) controller.abort();
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections?.();
      });
      return closing;
    },
  };
}
