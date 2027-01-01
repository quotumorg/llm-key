import { MODELS } from './models.mjs';
import { errorBody as anthropicError, capTools, effort } from './anthropic.mjs';
import { IMAGE_NOTE, SHOWN, sees, picture, joined, lastFour } from './pictures.mjs';

const parse = value => { try { return JSON.parse(value); } catch { return {}; } };
const suffix = id => (id || 'local').replace(/^(chatcmpl-|resp_)/, '');
const isCustom = (names, name) => new Set(names || []).has(name);

export function toChat(req, models) {
  const model = MODELS.some(m => m.id === req.model) ? req.model : models.main, looks = sees(model);
  const messages = [], shots = [];
  const show = () => { if (shots.length) messages.push({ role: 'user', content: shots.splice(0) }); };
  if (req.instructions) messages.push({ role: 'system', content: req.instructions });
  if (typeof req.input === 'string') messages.push({ role: 'user', content: req.input });
  else {
    let group;
    for (const item of req.input || []) {
      if (item.type === 'reasoning') continue;
      if (!/_output$/.test(item.type || '')) show();
      if (item.type === 'function_call' || item.type === 'custom_tool_call') {
        if (!group) { group = { role: 'assistant', content: null, tool_calls: [] }; messages.push(group); }
        group.tool_calls.push({ id: item.call_id, type: 'function', function: { name: item.name, arguments: item.type === 'custom_tool_call' ? JSON.stringify({ input: item.input }) : item.arguments } });
      } else {
        group = null;
        if (item.type === 'message' || (!item.type && item.role)) messages.push({ role: item.role === 'developer' ? 'system' : item.role, content: typeof item.content === 'string' ? item.content : joined((item.content || []).filter(p => ['input_text', 'output_text'].includes(p.type) || looks && p.type === 'input_image').map(p => p.type === 'input_image' ? picture(p.image_url) : { type: 'text', text: p.text })) });
        else if (['function_call_output', 'custom_tool_call_output'].includes(item.type)) {
          if (looks && Array.isArray(item.output)) shots.push(...item.output.filter(p => p.type === 'input_image').map(p => picture(p.image_url)));
          messages.push({ role: 'tool', tool_call_id: item.call_id, content: typeof item.output === 'string' ? item.output : Array.isArray(item.output) ? item.output.map(p => p.type === 'input_image' ? looks ? SHOWN : IMAGE_NOTE : p.text ?? '').join('\n\n') : JSON.stringify(item.output) });
        }
      }
    }
  }
  show();
  const chat = { model, messages: lastFour(messages), ...effort(model, req.reasoning?.effort) };
  const customNames = new Set();
  if (req.tools) chat.tools = capTools(req.tools.filter(t => ['function', 'custom'].includes(t.type)).map(t => {
    if (t.type === 'custom') customNames.add(t.name);
    return { type: 'function', function: { name: t.name, ...(t.description !== undefined ? { description: t.description } : {}), parameters: t.type === 'custom' ? { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] } : t.parameters } };
  }));
  Object.defineProperty(chat, 'customNames', { value: customNames });
  if (typeof req.tool_choice === 'string') chat.tool_choice = req.tool_choice;
  for (const key of ['temperature', 'top_p', 'parallel_tool_calls']) if (req[key] !== undefined) chat[key] = req[key];
  if (req.max_output_tokens !== undefined) chat.max_tokens = req.max_output_tokens;
  if (req.stream) { chat.stream = true; chat.stream_options = { include_usage: true }; }
  return chat;
}

