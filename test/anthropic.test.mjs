import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toChat, fromChat, streamFromChat, errorBody, countTokens } from '../lib/anthropic.mjs';
import { MODELS } from '../lib/models.mjs';

const models = { main: MODELS[0].id, small: MODELS[1].id };
const call = { id: 'call_1', type: 'function', function: { name: 'read', arguments: '{"path":"a"}' } };

test('anthropic system blocks, model mapping and request options', () => {
  const chat = toChat({ model: 'claude-haiku', system: [{ type: 'text', text: 'a', cache_control: {} }, { type: 'text', text: 'b' }], messages: [{ role: 'user', content: 'hi' }], max_tokens: 12, temperature: 0, top_p: 0.5, stop_sequences: ['end'], stream: true }, models);
  assert.deepEqual(chat, { model: models.small, messages: [{ role: 'system', content: 'a\n\nb' }, { role: 'user', content: 'hi' }], max_tokens: 12, temperature: 0, top_p: 0.5, stop: ['end'], stream: true, stream_options: { include_usage: true } });
  assert.equal(toChat({ model: 'claude-opus', system: 'rules' }, models).model, models.main);
  assert.equal(toChat({ model: MODELS[2].id }, models).model, MODELS[2].id);
});

test('anthropic effort goes on for a model that has levels, an unknown word or another model gets none', () => {
  const level = (effort, model) => toChat({ model, messages: [], output_config: { effort } }, models);
  assert.deepEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max'].map(effort => level(effort).reasoning_effort), ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  for (const chat of [level('ultra'), level(undefined), toChat({ messages: [] }, models), level('high', MODELS[1].id), level('high', 'claude-haiku')]) assert.ok(!('reasoning_effort' in chat));
});

test('anthropic tool use and error results precede the rest of the user turn', () => {
  const chat = toChat({ messages: [
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'private' }, { type: 'redacted_thinking', data: 'private' }, { type: 'text', text: 'checking' }, { type: 'tool_use', id: 'call_1', name: 'read', input: { path: 'a' } }] },
    { role: 'user', content: [{ type: 'text', text: 'continue' }, { type: 'tool_result', tool_use_id: 'call_1', is_error: true, content: [{ type: 'text', text: 'missing' }, { type: 'text', text: 'file' }] }, { type: 'tool_result', tool_use_id: 'call_2', content: 'ok' }] },
  ], tools: [{ name: 'read', description: 'read file', input_schema: { type: 'object' } }, { type: 'custom', name: 'custom', input_schema: {} }, { type: 'web_search_1', name: 'search' }] }, models);
  assert.deepEqual(chat.messages, [{ role: 'assistant', content: 'checking', tool_calls: [call] }, { role: 'tool', tool_call_id: 'call_1', content: 'error: missing\n\nfile' }, { role: 'tool', tool_call_id: 'call_2', content: 'ok' }, { role: 'user', content: 'continue' }]);
  assert.equal(chat.tools.length, 2);
  assert.deepEqual(chat.tools[0], { type: 'function', function: { name: 'read', description: 'read file', parameters: { type: 'object' } } });
  const back = fromChat({ id: 'chatcmpl-a', choices: [{ message: { content: '', tool_calls: [call] }, finish_reason: 'tool_calls' }] }, 'claude-opus');
  assert.deepEqual(back.content, [{ type: 'tool_use', id: 'call_1', name: 'read', input: { path: 'a' } }]);
});

test('anthropic images go to a model that sees them: the last four, pictures of a tool result in the next message', () => {
  const image = (data, media_type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type, data } });
  const url = (data, type = 'png') => ({ type: 'image_url', image_url: { url: `data:image/${type};base64,${data}` } });
  const chat = toChat({ messages: [
    { role: 'user', content: [{ type: 'text', text: 'look' }, image('one'), image('two')] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'read', input: { path: 'a.png' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [image('three', 'image/jpeg')] }, { type: 'text', text: 'and' }] },
    { role: 'user', content: [image('four'), image('five'), image('six', 'image/tiff')] },
  ] }, models);
  assert.deepEqual(chat.messages[0], { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'text', text: '[image left out · only the last four go to the model]' }, url('two')] });
  assert.deepEqual(chat.messages.slice(2), [
    { role: 'tool', tool_call_id: 't1', content: '[the image is in the next message]' },
    { role: 'user', content: [url('three', 'jpeg'), { type: 'text', text: 'and' }] },
    { role: 'user', content: [url('four'), url('five'), { type: 'text', text: '[image left out · not a png, jpeg, webp or gif under 3.7 mb]' }] },
  ]);
});

test('an id that the talk already has, or none, gets a new one', () => {
  const call = id => ({ id, function: { name: 'read', arguments: '{}' } });
  const chat = toChat({ messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 'call_0', name: 'read', input: {} }] }] }, models);
  const ids = fromChat({ choices: [{ message: { tool_calls: [call('call_0'), call('call_1'), call(), call()] } }] }, 'x', chat).content.map(p => p.id);
  assert.match(ids[0], /^call_0_[0-9a-f]{12}$/);
  assert.equal(ids[1], 'call_1');
  assert.equal(new Set(ids).size, 4);
  for (const id of ids) assert.match(id, /^[\w-]+$/);
});

test('anthropic images become a text note for a model that reads text only', () => {
  const note = '[image left out · the model reads text only]';
  const chat = toChat({ model: MODELS[1].id, messages: [
    { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'abc' } }, { type: 'image', source: { type: 'url', url: 'https://example.invalid/a.png' } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'read', input: { path: 'a.png' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'abc' } }] }] },
  ] }, models);
  assert.equal(chat.messages[0].content, `look\n\n${note}\n\n${note}`);
  assert.deepEqual(chat.messages[2], { role: 'tool', tool_call_id: 't1', content: note });
  assert.ok(!JSON.stringify(chat).includes('image_url'));
});

