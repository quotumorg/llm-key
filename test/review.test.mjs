import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { run } from '../lib/main.mjs';
import { hints, parts, read, readable } from '../lib/review.mjs';
import { KEY, tmpHome } from './helpers.mjs';

const named = (...list) => JSON.stringify({ findings: list.map(([file, line, text, harm = 3]) => ({ file, line, text, harm })) });
function repo() {
  const dir = tmpHome(), git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'a@b.invalid'); git('config', 'user.name', 'a');
  fs.mkdirSync(path.join(dir, 'src')); fs.writeFileSync(path.join(dir, 'src/a.js'), 'one\n'); fs.writeFileSync(path.join(dir, '.env'), 'OLD=1\n');
  git('add', '-A'); git('commit', '-qm', 'x');
  return { dir, git };
}
const HOLDS = 'Line 2 sends it off.\nverdict: bug - the caller gets a promise', NOT = 'Line 9 is never reached.\n« verdict: fine »';
// walk = what the reader names, check = what the second look says to each of its hints
async function go(argv, { cwd, stdin, like = '', same = () => 'verdict: two', walk = named(['src/a.js', 2, 'the result is never awaited'], ['a.js', 9, 'the index runs past the end', 1]), check = (t) => /never awaited$/.test(t) ? HOLDS : NOT, key = 'qk_FAKEtestKEY_0123456789abcdef' } = {}) {
  const was = globalThis.fetch, asked = []; let stdout = '', stderr = '';
  globalThis.fetch = async (_url, o) => { const body = JSON.parse(o.body), text = body.messages[0].content, say = /\nLook for bugs\./.test(text) ? walk : /^Name the|\nName the|Findings about one file/.test(text) ? like : /mistake told twice/.test(text) ? same(text.slice(text.indexOf('\nA. '))) : typeof check === 'function' ? check(text) : check; asked.push(body); return say === null ? new Response('{}', { status: 503 }) : Response.json({ choices: [{ message: { content: say } }], usage: {} }); };
  try { return { code: await run(['review', ...argv], { cwd, stdin, env: { HOME: tmpHome(), PATH: '', LLM_KEY_BASE: 'http://127.0.0.1:9/v1', QUOTUM_API_KEY: key }, stdout: { write: (s) => (stdout += s) }, stderr: { write: (s) => (stderr += s) }, prompt: async () => '' }), stdout, stderr, asked, text: asked.map((b) => b.messages[0].content) }; } finally { globalThis.fetch = was; }
}

test('review shows only what the second look confirms, in its words, and exits 1', async () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, 'src/a.js'), 'one\ntwo\n'); fs.writeFileSync(path.join(dir, 'new.js'), 'three\n');
  const r = await go([], { cwd: dir });
  assert.equal(r.code, 1, r.stderr);
  assert.equal(r.stdout, 'src/a.js:2 - the caller gets a promise\n');
  assert.match(r.stderr, /2 files · \+3 -0/); assert.match(r.stderr, /1 finding · 1 more did not hold against the code/);
  assert.equal(r.asked.length, 3); assert.ok(r.asked.every((b) => b.reasoning_effort === 'none')); assert.deepEqual(r.asked.map((b) => b.response_format?.type), ['json_schema', undefined, undefined]);
  assert.ok(r.text.every((t) => /^ {4}2 \+two$/m.test(t) && /^ {4}1 \+three$/m.test(t) && /^file new\.js$/m.test(t)));
  assert.match(r.text[1], /^src\/a\.js:2: the result is never awaited$/m);
});

test('nothing stands: 0, --json is an array and keeps the first words', async () => {
  const { dir } = repo(); fs.writeFileSync(path.join(dir, 'src/a.js'), 'two\n');
  const none = await go([], { cwd: dir, check: NOT, key: KEY });
  assert.equal(none.code, 0); assert.equal(none.stdout, ''); assert.match(none.stderr, /no findings · 2 more did not hold/);
  assert.equal((await go([], { cwd: dir, walk: named() })).code, 0);
  const r = await go(['--json'], { cwd: dir, check: (t) => /awaited$/.test(t) ? '**verdict: bug** - `gone`' : 'verdict: fine' });
  assert.deepEqual(JSON.parse(r.stdout), [{ file: 'src/a.js', line: 2, text: 'gone', hint: 'the result is never awaited', harm: 3, seenBy: ['officina-deepseek-v4-1-flash-1214-uncensored'] }]);
  assert.equal(r.stderr, '');
});

