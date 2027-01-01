import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KEY, tmpHome, okServer, cli } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';
import { MODELS } from '../lib/models.mjs';
import { stripJsonComments } from '../lib/opencode.mjs';

let s;
before(async () => { s = await okServer(); });
after(async () => { await s.close(); });

const cfgPath = (home) => path.join(home, '.config/opencode/opencode.json');
const authPath = (home) => path.join(home, '.local/share/opencode/auth.json');

const keyPath = (home) => path.join(home, '.local/share/opencode/quotum.key');

function seed(home, cfg, auth) {
  fs.mkdirSync(path.dirname(cfgPath(home)), { recursive: true });
  if (cfg) fs.writeFileSync(cfgPath(home), JSON.stringify(cfg, null, 2));
  if (auth) {
    fs.mkdirSync(path.dirname(authPath(home)), { recursive: true });
    fs.writeFileSync(authPath(home), JSON.stringify(auth));
  }
}

test('merge keeps unrelated keys, keeps existing model, writes .bak, the key goes from auth.json to a file of its own', async () => {
  const home = tmpHome();
  const orig = { theme: 'dark', model: 'anthropic/x', provider: { other: { npm: 'x' } } };
  seed(home, orig, { openai: { type: 'api', key: 'other' }, quotum: { type: 'api', key: 'qf_old_key_of_before' } });
  const r = await cli([], { home, base: s.base });
  assert.equal(r.code, 0, r.stderr);
  const cfg = JSON.parse(fs.readFileSync(cfgPath(home), 'utf8'));
  assert.equal(cfg.theme, 'dark');
  assert.equal(cfg.model, 'anthropic/x');
  assert.deepEqual(cfg.provider.other, { npm: 'x' });
  assert.equal(cfg.$schema, 'https://opencode.ai/config.json');
  assert.equal(cfg.provider.quotum.npm, '@ai-sdk/openai-compatible');
  assert.equal(cfg.provider.quotum.options.baseURL, s.base);
  assert.equal(cfg.provider.quotum.options.headers['X-Title'], 'llm-key opencode');
  assert.deepEqual(cfg.provider.quotum.models[MODEL].limit, { context: 262144, output: 32768 });
  assert.match(r.stdout, /opencode default model kept: anthropic\/x; use --default to switch/);
  assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath(home) + '.bak', 'utf8')), orig);
  const auth = JSON.parse(fs.readFileSync(authPath(home), 'utf8'));
  assert.deepEqual(auth, { openai: { type: 'api', key: 'other' } });
  assert.match(r.stdout, /run `opencode auth logout quotum` once/);
  assert.equal(fs.statSync(authPath(home)).mode & 0o777, 0o600);
  assert.ok(fs.existsSync(authPath(home) + '.bak'));
  assert.match(r.stdout, /opencode · wrote /);
  assert.match(r.stdout, new RegExp(`run: opencode   \\(model quotum/${MODEL}\\)`));
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
});

test('model set when absent', async () => {
  const home = tmpHome();
  seed(home, { theme: 'x' });
  await cli([], { home, base: s.base });
  assert.equal(JSON.parse(fs.readFileSync(cfgPath(home), 'utf8')).model, `quotum/${MODEL}`);
});

test('a run keeps what the person added to our models and to an own fast agent, and names the window of every model', async () => {
  const home = tmpHome(), { id, name } = MODELS[2], permission = { bash: 'deny' };
  seed(home, { provider: { quotum: { models: { [id]: { options: { temperature: 0.2 }, limit: { context: 30000, output: 4096 } }, mine: { name: 'mine' } } } }, agent: { fast: { prompt: 'p', permission } } });
  await cli(['--subagent'], { home, base: s.base });
  const cfg = JSON.parse(fs.readFileSync(cfgPath(home), 'utf8')), { models } = cfg.provider.quotum;
  assert.deepEqual(models[id], { options: { temperature: 0.2 }, name, limit: { context: 30000, output: 4096 } });
  assert.deepEqual(models.mine, { name: 'mine' });
  assert.deepEqual(MODELS.map((m) => models[m.id].limit), [[262144, 32768], [131072, 8192], [30000, 4096]].map(([context, output]) => ({ context, output })));
  const { prompt, model, permission: kept } = cfg.agent.fast;
  assert.deepEqual([prompt, model, kept], ['p', `quotum/${MODEL}`, permission]);
});