test('anthropic sends at most 64 tools, own tools before mcp tools', () => {
  const tool = name => ({ name, description: name, input_schema: { type: 'object' } });
  const tools = [...Array.from({ length: 10 }, (_, i) => tool(`mcp__s__t${i}`)), ...Array.from({ length: 60 }, (_, i) => tool(`own${i}`))];
  const names = toChat({ messages: [{ role: 'user', content: 'hi' }], tools }, models).tools.map(t => t.function.name);
  assert.equal(names.length, 64);
  assert.deepEqual(names.slice(0, 60), tools.slice(10).map(t => t.name));
  assert.deepEqual(names.slice(60), ['mcp__s__t0', 'mcp__s__t1', 'mcp__s__t2', 'mcp__s__t3']);
  assert.equal(toChat({ messages: [{ role: 'user', content: 'hi' }], tools: tools.slice(0, 5) }, models).tools.length, 5);
});

for (const [choice, expected] of [[{ type: 'auto' }, 'auto'], [{ type: 'any' }, 'required'], [{ type: 'none' }, 'none'], [{ type: 'tool', name: 'read' }, { type: 'function', function: { name: 'read' } }]]) {
  test(`anthropic tool choice ${choice.type}`, () => assert.deepEqual(toChat({ tool_choice: choice }, models).tool_choice, expected));
}

for (const [reason, expected] of [['stop', 'end_turn'], ['length', 'max_tokens'], ['tool_calls', 'tool_use'], ['other', 'end_turn']]) {
  test(`anthropic response stop reason ${reason}`, () => {
    const res = fromChat({ id: 'chatcmpl-a', choices: [{ message: { content: 'hello', reasoning_content: 'private', tool_calls: [{ ...call, function: { name: 'read', arguments: 'invalid' } }] }, finish_reason: reason }], usage: { prompt_tokens: 9, completion_tokens: 4 } }, 'claude-test');
    assert.match(res.id, /^msg_/);
    assert.equal(res.model, 'claude-test');
    assert.equal(res.type, 'message');
    assert.equal(res.role, 'assistant');
    assert.deepEqual(res.content, [{ type: 'text', text: 'hello' }, { type: 'tool_use', id: 'call_1', name: 'read', input: {} }]);
    assert.equal(res.stop_reason, expected);
    assert.deepEqual(res.usage, { input_tokens: 9, output_tokens: 4 });
    assert.deepEqual(fromChat({}, 'x').usage, { input_tokens: 0, output_tokens: 0 });
  });
}

function chunk(delta, finish_reason = null) { return { id: 'chatcmpl-a', choices: [{ delta, finish_reason }] }; }

test('anthropic text stream starts once, streams immediately and ends with usage', () => {
  const stream = streamFromChat('claude-test');
  const first = stream.push(chunk({ content: 'hel', reasoning_content: 'private' }));
  assert.deepEqual(first.map(e => e.event), ['message_start', 'content_block_start', 'content_block_delta']);
  assert.equal(first[0].data.message.model, 'claude-test');
  const events = [...first, ...stream.push(chunk({ content: 'lo' }, 'stop')), ...stream.push({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } }), ...stream.end()];
  assert.deepEqual(events.map(e => e.event), ['message_start', 'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
  assert.deepEqual(events.at(-2).data, { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { input_tokens: 3, output_tokens: 2 } });
  assert.deepEqual(stream.end(), []);
});

test('anthropic text closes before two tool blocks with split arguments', () => {
  const stream = streamFromChat('x');
  const events = [
    ...stream.push(chunk({ content: 'checking' })),
    ...stream.push(chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'read', arguments: '{"a":' } }] })),
    ...stream.push(chunk({ tool_calls: [{ index: 0, function: { arguments: '1}' } }, { index: 1, id: 'b', function: { name: 'write', arguments: '{' } }] })),
    ...stream.push(chunk({ tool_calls: [{ index: 1, function: { arguments: '}' } }] }, 'tool_calls')),
    ...stream.push({ choices: [], usage: { completion_tokens: 7 } }), ...stream.end(),
  ];
  const starts = events.filter(e => e.event === 'content_block_start');
  assert.deepEqual(starts.map(e => e.data.index), [0, 1, 2]);
  assert.equal(events[3].event, 'content_block_stop');
  assert.deepEqual(events.filter(e => e.data.delta?.type === 'input_json_delta').map(e => [e.data.index, e.data.delta.partial_json]), [[1, '{"a":'], [1, '1}'], [2, '{'], [2, '}']]);
  assert.equal(events.at(-2).data.delta.stop_reason, 'tool_use');
  assert.equal(events.at(-2).data.usage.output_tokens, 7);
});

for (const [status, type] of [[401, 'authentication_error'], [402, 'permission_error'], [403, 'permission_error'], [404, 'not_found_error'], [429, 'rate_limit_error'], [503, 'overloaded_error'], [500, 'api_error']]) {
  test(`anthropic error ${status}`, () => assert.deepEqual(errorBody(status, 'officina-busy', 'try later'), { type: 'error', error: { type, message: 'officina-busy: try later' } }));
}

test('anthropic token estimate uses system, messages and tools only', () => {
  const req = { system: 'rules', messages: [{ role: 'user', content: 'hi' }], tools: [{ name: 'a' }], model: 'ignored' };
  assert.deepEqual(countTokens(req), { input_tokens: Math.ceil(JSON.stringify({ system: req.system, messages: req.messages, tools: req.tools }).length / 4) });
});