test('files that hold keys never leave, tracked or new', async () => {
  const { dir } = repo();
  fs.writeFileSync(path.join(dir, '.env'), 'OLD=1\nTOKEN=hush\n'); fs.writeFileSync(path.join(dir, 'server.pem'), 'hush\n');
  const none = await go([], { cwd: dir });
  assert.equal(none.code, 0); assert.equal(none.asked.length, 0); assert.match(none.stderr, /hold keys and are left out/);
  fs.writeFileSync(path.join(dir, 'src/a.js'), 'two\n');
  const r = await go([], { cwd: dir });
  assert.equal(r.asked.length, 3); assert.ok(r.text.every((t) => !/hush/.test(t))); assert.match(r.stderr, /1 with keys left out/);
});

test('review reads a branch or a diff from a pipe, and says what is wrong before it asks for a key', async () => {
  const { dir, git } = repo();
  git('checkout', '-qb', 'work'); fs.writeFileSync(path.join(dir, 'src/a.js'), 'one\ntwo\n'); git('commit', '-qam', 'y');
  assert.equal((await go(['main'], { cwd: dir })).code, 1);
  const diff = execFileSync('git', ['diff', 'main...HEAD'], { cwd: dir }).toString();
  const piped = await go(['-'], { cwd: tmpHome(), stdin: Readable.from([diff]) });
  assert.equal(piped.code, 1); assert.match(piped.stderr, /1 file · \+1 -0/);
  for (const [argv, cwd, code, says] of [[[], dir, 0, /no change/], [['nowhere'], dir, 2, /git does not know nowhere/], [[], tmpHome(), 2, /not a git repository/]]) { const r = await go(argv, { cwd, key: '' }); assert.equal(r.code, code); assert.match(r.stderr, says); assert.equal(r.asked.length, 0); }
});

test('nobody answers, or nobody checks: 2', async () => {
  const { dir } = repo(); fs.writeFileSync(path.join(dir, 'src/a.js'), 'two\n');
  const r = await go([], { cwd: dir, walk: null });
  assert.equal(r.code, 2); assert.match(r.stderr, /deepseek v4\.1 flash · fail · 503/); assert.equal(r.asked.length, 1);
  assert.equal((await go([], { cwd: dir, check: null })).code, 2);
  assert.equal((await go([], { cwd: dir, check: 'Line 2 is odd.' })).code, 2);
  const half = await go([], { cwd: dir, check: (t) => /awaited$/.test(t) ? HOLDS : null });
  assert.equal(half.code, 1); assert.match(half.stderr, /1 finding · 1 not checked/);
});

test('--models: every reader names hints, the same place is one claim, deepseek checks', async () => {
  const { dir } = repo(); fs.writeFileSync(path.join(dir, 'src/a.js'), 'two\n');
  const r = await go(['--models', 'officina-qwen4-35b-a3b-uncensored,officina-deepseek-v4-1-flash-1214-uncensored'], { cwd: dir });
  assert.equal(r.code, 1); assert.equal(r.asked.length, 4); assert.ok(r.asked.slice(2).every((b) => /deepseek/.test(b.model)));
});

