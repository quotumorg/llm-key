import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KEY, tmpHome, okServer, cli } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';
import { stripJsonComments } from '../lib/opencode.mjs';

let s;
before(async () => { s = await okServer(); });
after(async () => { await s.close(); });

const cfgPath = (home) => path.join(home, '.config/opencode/opencode.json');
const authPath = (home) => path.join(home, '.local/share/opencode/auth.json');

function seed(home, cfg, auth) {
  fs.mkdirSync(path.dirname(cfgPath(home)), { recursive: true });
  if (cfg) fs.writeFileSync(cfgPath(home), JSON.stringify(cfg, null, 2));
  if (auth) {
    fs.mkdirSync(path.dirname(authPath(home)), { recursive: true });
    fs.writeFileSync(authPath(home), JSON.stringify(auth));
  }
}

test('merge keeps unrelated keys, keeps existing model, writes .bak and 0600 auth', async () => {
  const home = tmpHome();
  const orig = { theme: 'dark', model: 'anthropic/x', provider: { other: { npm: 'x' } } };
  seed(home, orig, { openai: { type: 'api', key: 'other' } });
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
  assert.deepEqual(auth.openai, { type: 'api', key: 'other' });
  assert.deepEqual(auth.quotum, { type: 'api', key: KEY });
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
  assert.ok(fs.existsSync(path.join(xd, 'opencode/auth.json')));
});

test('jsonc with comments is edited when it parses', async () => {
  const home = tmpHome();
  const dir = path.dirname(cfgPath(home));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'opencode.jsonc'), '{\n  // c\n  "$schema": "https://opencode.ai/config.json", /* x */ "theme": "a"\n}\n');
  await cli([], { home, base: s.base });
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'opencode.jsonc'), 'utf8'));
  assert.equal(cfg.theme, 'a');
  assert.ok(cfg.provider.quotum);
  assert.ok(!fs.existsSync(cfgPath(home)));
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
