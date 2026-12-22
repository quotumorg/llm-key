import http from 'node:http';
import { once } from 'node:events';
import * as anthropic from './anthropic.mjs';
import * as responses from './responses.mjs';
import { ERRORS } from './errors.mjs';
import { redact } from './key.mjs';
import { VERSION } from './main.mjs';

export async function startAdapter({ base, key, token, models, client = 'serve', fetch: upstreamFetch = globalThis.fetch, port = 0 }) {
  const active = new Set(), serial = key.startsWith('qf_');
  let queue = Promise.resolve();
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const api = pathname.startsWith('/v1/messages') ? anthropic : responses;
    const controller = new AbortController();
    let release = () => {};
    active.add(controller);
    const abort = () => { if (!res.writableFinished) controller.abort(); };
    req.once('aborted', abort);
    res.once('close', abort);
    const safe = value => redact(value, key);
    const fail = (status, code, message, retryAfter) => {
      if (res.destroyed) return;
      const body = api.errorBody(status, safe(code), safe(message));
      if (res.headersSent) { res.end(`event: error\ndata: ${JSON.stringify(body)}\n\n`); return; }
      res.writeHead(status, { 'content-type': 'application/json', ...(/^\d+$/.test(retryAfter || '') ? { 'retry-after': retryAfter } : {}) });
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
        } catch { fail(400, ERRORS.invalidRequest, 'invalid request body'); return; }
      }
      if (serial && !list) {
        const previous = queue;
        queue = new Promise(resolve => { release = resolve; });
        await previous;
        if (controller.signal.aborted) return;
      }
      const upstream = await upstreamFetch(`${base.replace(/\/+$/, '')}/${list ? 'models' : 'chat/completions'}`, {
        method: list ? 'GET' : 'POST', redirect: 'manual', signal: controller.signal,
        headers: { authorization: `Bearer ${key}`, 'user-agent': `llm-key/${VERSION}`, 'x-title': `llm-key ${client}`, ...(list ? {} : { 'content-type': 'application/json' }) },
        ...(list ? {} : { body: JSON.stringify(chat) }),
      });
      if (!upstream.ok) {
        const error = await upstream.json().catch(() => ({}));
        fail(upstream.status, error.error?.code || error.code || ERRORS.upstreamError, error.error?.message || 'upstream request failed', upstream.headers.get('retry-after'));
        return;
      }
      if (list) { json(await upstream.json()); return; }
      if (!body.stream) { json(api.fromChat(await upstream.json(), body.model, chat.customNames)); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.flushHeaders();
      const translator = api.streamFromChat(body.model, chat.customNames);
      const write = async events => {
        for (const event of events) {
          if (res.destroyed) return;
          if (!res.write(safe(`event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`))) await once(res, 'drain', { signal: controller.signal });
        }
      };
      let pending = '', data = [], done = false;
      const dispatch = async () => {
        if (!data.length) return;
        const value = data.join('\n');
        data = [];
        if (value === '[DONE]') { done = true; return; }
        await write(translator.push(JSON.parse(value)));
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
      await write(translator.end());
      res.end();
    } catch {
      if (!controller.signal.aborted) fail(502, ERRORS.connection, 'could not reach upstream');
    } finally {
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
