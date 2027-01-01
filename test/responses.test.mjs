import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toChat, fromChat, streamFromChat, errorBody } from '../lib/responses.mjs';
import { MODELS } from '../lib/models.mjs';
const models = { main: MODELS[0].id };
const tools = [{ type: 'function', name: 'read', description: 'read', parameters: { type: 'object' } }, { type: 'custom', name: 'patch', description: 'patch', format: { type: 'text' } }, { type: 'web_search' }];
const res = { id: 'chatcmpl-a', choices: [{ message: { content: 'hello', tool_calls: [{ id: 'a', function: { name: 'read', arguments: '{}' } }, { id: 'b', function: { name: 'patch', arguments: '{"input":"patch text"}' } }] } }], usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } };

test('responses translates instructions, string input and request options', () => {
  assert.deepEqual(toChat({ model: 'gpt-x', instructions: 'rules', input: 'hi', max_output_tokens: 8, temperature: 0, top_p: 0.5, parallel_tool_calls: false, tool_choice: 'auto', store: false, previous_response_id: 'ignored', include: [], reasoning: {}, text: {} }, models), { model: models.main, messages: [{ role: 'system', content: 'rules' }, { role: 'user', content: 'hi' }], max_tokens: 8, temperature: 0, top_p: 0.5, parallel_tool_calls: false, tool_choice: 'auto' });
  assert.equal(toChat({ model: MODELS[1].id }, models).model, MODELS[1].id);
});

test('responses effort goes on for a model that has levels', () => {
  assert.equal(toChat({ input: 'hi', reasoning: { effort: 'high', summary: 'auto' } }, models).reasoning_effort, 'high');
  for (const req of [{ reasoning: { summary: 'auto' } }, { reasoning: { effort: 'ultra' } }, { model: MODELS[1].id, reasoning: { effort: 'high' } }]) assert.ok(!('reasoning_effort' in toChat({ input: 'hi', ...req }, models)));
});

test('responses groups consecutive calls, maps roles, drops reasoning and wraps custom input', () => {
  const chat = toChat({ input: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] }, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'a' }, { type: 'output_text', text: 'b' }] }, { type: 'function_call', call_id: 'a', name: 'read', arguments: '{}' }, { type: 'function_call', call_id: 'b', name: 'read', arguments: '{"x":1}' }, { type: 'function_call_output', call_id: 'a', output: 'done' }, { type: 'custom_tool_call', call_id: 'c', name: 'patch', input: 'patch text' }, { type: 'custom_tool_call_output', call_id: 'c', output: 'patched' }, { type: 'reasoning', summary: ['private'] }], tools }, models);
  assert.deepEqual(chat.messages, [{ role: 'system', content: 'rules' }, { role: 'user', content: 'a\n\nb' }, { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'read', arguments: '{}' } }, { id: 'b', type: 'function', function: { name: 'read', arguments: '{"x":1}' } }] }, { role: 'tool', tool_call_id: 'a', content: 'done' }, { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'patch', arguments: '{"input":"patch text"}' } }] }, { role: 'tool', tool_call_id: 'c', content: 'patched' }]);
  assert.equal(chat.tools.length, 2);
  assert.deepEqual(chat.tools[1].function.parameters, { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] });
  assert.deepEqual([...chat.customNames], ['patch']);
  assert.ok(!JSON.stringify(chat).includes('customNames'));
});

