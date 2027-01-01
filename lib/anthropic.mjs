import { randomBytes } from 'node:crypto';
import { MODELS } from './models.mjs';
import { IMAGE_NOTE, SHOWN, sees, picture, joined, lastFour } from './pictures.mjs';

const shot = part => picture(part.source?.type === 'base64' ? `data:${part.source.media_type};base64,${part.source.data}` : '');
const texts = (content, note = IMAGE_NOTE) => typeof content === 'string' ? content : (content || []).filter(p => p.type === 'text' || p.type === 'image').map(p => p.type === 'image' ? note : p.text).join('\n\n');
// the gateway refuses more than 64 tools a call
export const capTools = tools => tools.length <= 64 ? tools : [...tools.filter(t => !t.function.name.startsWith('mcp__')), ...tools.filter(t => t.function.name.startsWith('mcp__'))].slice(0, 64);
const parse = value => { try { return JSON.parse(value); } catch { return {}; } };
const stopReason = reason => ({ length: 'max_tokens', tool_calls: 'tool_use' }[reason] || 'end_turn');
// claude refuses other characters in an id, or the same id twice, when the session goes back to it
const toolId = (id, taken) => {
  const clean = (id || 'call').replace(/[^\w-]/g, '_'), name = !id || taken?.has(clean) ? `${clean}_${randomBytes(6).toString('hex')}` : clean;
  taken?.add(name);
  return name;
};
const usageOf = usage => {
  const prompt = usage?.prompt_tokens || 0, cached = Math.min(prompt, usage?.prompt_tokens_details?.cached_tokens || 0);
  return { input_tokens: prompt - cached, ...(cached ? { cache_read_input_tokens: cached } : {}), output_tokens: usage?.completion_tokens || 0 };
};
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
// how long to think. the gateway lowers a level a key does not have, another word would be an error
export const effort = (model, level) => MODELS.find(m => m.id === model).efforts && LEVELS.includes(level) ? { reasoning_effort: level } : {};
const messageId = id => `msg_${(id || 'local').replace(/^(chatcmpl-|msg_)/, '')}`;

export function toChat(req, models) {
  const model = MODELS.some(m => m.id === req.model) ? req.model : /haiku/i.test(req.model || '') ? models.small : models.main, looks = sees(model);
  const messages = [];
  if (req.system) messages.push({ role: 'system', content: texts(req.system) });
  for (const turn of req.messages || []) {
    if (typeof turn.content === 'string') { messages.push({ role: turn.role, content: turn.content }); continue; }
    const parts = [], calls = [], shots = [];
    for (const part of turn.content || []) {
      if (part.type === 'text') parts.push({ type: 'text', text: part.text });
      else if (part.type === 'image') parts.push(looks ? shot(part) : { type: 'text', text: IMAGE_NOTE });
      else if (part.type === 'tool_use' && turn.role === 'assistant') calls.push({ id: part.id, type: 'function', function: { name: part.name, arguments: JSON.stringify(part.input) } });
      else if (part.type === 'tool_result' && turn.role === 'user') {
        messages.push({ role: 'tool', tool_call_id: part.tool_use_id, content: (part.is_error ? 'error: ' : '') + texts(part.content, looks ? SHOWN : IMAGE_NOTE) });
        if (looks && Array.isArray(part.content)) shots.push(...part.content.filter(p => p.type === 'image').map(shot));
      }
    }
    parts.unshift(...shots);
    if (parts.length || calls.length) {
      const content = parts.length ? joined(parts) : null;
      messages.push({ role: turn.role, content, ...(calls.length ? { tool_calls: calls } : {}) });
    }
  }
  const chat = { model, messages: lastFour(messages), ...effort(model, req.output_config?.effort) };
  Object.defineProperty(chat, 'taken', { value: new Set(messages.flatMap(m => (m.tool_calls || []).map(call => call.id))) });
  if (req.tools) chat.tools = capTools(req.tools.filter(t => !t.type || t.type === 'custom').map(t => ({ type: 'function', function: { name: t.name, ...(t.description !== undefined ? { description: t.description } : {}), parameters: t.input_schema } })));
  if (req.tool_choice) chat.tool_choice = req.tool_choice.type === 'tool' ? { type: 'function', function: { name: req.tool_choice.name } } : { auto: 'auto', any: 'required', none: 'none' }[req.tool_choice.type];
  for (const key of ['max_tokens', 'temperature', 'top_p']) if (req[key] !== undefined) chat[key] = req[key];
  if (req.stop_sequences !== undefined) chat.stop = req.stop_sequences;
  if (req.stream) { chat.stream = true; chat.stream_options = { include_usage: true }; }
  return chat;
}