test('--default switches model, second run writes .bak.<ts>', async () => {
  const home = tmpHome();
  seed(home, { model: 'anthropic/x' });
  await cli(['--default'], { home, base: s.base });
  assert.equal(JSON.parse(fs.readFileSync(cfgPath(home), 'utf8')).model, `quotum/${MODEL}`);
  fs.writeFileSync(cfgPath(home), JSON.stringify({ model: 'y' }));
  await cli(['--default'], { home, base: s.base });
  const baks = fs.readdirSync(path.dirname(cfgPath(home))).filter((f) => /^opencode\.json\.bak\.\d+$/.test(f));
  assert.equal(baks.length, 1);
});

test('XDG dirs are honored', async () => {
  const home = tmpHome();
  const xc = path.join(home, 'xc'), xd = path.join(home, 'xd');
  fs.mkdirSync(path.join(xc, 'opencode'), { recursive: true });
  await cli([], { home, base: s.base, env: { XDG_CONFIG_HOME: xc, XDG_DATA_HOME: xd } });
  assert.ok(fs.existsSync(path.join(xc, 'opencode/opencode.json')));
  assert.ok(fs.existsSync(path.join(xd, 'opencode/quotum.key')));
});

test('a write that fails halfway puts the old file back, names file and reason, and the rest is still set', async (t) => {
  const home = tmpHome(), write = fs.writeFileSync;
  seed(home, { model: 'a/b' });
  const before = fs.readFileSync(cfgPath(home), 'utf8');
  t.mock.method(fs, 'writeFileSync', (file, text, ...rest) => {
    if (file !== cfgPath(home)) return write(file, text, ...rest);
    write(file, text.slice(0, 20));
    throw Object.assign(new Error('x'), { code: 'ENOSPC' });
  });
  const r = await cli([], { home, base: s.base });
  assert.equal(r.code, 1);
  assert.equal(fs.readFileSync(cfgPath(home), 'utf8'), before);
  assert.ok(r.stderr.includes(`opencode · could not write ${cfgPath(home)} · the disk is full · your old file is in ${cfgPath(home)}.bak\n`));
  assert.ok(r.stderr.endsWith('not finished · opencode · fix what is named above, then run the same command again\n'));
  assert.equal(fs.readFileSync(keyPath(home), 'utf8'), KEY);
  assert.match(r.stdout, /hermes · wrote /);
  assert.ok(!r.stdout.includes('run: '));
});