test('one mistake said twice is one finding, the other place is named with it', async () => {
  const { dir } = repo(); fs.writeFileSync(path.join(dir, 'src/a.js'), 'two\n'); fs.writeFileSync(path.join(dir, 'new.js'), 'three\n');
  const few = [['src/a.js', 2, 'a lost answer charges the customer twice'], ['src/a.js', 4, 'the loop bills them again on a timeout'], ['src/a.js', 9, 'after four tries nobody hears of it'], ['new.js', 1, 'a second file with its own bug']], walk = named(...few), check = (t) => `verdict: bug - ${t.split(': ').at(-1)}`;
  const lines = (r) => r.stdout.trim().split('\n').map((l) => l.split(' - ')[0]).sort(), pairs = (r) => r.text.filter((t) => /told twice/.test(t)).map((t) => [...t.matchAll(/^[AB]\. (\S+:\d+): /gm)].map((m) => m[1]).join(' ')).sort();
  const twice = (t) => /charges the customer twice/.test(t) && /bills them again/.test(t) ? 'Could be « verdict: two », but no.\n**verdict: same**' : 'verdict: same? no.\n« verdict: two »';
  const r = await go([], { cwd: dir, walk, check, same: twice });
  assert.deepEqual(pairs(r), ['src/a.js:2 src/a.js:4', 'src/a.js:2 src/a.js:9', 'src/a.js:4 src/a.js:9'], 'three in a file: every pair is held against the code, two files are never compared');
  assert.ok(r.text.filter((t) => /told twice/.test(t)).every((t) => /^file src\/a\.js$/m.test(t) && /^ {4}1 \+two$/m.test(t)));
  assert.equal(r.stdout.split('\n').find((l) => l.includes(':2 ')), 'src/a.js:2 - a lost answer charges the customer twice · also line 4');
  assert.deepEqual(lines(r), ['new.js:1', 'src/a.js:2', 'src/a.js:9']); assert.match(r.stderr, /3 findings/);
  assert.deepEqual(JSON.parse((await go(['--json'], { cwd: dir, walk, check, same: twice })).stdout).find((f) => f.also), { file: 'src/a.js', line: 2, text: 'a lost answer charges the customer twice', hint: 'a lost answer charges the customer twice', harm: 3, also: [4], seenBy: ['officina-deepseek-v4-1-flash-1214-uncensored'] });
  for (const say of ['', null, 'the same, I think', 'verdict: two']) assert.equal(lines(await go([], { cwd: dir, walk, check, same: () => say })).length, 4, String(say));
  assert.deepEqual(lines(await go([], { cwd: dir, walk, check, same: () => 'verdict: same' })), ['new.js:1', 'src/a.js:2'], 'a chain ends at its first');
  const said = [], seen = readable('--- a/x.js\n+++ b/x.js\n@@ -1 +1,2 @@\n+one\n+two\n'), told = await read({ seen, models: [{ id: 'a' }], tell: (i, state, text) => { if (i) said.push([state, text]); }, ask: async (_m, text) => ({ text: /\nLook for bugs\./.test(text) ? named(['x.js', 1, 'it is sent too early'], ['x.js', 2, 'it goes out before the time']) : /told twice/.test(text) ? 'verdict: same' : 'verdict: bug - early' }) });
  assert.deepEqual(told.held.map((f) => [f.line, f.also, 'p' in f]), [[1, [2], false]]); assert.deepEqual(said.at(-2), ['on', 'looking for what was said twice']); assert.deepEqual(said.at(-1), ['done', '2 of 2 hints stand · 1 said twice']);
  assert.equal((await go([], { cwd: dir, walk: named(['src/a.js', 2, 'one alone in its file'], ['new.js', 1, 'another alone in its file']), check })).asked.length, 3, 'one finding a file asks nothing more');
});

test('many findings in a file: only the likeliest pairs are held against the code, a free key asks for three at most', async () => {
  const { dir } = repo(); fs.writeFileSync(path.join(dir, 'src/a.js'), 'two\n');
  const walk = named(...[1, 12, 23, 34, 45].map((n) => ['src/a.js', n, `the mistake at place ${n}`])), check = (t) => `verdict: bug - ${t.split(': ').at(-1)}`, like = '2=1\n5=5\n9=1\n4=3\n1=2\n5=1\n4=2\n3=2';
  const r = await go([], { cwd: dir, walk, check, like }), rank = r.text.filter((t) => /Findings about one file/.test(t)), held = r.text.filter((t) => /told twice/.test(t)).map((t) => [...t.matchAll(/^[AB]\. \S+:(\d+): /gm)].map((m) => +m[1]).join(' '));
  assert.equal(rank.length, 1); assert.match(rank[0], /^2\. the mistake at place 12 \(line 12\)$/m);
  assert.deepEqual(held, ['1 12', '23 34', '1 45', '12 34'], 'four, none twice, none with itself, none that is not there');
  const free = await go([], { cwd: dir, walk, check, like, key: KEY });
  assert.equal(free.text.filter((t) => /told twice/.test(t)).length, 3);
  for (const none of ['', null, 'none', 'no idea']) assert.equal((await go([], { cwd: dir, walk, check, like: none })).stdout.trim().split('\n').length, 5, String(none));
});

