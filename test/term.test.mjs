import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findings, merge } from '../lib/review.mjs';
import { codeBlocks, droppedPaths, spellings, otherLayout, kilo, span, failure, named, closest, script, speak, asked, carry } from '../term/parts.ts';

test('dropped files are read in every way a terminal types them', () => {
  assert.deepEqual(droppedPaths('/a/My\\ Shot\\ \\(1\\).png '), [['/a/My Shot (1).png'], ['/a/My\\ Shot\\ \\(1\\).png']]);
  assert.deepEqual(droppedPaths("'/a/it is.png' /b/c.jpg")[0], ['/a/it is.png', '/b/c.jpg']);
  assert.deepEqual(droppedPaths('file:///a/My%20Shot.png')[0], ['/a/My Shot.png']);
  assert.deepEqual(droppedPaths('/a/My Shot 1.png'), [['/a/My Shot 1.png']]);
  assert.deepEqual(droppedPaths('C:\\pics\\a b.png', true), [['C:\\pics\\a b.png']]);
  for (const text of ['', 'look at /a/b.png please', 'npm test', 'https://example.invalid/a.png']) assert.deepEqual(droppedPaths(text), []);
  assert.ok(spellings('/a/Screenshot 2026-12-28 at 4.35.10 PM.png').includes('/a/Screenshot 2026-12-28 at 4.35.10\u202fPM.png'));
});

test('code blocks come out as the model wrote them, also inside a list', () => {
  assert.deepEqual(codeBlocks('a\n```ts title="x"\nconst a = `b`;\n\n  c();\n```\n1. run\n   ```sh\n   npm test\n     -- b\n   ```\n'), [{ lang: 'ts', code: 'const a = `b`;\n\n  c();\n' }, { lang: 'sh', code: 'npm test\n  -- b\n' }]);
  assert.deepEqual(codeBlocks('````md\n```js\n1\n```\n````'), [{ lang: 'md', code: '```js\n1\n```\n' }]);
  assert.deepEqual(codeBlocks('no code'), []);
});

test('the wrong keyboard layout is seen, right text is left alone', () => {
  assert.equal(otherLayout('ghbdtn rfr ltkf'), 'привет как дела');
  assert.equal(otherLayout('ye xnj nfv gj lbpfqye'), 'ну что там по дизайну');
  assert.equal(otherLayout('ашч еру дщпшт изделие'.slice(0, 14)), 'fix the login ');
  assert.equal(otherLayout('.сщзн'), '/copy');
  for (const text of ['fix the login button', 'why does checkout retry three times', 'привет, почини кнопку', 'npm test', 'git rebase main', 'rm -rf dist && npm run build', 'ok', 'src/app.ts', '/copy', 'посмотри README и скажи', 'grep nginx kubectl']) assert.equal(otherLayout(text), null, text);
});

test('numbers and times are short', () => {
  assert.deepEqual([999, 1200, 48213, 1.25e6, 2e7].map(kilo), ['999', '1.2k', '48k', '1.3M', '20M']);
  assert.deepEqual([200, 42000, 61000, 3.8e6].map(span), ['1s', '42s', '1m', '1h 3m']);
});

test('a failed answer says what happened and what to do, never raw json', () => {
  assert.deepEqual(failure('429: {"error":{"code":"free-daily-cap","message":"x"}}'), ['free tokens of today are used up', 'new ones at 00:00 utc']);
  assert.equal(failure('429: {"error":{"code":"officina-busy"}}')[0], 'the model is busy');
  assert.equal(failure('TypeError: fetch failed')[0], 'no connection');
  assert.equal(failure('401: {"error":{"code":"invalid-key"}}')[0], 'the key was not taken');
  assert.equal(failure('400: {"error":{"message":"tool names must be unique"}}')[0], 'tool names must be unique');
  assert.equal(failure('')[0], 'the answer failed');
});

test('files named in an answer are found, code is not', () => {
  assert.deepEqual(named('Wrote `out/a.png` and /tmp/b c.txt, see `src/pay.ts:12`. Call `parse()` or `npm test`, ./x/y.md.'), ['out/a.png', 'src/pay.ts', './x/y.md']);
});