test('a folder or a broken file in place of a config ends in exit 1, the other tool is set', async () => {
  for (const [make, message] of [
    [(file) => fs.mkdirSync(file, { recursive: true }), /opencode · could not read \S+opencode\.json · it is a folder/],
    [(file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{ broken'); }, /not finished · opencode/],
  ]) {
    const home = tmpHome();
    make(cfgPath(home));
    const r = await cli([], { home, base: s.base });
    assert.equal(r.code, 1);
    assert.match(r.stderr, message);
    assert.ok(!r.stdout.includes('run: '));
    assert.ok(fs.readFileSync(path.join(home, '.hermes/.env'), 'utf8').includes(KEY));
  }
});

test('a link to a folder that is not there stays, and a file filled in by hand does not fail every run', async () => {
  const home = tmpHome();
  fs.mkdirSync(path.dirname(cfgPath(home)), { recursive: true });
  fs.symlinkSync(path.join(home, 'away/opencode.json'), cfgPath(home));
  const r = await cli([], { home, base: s.base });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(`opencode · could not write ${cfgPath(home)} · its folder is missing\n`), r.stderr);
  assert.ok(fs.lstatSync(cfgPath(home)).isSymbolicLink());
  fs.unlinkSync(cfgPath(home));
  fs.writeFileSync(cfgPath(home), '{ "provider": { "quotum": { "npm": "x" } }, }');
  const hand = await cli([], { home, base: s.base });
  assert.deepEqual([hand.code, hand.stderr], [0, '']);
  assert.match(hand.stdout, /could not parse/);
});

test('a file that is left alone is not called already set', async () => {
  const home = tmpHome();
  for (const [file, text] of [[cfgPath(home), '{ broken'], [path.join(home, '.aider.conf.yml'), 'read: "*.md"\n'], [path.join(home, '.continue/config.yaml'), 'models: [{name: keep}]\n']]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  await cli(['--aider', '--continue'], { home, base: s.base });
  const again = await cli(['--aider', '--continue'], { home, base: s.base });
  assert.deepEqual(again.stdout.match(/\w+ · already set/g), ['hermes · already set']);
});

test('every run names the backup it made', async () => {
  const home = tmpHome();
  seed(home, { model: 'a/b' });
  assert.ok((await cli([], { home, base: s.base })).stdout.includes(`opencode · backup · ${cfgPath(home)}.bak\n`));
  assert.match((await cli(['--default'], { home, base: s.base })).stdout, /opencode · backup · \S+opencode\.json\.bak\.\d+\n/);
});

test('jsonc with comments is edited when it parses', async () => {
  const home = tmpHome();
  const dir = path.dirname(cfgPath(home));
  fs.mkdirSync(dir, { recursive: true });
  const src = '{\n  // c\n  "$schema": "https://opencode.ai/config.json", /* x */ "theme": "a" // last\n  // "model": "a/b"\n}\n';
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), src);
  await cli([], { home, base: s.base });
  const text = fs.readFileSync(path.join(dir, 'opencode.jsonc'), 'utf8');
  assert.ok(text.startsWith('{\n  "provider": {\n    "quotum": {\n      "npm": '), text);
  assert.ok(text.endsWith(`\n    }\n  },\n  "model": "quotum/${MODEL}",${src.slice(1)}`), text);
  const cfg = JSON.parse(stripJsonComments(text));
  assert.equal(cfg.theme, 'a');
  assert.ok(cfg.provider.quotum);
  assert.ok(!fs.existsSync(cfgPath(home)));
});

test('comments and an own layout stay in opencode.json, only our keys change, a second run changes nothing', async () => {
  const home = tmpHome();
  const src = '{\r\n\t"model": "a/b", // mine\r\n\t"provider": { // work\r\n\t\t"other": { "npm": "x" } /* keep */\r\n\t},\r\n\t"agent": {},\r\n\t"list": [1, 2]\r\n}\r\n';
  const file = cfgPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, src);
  await cli(['--default', '--subagent'], { home, base: s.base });
  const text = fs.readFileSync(file, 'utf8'), want = `quotum/${MODEL}`;
  assert.ok(text.startsWith(`{\r\n\t"$schema": "https://opencode.ai/config.json",\r\n\t"model": "${want}", // mine\r\n\t"provider": { // work\r\n\t\t"quotum": {\r\n\t\t\t"npm": `), text);
  assert.ok(text.includes('\r\n\t\t},\r\n\t\t"other": { "npm": "x" } /* keep */\r\n\t},\r\n\t"agent": {\r\n\t\t"fast": {\r\n\t\t\t"mode": "subagent",'), text);
  assert.ok(text.endsWith('\r\n\t\t}\r\n\t},\r\n\t"list": [1, 2]\r\n}\r\n'), text);
  assert.deepEqual(Object.keys(JSON.parse(stripJsonComments(text)).provider), ['quotum', 'other']);
  const again = await cli(['--default', '--subagent'], { home, base: s.base });
  assert.match(again.stdout, /opencode · already set/);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
});

test('unparseable jsonc is left alone and block is printed', async () => {
  const home = tmpHome();
  const dir = path.dirname(cfgPath(home));
  fs.mkdirSync(dir, { recursive: true });
  const src = '{ "theme": "a", }\n';
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), src);
  const r = await cli([], { home, base: s.base });
  assert.equal(fs.readFileSync(path.join(dir, 'opencode.jsonc'), 'utf8'), src);
  assert.match(r.stdout, /paste this/);
  assert.ok(fs.existsSync(authPath(home)));
});

test('stripJsonComments keeps // inside strings', () => {
  assert.deepEqual(JSON.parse(stripJsonComments('{"a":"http://x" // c\n}')), { a: 'http://x' });
});

// opencode 2 takes auth.json over only on its first start and then prefers that key, so the config itself has to lead to the key
test('the config leads to the key in a file of its own, a new key reaches it, auth.json is not made', async () => {
  const home = tmpHome(), next = `${KEY}2`;
  await cli([], { home, base: s.base });
  const text = fs.readFileSync(cfgPath(home), 'utf8');
  assert.equal(JSON.parse(text).provider.quotum.options.apiKey, '{file:~/.local/share/opencode/quotum.key}');
  assert.ok(!text.includes(KEY));
  assert.equal(fs.readFileSync(keyPath(home), 'utf8'), KEY);
  assert.equal(fs.statSync(keyPath(home)).mode & 0o777, 0o600);
  assert.ok(!fs.existsSync(authPath(home)));
  assert.match((await cli([], { home, base: s.base })).stdout, /opencode · already set/);
  await cli([], { home, base: s.base, env: { QUOTUM_API_KEY: next } });
  assert.equal(fs.readFileSync(keyPath(home), 'utf8'), next);
  assert.equal(fs.readFileSync(cfgPath(home), 'utf8'), text);
});