test('responses images go to a model that sees them, those of a tool after all its answers', () => {
  const url = data => ({ type: 'input_image', image_url: `data:image/png;base64,${data}` }), part = data => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${data}` } });
  const chat = toChat({ input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'see' }, url('a')] }, { type: 'function_call', call_id: 'v', name: 'view', arguments: '{}' }, { type: 'function_call', call_id: 'w', name: 'view', arguments: '{}' },
    { type: 'function_call_output', call_id: 'v', output: [url('b')] }, { type: 'function_call_output', call_id: 'w', output: 'ok' }] }, models);
  assert.deepEqual(chat.messages.map(m => m.role), ['user', 'assistant', 'tool', 'tool', 'user']);
  assert.deepEqual(chat.messages[0].content, [{ type: 'text', text: 'see' }, part('a')]);
  assert.equal(chat.messages[2].content, '[the image is in the next message]');
  assert.deepEqual(chat.messages[4].content, [part('b')]);
});

test('responses tool output parts keep text and turn images into a note', () => {
  const chat = toChat({ model: MODELS[1].id, input: [{ type: 'function_call', call_id: 'v', name: 'view_image', arguments: '{}' }, { type: 'function_call_output', call_id: 'v', output: [{ type: 'input_text', text: 'shot' }, { type: 'input_image', image_url: 'data:image/png;base64,' + 'A'.repeat(5000) }] }] }, models);
  assert.deepEqual(chat.messages[1], { role: 'tool', tool_call_id: 'v', content: 'shot\n\n[image left out · the model reads text only]' });
});

test('responses sends at most 64 tools', () => {
  const many = Array.from({ length: 70 }, (_, i) => ({ type: 'function', name: `t${i}`, parameters: { type: 'object' } }));
  const names = toChat({ input: 'hi', tools: many }, models).tools.map(t => t.function.name);
  assert.deepEqual(names, many.slice(0, 64).map(t => t.name));
});

test('responses emits message, function call, custom call and usage', () => {
  const response = fromChat(res, 'gpt-x', new Set(['patch']));
  assert.equal(response.id, 'resp_a');
  assert.equal(response.model, 'gpt-x');
  assert.equal(response.object, 'response');
  assert.equal(response.status, 'completed');
  assert.deepEqual(response.output.map(i => i.type), ['message', 'function_call', 'custom_tool_call']);
  assert.deepEqual(response.output[0].content, [{ type: 'output_text', text: 'hello', annotations: [] }]);
  assert.deepEqual(response.output[1], { type: 'function_call', id: 'fc_a', call_id: 'a', name: 'read', arguments: '{}', status: 'completed' });
  assert.equal(response.output[2].input, 'patch text');
  assert.deepEqual(response.usage, { input_tokens: 3, output_tokens: 4, total_tokens: 7 });
  assert.deepEqual(fromChat({}, 'x').usage, { input_tokens: 0, output_tokens: 0, total_tokens: 0 });
  assert.equal(fromChat({ choices: [{ message: { tool_calls: [{ id: 'x', function: { name: 'patch', arguments: 'bad' } }] } }] }, 'x', ['patch']).output[0].input, '');
});

test('responses stream event order, sequence, deltas and full completed output', () => {
  const stream = streamFromChat('gpt-x', ['patch']);
  const chunk = delta => ({ id: 'chatcmpl-a', choices: [{ delta }] });
  const first = stream.push(chunk({ content: 'hel' }));
  assert.deepEqual(first.map(e => e.event), ['response.created', 'response.in_progress', 'response.output_item.added', 'response.content_part.added', 'response.output_text.delta']);
  const events = [...first, ...stream.push(chunk({ content: 'lo' })), ...stream.push(chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'read', arguments: '{' } }, { index: 1, id: 'b', function: { name: 'patch', arguments: '{"input":' } }] })), ...stream.push(chunk({ tool_calls: [{ index: 0, function: { arguments: '}' } }, { index: 1, function: { arguments: '"patch text"}' } }] })), ...stream.push({ choices: [], usage: res.usage }), ...stream.end()];
  assert.deepEqual(events.map(e => e.data.sequence_number), events.map((_, i) => i));
  assert.deepEqual(events.filter(e => e.event === 'response.function_call_arguments.delta').map(e => e.data.delta), ['{', '}']);
  for (const e of events.filter(e => e.event.endsWith('.delta'))) {
    assert.equal(typeof e.data.item_id, 'string');
    assert.equal(typeof e.data.output_index, 'number');
    assert.equal(e.data.content_index, 0);
  }
  const customEvents = events.filter(e => e.data.item?.type === 'custom_tool_call');
  assert.deepEqual(customEvents.map(e => e.event), ['response.output_item.added', 'response.output_item.done']);
  assert.ok(customEvents.every(e => e.data.item.input === 'patch text'));
  assert.equal(events.at(-1).event, 'response.completed');
  assert.deepEqual(events.at(-1).data.response, fromChat(res, 'gpt-x', ['patch']));
  assert.deepEqual(stream.end(), []);
});

test('responses errors retain code and message', () => {
  assert.deepEqual(errorBody(429, 'officina-busy', 'retry'), { error: { type: 'rate_limit_error', code: 'officina-busy', message: 'officina-busy: retry' } });
});