test('findings of three readers become one list with votes', () => {
  const files = ['src/pay/retry.ts', 'src/a.js'];
  const a = findings('- `src/pay/retry.ts:24` - the queue write is not awaited\nno line here\n2. a.js:3: divides by zero when empty', files);
  assert.deepEqual(a, [{ file: 'src/pay/retry.ts', line: 24, text: 'the queue write is not awaited', harm: 1 }, { file: 'src/a.js', line: 3, text: 'divides by zero when empty', harm: 1 }]);
  assert.deepEqual(findings('other/x.js:3 - not a file of this diff', files), []);
  const all = merge([a, findings('src/pay/retry.ts:25 - write is not awaited, a crash loses it', files), []]);
  assert.deepEqual(all.map((f) => [f.file, f.line, f.voices]), [['src/pay/retry.ts', 24, [0, 1]], ['src/a.js', 3, [0]]]);
});

test('@ finds files by the start of the name first', () => {
  const files = ['src/parse.js', 'test/parse.test.js', 'docs/spare.md', 'package.json', 'src/pay/retry.ts'];
  assert.deepEqual(closest(files, 'par'), ['src/parse.js', 'test/parse.test.js', 'docs/spare.md', 'src/pay/retry.ts']);
  assert.deepEqual(closest(files, 'pay/r'), ['src/pay/retry.ts']);
  assert.deepEqual(closest(files, 'zz('), []);
  assert.equal(closest(files, '').length, 5);
});

test('the answer stays in the letters the person writes in', () => {
  assert.equal(script('names come out with a space in front. find out why'), 'Latin');
  assert.equal(script('почини parser в src/parse.js и запусти npm test'), 'Cyrillic');
  assert.equal(script('ok', 'Cyrillic'), 'Cyrillic');
  assert.equal(script('修复这个解析器'), 'Chinese');
  assert.equal(script('このパーサーを直してください'), 'Japanese');
  assert.equal(script('1', ''), '');
  assert.match(speak('Latin'), /no Chinese/); assert.doesNotMatch(speak('Chinese'), /no Chinese/); assert.equal(speak(''), '');
});

test('a question at the end becomes one key', () => {
  assert.deepEqual(asked('Two ways:\n\n1. **keep** the queue\n2. move it to the `worker`\n\nWhich one do you want?'), { list: ['keep the queue', 'move it to the worker'] });
  assert.deepEqual(asked('Что делаем?\n1) чиним\n2) оставляем'), { list: ['чиним', 'оставляем'] });
  assert.deepEqual(asked('Two options:\n1. trim each field:\n```js\na\n```\n2. a regex:\n```js\nb\n```\nWhich one do you want? Nothing changed yet.'), { list: ['trim each field:', 'a regex:'] });
  assert.equal(asked('1. is it slow?\n2. yes, the loop runs twice\n\nI fixed both.\nThe test passes.'), null);
  assert.deepEqual(asked('Not deleted. Shall I list the biggest folders in it first?'), { yes: 'yes' });
  assert.deepEqual(asked('Готово. Запустить тесты ещё раз?'), { yes: 'да' });
  assert.equal(asked('Should it live in the client or in the queue?'), null);
  assert.equal(asked('1. read the file\n2. fixed the split\n\ndone: the test passes'), null);
  assert.equal(asked('What is the name of the table?'), null);
});

test('a fresh talk gets the handoff, the last requests word for word and the files', () => {
  const text = carry({ handoff: ' Goal: names without spaces \n', asked: ['fix the\n  parser', 'x'.repeat(900)], files: ['src/parse.js'], status: ' M src/parse.js' });
  assert.match(text, /\n\nGoal: names without spaces\n\n/);
  assert.match(text, /word for word:\n- fix the parser\n- x{600}\n\n/);
  assert.match(text, /changed since the terminal was opened: src\/parse\.js\n\ngit status now:\n M src\/parse\.js$/);
  assert.doesNotMatch(carry({ handoff: 'x', asked: ['y'], files: [], status: '' }), /git status|Files changed/);
});

test('no two functions of the terminal share a name: the later one would silently take the place of the first', () => {
  const names = [...fs.readFileSync(new URL('../term/ext.ts', import.meta.url), 'utf8').matchAll(/^ {2}(?:async )?function (\w+)\(/gm)].map((m) => m[1]);
  assert.ok(names.length > 8);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});