test('a data folder outside home is named in full', async () => {
  const home = tmpHome(), xd = path.join(tmpHome(), 'xd');
  await cli([], { home, base: s.base, env: { XDG_DATA_HOME: xd } });
  assert.equal(JSON.parse(fs.readFileSync(cfgPath(home), 'utf8')).provider.quotum.options.apiKey, `{file:${xd}/opencode/quotum.key}`);
  assert.equal(fs.readFileSync(path.join(xd, 'opencode/quotum.key'), 'utf8'), KEY);
});

test('an own apiKey under provider.quotum stays, and the run says so', async () => {
  const home = tmpHome();
  seed(home, { provider: { quotum: { options: { apiKey: '{env:MINE}', timeout: 5 } } } });
  const r = await cli([], { home, base: s.base }), { options } = JSON.parse(fs.readFileSync(cfgPath(home), 'utf8')).provider.quotum;
  assert.deepEqual([options.apiKey, options.timeout], ['{env:MINE}', 5]);
  assert.match(r.stdout, /opencode · your own apiKey under provider\.quotum is kept/);
});

test('without the key file the config is not pointed at it', async () => {
  const home = tmpHome(), orig = { model: 'a/b' };
  seed(home, orig);
  fs.mkdirSync(keyPath(home), { recursive: true });
  const r = await cli([], { home, base: s.base });
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath(home), 'utf8')), orig);
  assert.match(r.stderr, /could not read \S+quotum\.key · it is a folder/);
});

test('a key file that cannot be written leaves the config as it was', async (t) => {
  const home = tmpHome(), write = fs.writeFileSync, orig = { model: 'a/b' };
  seed(home, orig);
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (file !== keyPath(home)) return write(file, ...rest);
    throw Object.assign(new Error('x'), { code: 'ENOSPC' });
  });
  const r = await cli([], { home, base: s.base });
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath(home), 'utf8')), orig);
  assert.match(r.stderr, /could not write \S+quotum\.key · the disk is full/);
  assert.match(r.stderr, /opencode\.json · left as it was, it needs the file above/);
});

test('a dry run never shows an old or a new key of the key file', async () => {
  const home = tmpHome();
  seed(home, null, {});
  fs.writeFileSync(keyPath(home), 'qf_old_key_of_before');
  const r = await cli(['--dry-run'], { home, base: s.base });
  assert.ok(!r.stdout.includes('qf_old_key_of_before') && !r.stdout.includes(KEY));
  assert.match(r.stdout, /quotum\.key\n\+ <key>\n/);
  assert.equal(fs.readFileSync(keyPath(home), 'utf8'), 'qf_old_key_of_before');
});

test('a config that has quotum in the format of opencode 2 keeps it, own settings stay', async () => {
  const home = tmpHome(), { id } = MODELS[0], variants = [{ id: 'no-thinking', body: { reasoning_effort: 'none' } }];
  seed(home, { providers: { quotum: { name: 'mine', env: ['QUOTUM_API_KEY'], package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: 'https://old/v1', x: 1 }, models: { [id]: { variants } } } }, agents: { compaction: { model: 'a/b' } } });
  await cli(['--subagent'], { home, base: s.base });
  const text = fs.readFileSync(cfgPath(home), 'utf8'), cfg = JSON.parse(text), { quotum } = cfg.providers;
  assert.deepEqual([cfg.provider, cfg.agent, cfg.agents.compaction.model, cfg.agents.fast.mode], [undefined, undefined, 'a/b', 'subagent']);
  assert.deepEqual(quotum.settings, { baseURL: s.base, x: 1, apiKey: '{file:~/.local/share/opencode/quotum.key}' });
  assert.deepEqual([quotum.name, quotum.npm, quotum.options, quotum.headers['X-Title']], ['mine', undefined, undefined, 'llm-key opencode']);
  assert.deepEqual(quotum.models[id].variants, variants);
  assert.match((await cli(['--subagent'], { home, base: s.base })).stdout, /opencode · already set/);
});

test('a config that was not written keeps the key in auth.json, one that cannot be read gets the new key there', async (t) => {
  const home = tmpHome(), write = fs.writeFileSync, old = { quotum: { type: 'api', key: 'qf_old_key_of_before' } }, auth = () => JSON.parse(fs.readFileSync(authPath(home), 'utf8'));
  seed(home, { model: 'a/b' }, old);
  const mock = t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (file !== cfgPath(home)) return write(file, ...rest);
    throw Object.assign(new Error('x'), { code: 'ENOSPC' });
  });
  assert.equal((await cli([], { home, base: s.base })).code, 1);
  assert.deepEqual(auth(), old);
  mock.mock.restore();
  fs.writeFileSync(cfgPath(home), '{ "provider": { "quotum": { "npm": "x" } }, }');
  await cli([], { home, base: s.base });
  assert.equal(auth().quotum.key, KEY);
});
