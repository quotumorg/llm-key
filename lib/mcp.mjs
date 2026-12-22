import { createInterface } from 'node:readline';
import { MODELS } from './models.mjs';
import { VERSION } from './main.mjs';
import { redact, clientKeyShape } from './key.mjs';
import { smoke } from './smoke.mjs';

const VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
const IDS = MODELS.map(m => m.id);
const nameOf = id => MODELS.find(m => m.id === id)?.name || id;
const SWARM = MODELS.slice(0, 3).map(m => m.id);

export function tools(model) {
  const question = { type: 'string', description: 'the full question with the code, diff or text the model needs' };
  return [
    {
      name: 'ask',
      description: `ask one open model for a second opinion through your quotum key. default ${nameOf(model)}. it sees only this question, not your files or this chat.`,
      inputSchema: {
        type: 'object',
        properties: { question, model: { type: 'string', enum: IDS, description: 'model id' }, max_tokens: { type: 'integer', minimum: 1, maximum: 8192, description: 'output tokens, default 1024' } },
        required: ['question'],
        additionalProperties: false,
      },
    },
    {
      name: 'swarm',
      description: `ask several open models the same question and get every answer, to compare opinions or catch a wrong claim. default ${SWARM.map(nameOf).join(', ')}. they see only this question.`,
      inputSchema: {
        type: 'object',
        properties: { question, models: { type: 'array', items: { type: 'string', enum: IDS }, minItems: 1, maxItems: 5, description: 'model ids' }, max_tokens: { type: 'integer', minimum: 1, maximum: 8192, description: 'output tokens per model, default 512' } },
        required: ['question'],
        additionalProperties: false,
      },
    },
  ];
}

export function mcp({ base, key, model, input, output, err = () => {}, fetch, timeoutMs = 170000 }) {
  const list = tools(model);
  let queue = Promise.resolve();
  const call = (id, question, maxTokens) => {
    const run = () => smoke({ base, model: id, key, question, maxTokens, timeoutMs, fetch });
    if (!key.startsWith('qf_')) return run();
    queue = queue.then(run);
    return queue;
  };
  const answer = async (id, question, maxTokens) => {
    const r = await call(id, question, maxTokens);
    if (!r.ok) return { id, error: r.line };
    const text = r.body?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) return { id, error: 'no answer text · try a larger max_tokens' };
    const usage = r.body.usage || {};
    return { id, head: `${nameOf(id)} · ${r.ms} ms · ${usage.prompt_tokens ?? '?'}/${usage.completion_tokens ?? '?'} tokens`, text };
  };
  const fail = text => ({ content: [{ type: 'text', text }], isError: true });
  const callTool = async (name, args) => {
    const tool = list.find(t => t.name === name);
    if (!tool) return null;
    if (!key) return fail('no key · run npx llm-key login in a terminal, then restart this mcp server');
    if (!clientKeyShape(key)) return fail('the key looks cut off · copy it again whole');
    const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const extra = Object.keys(a).find(k => !(k in tool.inputSchema.properties));
    if (extra) return fail(`unknown argument: ${extra}`);
    if (typeof a.question !== 'string' || !a.question.trim()) return fail('question is required');
    const maxTokens = a.max_tokens ?? (name === 'ask' ? 1024 : 512);
    if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 8192) return fail('max_tokens must be a whole number from 1 to 8192');
    if (name === 'ask') {
      const id = a.model ?? model;
      if (!IDS.includes(id)) return fail(`unknown model · use one of: ${IDS.join(', ')}`);
      const r = await answer(id, a.question, maxTokens);
      return r.error ? fail(`${nameOf(id)} · fail · ${r.error}`) : { content: [{ type: 'text', text: `${r.head}\n\n${r.text}` }] };
    }
    const ids = a.models ?? SWARM;
    if (!Array.isArray(ids) || !ids.length || ids.length > 5 || ids.some(id => !IDS.includes(id))) return fail(`models must list 1 to 5 of: ${IDS.join(', ')}`);
    const answers = await Promise.all([...new Set(ids)].map(id => answer(id, a.question, maxTokens)));
    const text = answers.map(r => r.error ? `## ${nameOf(r.id)}\nfail · ${r.error}` : `## ${r.head}\n\n${r.text}`).join('\n\n');
    return answers.every(r => r.error) ? fail(text) : { content: [{ type: 'text', text }] };
  };
  const handle = async ({ method, params }) => {
    if (method === 'initialize') return {
      protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS.at(-1),
      capabilities: { tools: {} },
      serverInfo: { name: 'llm-key', version: VERSION },
      instructions: 'ask and swarm send a question to open models through the quotum key of this user. the models see only the question text, so include the code or context they need.',
    };
    if (method === 'ping') return {};
    if (method === 'tools/list') return { tools: list };
    if (method === 'tools/call') {
      const result = await callTool(params?.name, params?.arguments);
      if (!result) throw { code: -32602, message: `unknown tool: ${params?.name}` };
      return result;
    }
    throw { code: -32601, message: `method not found: ${method}` };
  };
  const send = msg => output.write(redact(JSON.stringify({ jsonrpc: '2.0', ...msg }), key) + '\n');
  output.on?.('error', () => {});
  err(`llm-key mcp · ${nameOf(model)} · waiting for an mcp client on stdin`);
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on('line', line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'parse error' } }); return; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.method !== 'string') {
      if (msg && typeof msg === 'object' && !Array.isArray(msg) && 'id' in msg && ('result' in msg || 'error' in msg)) return;
      send({ id: msg?.id ?? null, error: { code: -32600, message: 'invalid request' } });
      return;
    }
    if (!('id' in msg)) return;
    handle(msg).then(result => send({ id: msg.id, result }), error => send({ id: msg.id, error: { code: error.code ?? -32603, message: error.message ?? 'internal error' } }));
  });
  return new Promise(resolve => lines.once('close', () => resolve(0)));
}