export function fromChat(res, requestedModel, { taken = new Set() } = {}) {
  const choice = res.choices?.[0], message = choice?.message || {};
  const content = [];
  if (message.content) content.push({ type: 'text', text: message.content });
  for (const call of message.tool_calls || []) content.push({ type: 'tool_use', id: toolId(call.id, taken), name: call.function.name, input: parse(call.function.arguments) });
  return { id: messageId(res.id), type: 'message', role: 'assistant', model: requestedModel, content, stop_reason: stopReason(choice?.finish_reason), stop_sequence: null, usage: usageOf(res.usage) };
}

export function streamFromChat(requestedModel, { taken = new Set() } = {}) {
  let started = false, ended = false, textIndex = null, nextIndex = 0, reason, usage = {};
  const tools = new Map();
  const event = (type, data = {}) => ({ event: type, data: { type, ...data } });
  const start = chunk => {
    if (started) return [];
    started = true;
    const message = fromChat({ id: chunk.id, usage: chunk.usage }, requestedModel);
    message.stop_reason = null;
    return [event('message_start', { message })];
  };
  const closeText = () => {
    if (textIndex === null) return [];
    const index = textIndex;
    textIndex = null;
    return [event('content_block_stop', { index })];
  };
  return {
    push(chunk) {
      if (ended) return [];
      const events = start(chunk);
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0], delta = choice?.delta || {};
      if (choice?.finish_reason) reason = choice.finish_reason;
      if (delta.content) {
        if (textIndex === null) {
          textIndex = nextIndex++;
          events.push(event('content_block_start', { index: textIndex, content_block: { type: 'text', text: '' } }));
        }
        events.push(event('content_block_delta', { index: textIndex, delta: { type: 'text_delta', text: delta.content } }));
      }
      for (const call of delta.tool_calls || []) {
        events.push(...closeText());
        let tool = tools.get(call.index);
        if (!tool) {
          tool = { index: nextIndex++ };
          tools.set(call.index, tool);
          events.push(event('content_block_start', { index: tool.index, content_block: { type: 'tool_use', id: toolId(call.id, taken), name: call.function?.name || '', input: {} } }));
        }
        if (call.function?.arguments) events.push(event('content_block_delta', { index: tool.index, delta: { type: 'input_json_delta', partial_json: call.function.arguments } }));
      }
      return events;
    },
    end() {
      if (ended) return [];
      ended = true;
      return [...start({}), ...closeText(), ...[...tools.values()].map(t => event('content_block_stop', { index: t.index })), event('message_delta', { delta: { stop_reason: stopReason(reason), stop_sequence: null }, usage: usageOf(usage) }), event('message_stop')];
    },
  };
}

export function errorBody(status, code, message) {
  const type = { 400: 'invalid_request_error', 401: 'authentication_error', 402: 'permission_error', 403: 'permission_error', 404: 'not_found_error', 429: 'rate_limit_error', 503: 'overloaded_error' }[status] || 'api_error';
  return { type: 'error', error: { type, message: code ? `${code}: ${message}` : message } };
}

export function countTokens(req) {
  return { input_tokens: Math.ceil(JSON.stringify({ system: req.system, messages: req.messages, tools: req.tools }).length / 4) };
}