export function fromChat(res, requestedModel, customNames) {
  const message = res.choices?.[0]?.message || {}, output = [];
  if (message.content) output.push({ type: 'message', id: `msg_${suffix(res.id)}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: message.content, annotations: [] }] });
  for (const call of message.tool_calls || []) {
    const common = { id: `fc_${call.id}`, call_id: call.id, name: call.function.name };
    if (isCustom(customNames, call.function.name)) output.push({ type: 'custom_tool_call', ...common, input: parse(call.function.arguments)?.input || '', status: 'completed' });
    else output.push({ type: 'function_call', ...common, arguments: call.function.arguments || '', status: 'completed' });
  }
  const input_tokens = res.usage?.prompt_tokens || 0, output_tokens = res.usage?.completion_tokens || 0, cached_tokens = res.usage?.prompt_tokens_details?.cached_tokens;
  return { id: `resp_${suffix(res.id)}`, object: 'response', status: 'completed', model: requestedModel, output, usage: { input_tokens, ...(cached_tokens ? { input_tokens_details: { cached_tokens } } : {}), output_tokens, total_tokens: res.usage?.total_tokens ?? input_tokens + output_tokens } };
}

export function streamFromChat(requestedModel, customNames) {
  let started = false, ended = false, sequence = 0, id, usage, text = '', textIndex = null, textClosed = false, nextIndex = 0;
  const calls = new Map(), output = [];
  const event = (type, data = {}) => ({ event: type, data: { type, sequence_number: sequence++, ...data } });
  const response = () => ({ ...fromChat({ id, usage }, requestedModel, customNames), output: output.filter(Boolean) });
  const start = chunk => {
    if (started) return [];
    started = true;
    id = chunk.id;
    const initial = { ...response(), status: 'in_progress' };
    return [event('response.created', { response: initial }), event('response.in_progress', { response: initial })];
  };
  const message = () => fromChat({ id, choices: [{ message: { content: text } }] }, requestedModel).output[0];
  const textFields = () => ({ item_id: `msg_${suffix(id)}`, output_index: textIndex, content_index: 0 });
  const closeText = () => {
    if (textIndex === null || textClosed) return [];
    textClosed = true;
    const item = message();
    output[textIndex] = item;
    return [event('response.output_text.done', { ...textFields(), text }), event('response.content_part.done', { ...textFields(), part: item.content[0] }), event('response.output_item.done', { output_index: textIndex, item })];
  };
  return {
    push(chunk) {
      if (ended) return [];
      const events = start(chunk);
      if (chunk.usage) usage = chunk.usage;
      const delta = chunk.choices?.[0]?.delta || {};
      if (delta.content) {
        if (textIndex === null) {
          textIndex = nextIndex++;
          const item = { type: 'message', id: `msg_${suffix(id)}`, role: 'assistant', status: 'in_progress', content: [] };
          events.push(event('response.output_item.added', { output_index: textIndex, item }), event('response.content_part.added', { ...textFields(), part: { type: 'output_text', text: '', annotations: [] } }));
        }
        text += delta.content;
        events.push(event('response.output_text.delta', { ...textFields(), delta: delta.content }));
      }
      for (const call of delta.tool_calls || []) {
        events.push(...closeText());
        let state = calls.get(call.index);
        if (!state) {
          state = { index: nextIndex++, id: call.id, type: 'function', function: { name: call.function?.name || '', arguments: '' } };
          calls.set(call.index, state);
          if (!isCustom(customNames, state.function.name)) events.push(event('response.output_item.added', { output_index: state.index, item: { ...fromChat({ choices: [{ message: { tool_calls: [state] } }] }, requestedModel).output[0], status: 'in_progress' } }));
        }
        if (call.function?.arguments) {
          state.function.arguments += call.function.arguments;
          if (!isCustom(customNames, state.function.name)) events.push(event('response.function_call_arguments.delta', { item_id: `fc_${state.id}`, output_index: state.index, content_index: 0, delta: call.function.arguments }));
        }
      }
      return events;
    },
    end() {
      if (ended) return [];
      ended = true;
      const events = [...start({}), ...closeText()];
      for (const state of calls.values()) {
        const item = fromChat({ choices: [{ message: { tool_calls: [state] } }] }, requestedModel, customNames).output[0];
        output[state.index] = item;
        if (isCustom(customNames, state.function.name)) events.push(event('response.output_item.added', { output_index: state.index, item }));
        else events.push(event('response.function_call_arguments.done', { item_id: item.id, output_index: state.index, content_index: 0, arguments: item.arguments }));
        events.push(event('response.output_item.done', { output_index: state.index, item }));
      }
      events.push(event('response.completed', { response: response() }));
      return events;
    },
  };
}

export function errorBody(status, code, message) {
  return { error: { ...anthropicError(status, code, message).error, code } };
}