test('the last verdict counts, a rambling answer is asked for once more and never shown', async () => {
  const { dir } = repo(); fs.writeFileSync(path.join(dir, 'src/a.js'), 'two\n');
  const walk = named(['src/a.js', 2, 'the result is never awaited']), one = (check) => go([], { cwd: dir, walk, check });
  assert.equal((await one('First I thought verdict: bug - it is lost.\nBut line 3 waits for it.\nverdict: fine')).code, 0);
  assert.equal((await one('verdict: fine or bug? Line 2 drops it.\n« verdict: bug - the caller goes on too early »')).stdout, 'src/a.js:2 - the caller goes on too early\n');
  assert.equal((await one(`verdict: bug - But wait, does it really? ${'Let me check the line again. '.repeat(20)}`)).stdout, 'src/a.js:2 - the result is never awaited\n');
  let n = 0; const again = await one(() => n++ ? HOLDS : 'Let me look at it from the start.');
  assert.equal(again.stdout, 'src/a.js:2 - the caller gets a promise\n'); assert.equal(again.asked.length, 3); assert.ok(again.asked.slice(1).every((b) => b.max_tokens === 1000));
  assert.equal((await one('Let me look at it from the start.')).code, 2);
  assert.equal((await one(null)).asked.length, 2, 'no answer at all is not asked for again');
});

test('a long file is cut between lines and the numbers go on', () => {
  const diff = `diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -0,0 +1,300 @@\n${Array.from({ length: 300 }, (_, i) => `+line ${i + 1}`).join('\n')}\n`, all = parts(diff, 2000);
  assert.ok(all.length > 2 && all.every((p) => p.startsWith('file x.js\n') && p.length <= 2100));
  assert.equal(all.join('').match(/^ +\d+ \+line \d+$/gm).filter((l) => { const [, n, m] = /(\d+) \+line (\d+)/.exec(l); return n === m; }).length, 300);
});

test('hints come through broken json, a list of lines and a shortened name', () => {
  const files = ['lib/a.js', 'lib/b.js'];
  assert.deepEqual(hints('{"findings":[{"file":"a.js","line":3,"text":"it never ends","harm":3},{"file":"b.js","li', files), [{ file: 'lib/a.js', line: 3, text: 'it never ends', harm: 3 }]);
  assert.deepEqual(hints(JSON.stringify({ findings: [{ file: './lib/a.js', line: 3, text: "it never ends.'},{", harm: 2 }] }), files), [{ file: 'lib/a.js', line: 3, text: 'it never ends.', harm: 2 }]);
  assert.deepEqual(hints('- `lib/b.js:7` - the file stays open', files), [{ file: 'lib/b.js', line: 7, text: 'the file stays open', harm: 1 }]);
  assert.deepEqual(hints('{"findings":[{"file":"other.js","line":3,"text":"it never ends","harm":3}]}', files), []);
});

test('a deleted and a renamed file keep their names', () => {
  const r = readable('diff --git a/x.js b/x.js\ndeleted file mode 100644\n--- a/x.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\ndiff --git a/old.js b/new.js\nsimilarity index 100%\nrename from old.js\nrename to new.js\n');
  assert.deepEqual([r.files, r.plus, r.minus], [['x.js', 'new.js'], 0, 1]);
});

test('a key in the change is seen by its name only, and every line keeps its number', () => {
  const key = 'gh' + 'p_' + 'a1B2c3D4e5F6'.repeat(3), row = 'Mi' + 'a1B2c3D4'.repeat(7), head = '-----BEGIN ' + 'PRIVATE KEY-----', end = '-----END ' + 'PRIVATE KEY-----';
  const r = readable(`diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,9 @@\n one\n+const t = '${key}';\n+API_KEY=blue-otter-lamp\n+${head}\n+${row}\n+${row}\n+${end}\n+last\n`);
  const shown = parts(r.diff).join('\n');
  for (const text of [key, row, 'blue-otter-lamp']) assert.ok(!shown.includes(text), text);
  assert.match(shown, /HIDDEN_github_token_\w{6}/);
  assert.match(shown, /HIDDEN_api_key_\w{6}/);
  assert.match(shown, /^\s*8\b.*last$/m);
  assert.deepEqual([r.plus, r.files], [7, ['a.js']]);
  assert.match(readable('--- a/x\n+++ b/x\n@@ -1 +1 @@\n+secret-word\n', (text) => text.replace('secret-word', 'NAME')).diff, /^\+NAME$/m);
});
