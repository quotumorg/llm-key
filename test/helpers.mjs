import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { run } from '../lib/main.mjs';

export const KEY = 'qf_FAKEtestKEY_0123456789abcdef';

export function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-test-'));
}

export async function server(handler) {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => handler(req, res, body));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}/v1`, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) };
}

export function okServer() {
  return server((req, res, body) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ model: JSON.parse(body).model, choices: [{ message: { content: 'ok' } }] }));
  });
}

export async function cli(argv, { home, base, env = {}, timeoutMs } = {}) {
  let stdout = '', stderr = '';
  const fullEnv = { HOME: home, PATH: '', LLM_KEY_BASE: base, QUOTUM_API_KEY: KEY, ...env };
  for (const k of Object.keys(fullEnv)) if (fullEnv[k] === undefined) delete fullEnv[k];
  const code = await run(argv, {
    env: fullEnv,
    stdout: { write: (s) => (stdout += s) },
    stderr: { write: (s) => (stderr += s) },
    prompt: async () => '',
    timeoutMs,
  });
  return { code, stdout, stderr };
}

export function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}
