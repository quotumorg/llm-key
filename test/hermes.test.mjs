import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KEY, tmpHome, okServer, cli, listFiles } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';
import { MODELS } from '../lib/models.mjs';
import { planHermes } from '../lib/hermes.mjs';

let s;
before(async () => { s = await okServer(); });
after(async () => { await s.close(); });

function seed(home, files) {
  const dir = path.join(home, '.hermes');
  fs.mkdirSync(dir, { recursive: true });
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), c);
  return dir;
}
const read = (dir, n) => fs.readFileSync(path.join(dir, n), 'utf8');
const block = (base) => `  quotum:\n    api: ${base}\n    key_env: QUOTUM_API_KEY\n    transport: chat_completions\n    default_model: ${MODEL}\n    models:\n` + MODELS.map(({ id, name }) => `      - id: ${JSON.stringify(id)}\n        name: ${JSON.stringify(name)}\n`).join('');

test('insert into existing providers, model block appended when absent', async () => {
  const home = tmpHome();
  const src = 'agent:\n  max_turns: 9\nproviders:\n  local:\n    api: http://localhost:8080/v1\ndisplay:\n  x: 1\n';
  const dir = seed(home, { 'config.yaml': src });
  const r = await cli([], { home, base: s.base });
  assert.equal(r.code, 0, r.stderr);
  const out = read(dir, 'config.yaml');
  assert.equal(out, 'agent:\n  max_turns: 9\nproviders:\n' + block(s.base) + '  local:\n    api: http://localhost:8080/v1\ndisplay:\n  x: 1\n' + `model:\n  provider: quotum\n  default: ${MODEL}\n`);
  assert.equal(read(dir, 'config.yaml.bak'), src);
  assert.match(r.stdout, /hermes · wrote /);
  assert.match(r.stdout, /run: hermes/);
});

test('inline providers: {} is replaced', async () => {
  const home = tmpHome();
  const dir = seed(home, { 'config.yaml': 'providers: {}\nmodel:\n  provider: quotum\n  default: ' + MODEL + '\n' });
  await cli([], { home, base: s.base });
  assert.equal(read(dir, 'config.yaml'), 'providers:\n' + block(s.base) + 'model:\n  provider: quotum\n  default: ' + MODEL + '\n');
});

test('inline providers: [] is replaced', async () => {
  const home = tmpHome();
  const dir = seed(home, { 'config.yaml': 'providers: []\n' });
  await cli([], { home, base: s.base });
  assert.ok(read(dir, 'config.yaml').startsWith('providers:\n' + block(s.base)));
});

test('no providers block appends one', async () => {
  const home = tmpHome();
  const dir = seed(home, { 'config.yaml': 'agent:\n  max_turns: 9\n' });
  await cli([], { home, base: s.base });
  assert.equal(read(dir, 'config.yaml'), 'agent:\n  max_turns: 9\nproviders:\n' + block(s.base) + `model:\n  provider: quotum\n  default: ${MODEL}\n`);
});

test('missing config.yaml is created with both blocks', async () => {
  const home = tmpHome();
  const dir = seed(home, {});
  await cli([], { home, base: s.base });
  assert.equal(read(dir, 'config.yaml'), 'providers:\n' + block(s.base) + `model:\n  provider: quotum\n  default: ${MODEL}\n`);
  assert.ok(!fs.existsSync(path.join(dir, 'config.yaml.bak')));
});

test('existing quotum provider is left untouched', async () => {
  const home = tmpHome();
  const src = 'providers:\n  quotum:\n    api: https://custom/v1\n  local:\n    api: http://l\nmodel:\n  provider: quotum\n  default: ' + MODEL + '\n';
  const dir = seed(home, { 'config.yaml': src });
  const r = await cli([], { home, base: s.base });
  assert.equal(read(dir, 'config.yaml'), src);
  assert.match(r.stdout, /hermes already has a quotum provider, left as is/);
});

test('model block kept without --default, switched with it', async () => {
  const home = tmpHome();
  const src = 'model:\n  provider: openrouter\n  default: anthropic/x\n  base_url: https://keep\nproviders:\n  quotum:\n    api: x\n';
  const dir = seed(home, { 'config.yaml': src });
  const r = await cli([], { home, base: s.base });
  assert.equal(read(dir, 'config.yaml'), src);
  assert.match(r.stdout, /hermes default model kept: openrouter\/anthropic\/x; use --default to switch/);
  await cli(['--default'], { home, base: s.base });
  assert.equal(read(dir, 'config.yaml'), `model:\n  provider: quotum\n  default: ${MODEL}\n  base_url: https://keep\nproviders:\n  quotum:\n    api: x\n`);
});

test('yaml the line editor does not cover is left alone and the block to merge is printed', async () => {
  for (const [args, src] of [
    [[], 'providers: {local: {api: "http://l/v1"}}\n'],
    [[], 'providers:\n- name: local\n'],
    [[], '"providers":\n  local:\n    api: http://l/v1\n'],
    [[], '{"providers": {"local": {"api": "http://l/v1"}}}\n'],
    [[], 'agent:\n  x: 1\n...\n'],
    [['--default'], 'model: {provider: a, default: b, base_url: "http://l/v1"}\n'],
    [['--default'], 'model:\n  default: >-\n    long\n  provider: a\n'],
    [['--default'], 'model:\n  extra: {\n    x: 1\n}\n  provider: a\n'],
    [[], '\ufeffproviders:\n  local:\n    api: http://l/v1\n'],
    [['--subagent'], 'delegation: {\n  max_iterations: 7\n}\n'],
  ]) {
    const home = tmpHome();
    const dir = seed(home, { 'config.yaml': src });
    const r = await cli(args, { home, base: s.base });
    assert.equal(read(dir, 'config.yaml'), src);
    assert.ok(r.stdout.includes(`config.yaml is yaml this command does not edit, not touched; merge this into it:\nproviders:\n${block(s.base)}`));
    assert.equal(r.stdout.includes('\nmodel:\n  provider: quotum\n'), args[0] === '--default');
    assert.equal(r.stdout.includes('\ndelegation:\n  provider: quotum\n'), args[0] === '--subagent');
    assert.ok(read(dir, '.env').includes(KEY));
  }
  const home = tmpHome();
  seed(home, { 'config.yaml': '{"providers": {"quotum": {"api": "http://l/v1"}}}\n' });
  const r = await cli([], { home, base: s.base });
  assert.match(r.stdout, /hermes already has a quotum provider, left as is/);
  assert.ok(!r.stdout.includes('merge this'));
});

test('a one-line model, a byte order mark, pasted json, quoted other keys and a colon in a name are still edited', async () => {
  for (const src of [
    'model: {provider: a, "default": b/c}\n',
    'model: my model (local)\n',
    '\ufeffagent:\n  x: 1\nmodel: a\n',
    'mcp_servers: {\n  "x": { "command": "npx" }\n}\nmodel: a\n',
    '"agent": 1\nproviders:\n  ollama:local:\n    api: http://l/v1\nmodel: a\n',
  ]) {
    const home = tmpHome();
    const dir = seed(home, { 'config.yaml': src });
    await cli(['--default'], { home, base: s.base });
    assert.ok(read(dir, 'config.yaml').includes(`model:\n  provider: quotum\n  default: ${MODEL}\n`));
    assert.ok(read(dir, 'config.yaml').includes('providers:\n' + block(s.base)));
  }
});

test('providers: null counts as empty, and a delegation base_url is pointed out', async () => {
  const home = tmpHome();
  const dir = seed(home, { 'config.yaml': 'providers: null\ndelegation:\n  base_url: http://l/v1\n' });
  const r = await cli(['--subagent'], { home, base: s.base });
  assert.ok(read(dir, 'config.yaml').startsWith('providers:\n' + block(s.base) + `delegation:\n  provider: quotum\n  model: ${MODEL}\n  base_url: http://l/v1\n`));
  assert.match(r.stdout, /delegation\.base_url in this file still sends subagents there/);
});

test('.env replace keeps other lines byte for byte, 0600, backup', async () => {
  const home = tmpHome();
  const src = '# keys\nOPENROUTER_API_KEY=abc\r\nQUOTUM_API_KEY=old\nEXTRA= spaced  \n';
  const dir = seed(home, { '.env': src });
  await cli([], { home, base: s.base });
  assert.equal(read(dir, '.env'), `# keys\nOPENROUTER_API_KEY=abc\r\nQUOTUM_API_KEY=${KEY}\nEXTRA= spaced  \n`);
  assert.equal(fs.statSync(path.join(dir, '.env')).mode & 0o777, 0o600);
  assert.equal(read(dir, '.env.bak'), src);
});

test('.env append when key line absent', async () => {
  const home = tmpHome();
  const dir = seed(home, { '.env': 'A=1' });
  await cli([], { home, base: s.base });
  assert.equal(read(dir, '.env'), `A=1\nQUOTUM_API_KEY=${KEY}\n`);
});

test('HERMES_HOME is honored', async () => {
  const home = tmpHome();
  const hh = path.join(home, 'hh');
  fs.mkdirSync(hh);
  await cli([], { home, base: s.base, env: { HERMES_HOME: hh } });
  assert.ok(fs.existsSync(path.join(hh, 'config.yaml')));
});

test('no harness present writes both and says so', async () => {
  const home = tmpHome();
  const r = await cli([], { home, base: s.base });
  assert.match(r.stdout, /opencode not found/); assert.match(r.stdout, /hermes not found/);
  assert.deepEqual(listFiles(home).map((f) => path.relative(home, f)), [
    '.config/opencode/opencode.json', '.hermes/.env', '.hermes/config.yaml', '.local/share/opencode/quotum.key',
  ]);
  assert.equal(fs.statSync(path.join(home, '.local/share/opencode/quotum.key')).mode & 0o777, 0o600);
  assert.ok(!r.stdout.includes(KEY));
});

test('--dry-run writes nothing and shows diffs with <key>', async () => {
  const home = tmpHome();
  seed(home, { 'config.yaml': 'agent:\n  x: 1\n', '.env': 'A=1\n' });
  fs.mkdirSync(path.join(home, '.config/opencode'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config/opencode/opencode.json'), '{"theme":"a"}');
  const beforeFiles = listFiles(home).map((f) => [f, fs.readFileSync(f, 'utf8')]);
  const r = await cli(['--dry-run', '--default'], { home, base: s.base });
  assert.equal(r.code, 0);
  assert.deepEqual(listFiles(home).map((f) => [f, fs.readFileSync(f, 'utf8')]), beforeFiles);
  assert.match(r.stdout, /\+ QUOTUM_API_KEY=<key>/);
  assert.match(r.stdout, /quotum\.key \(new\)\n\+ <key>\n/);
  assert.match(r.stdout, /\+   quotum:/);
  assert.match(r.stdout, /nothing written/);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
});

test('--dry-run prints no other keys, no old quotum key and no unchanged config lines', async () => {
  const home = tmpHome();
  seed(home, { '.env': 'OPENROUTER_API_KEY=other-secret-1\nQUOTUM_API_KEY=old-secret-2\n', 'config.yaml': 'mcp_servers:\n  x:\n    env:\n      TOKEN: other-secret-3\n' });
  const auth = path.join(home, '.local/share/opencode/auth.json');
  fs.mkdirSync(path.dirname(auth), { recursive: true });
  fs.writeFileSync(auth, JSON.stringify({ anthropic: { type: 'oauth', refresh: 'other-secret-4' }, quotum: { type: 'api', key: 'old-secret-5' } }));
  const config = path.join(home, '.config/opencode/opencode.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '{"provider":{"work":{"options":{"apiKey":"other-secret-6","headers":{"Authorization":"Bearer other-secret-7"}}}},"mcp":{"x":{"environment":{"GH_TOKEN":"other-secret-8 \\" x"}}}}');
  for (const args of [['--dry-run'], ['key', 'set', '--all', '--dry-run']]) {
    const r = await cli(args, { home, base: s.base });
    assert.equal(r.code, 0, r.stderr);
    assert.equal((r.stdout + r.stderr).match(/(other|old)-secret-\d/g), null);
    assert.match(r.stdout, /\+ QUOTUM_API_KEY=<key>\n {2}other keys in this file stay and are not shown\n/);
    assert.match(r.stdout, /quotum\.key \(new\)\n\+ <key>\n/);
    assert.match(r.stdout, /the entry "quotum" is taken out\n {2}other keys in this file stay and are not shown\n/);
  }
});

test('no key of another provider is printed, whatever its name and layout', async () => {
  for (const [args, yaml, json] of [
    [[], 'model: {provider: custom, default: x, api_key: other-secret-1}\n', null],
    [['--dry-run', '--subagent', '--default'], 'delegation: {provider: custom, api_key: other-secret-2, note: "other-secret-3"} # other-secret-0\nmodel:\n  provider: custom\n  default: x\n', '{"model":"own/x","mcp":{"x":{"command":["run","--api-key","other-secret-4"],"environment":{"GITHUB_PAT":"other-secret-5","DB":"postgres://me:your-other-secret-6@h/d"}}}}'],
    [['--dry-run', '--subagent'], 'delegation: {api_key: other-secret-7}\n', '{ "mcp": { "x": { "environment": { "GITHUB_PAT": "other-secret-8" } } }, "provider": { "quotum": { "options": { "pat": "other-secret-9" } } } }'],
  ]) {
    const home = tmpHome();
    seed(home, { 'config.yaml': yaml });
    if (json) {
      fs.mkdirSync(path.join(home, '.config/opencode'), { recursive: true });
      fs.writeFileSync(path.join(home, '.config/opencode/opencode.json'), json);
    }
    const r = await cli(args, { home, base: s.base });
    assert.equal((r.stdout + r.stderr).match(/other-secret-\d/g), null, r.stdout);
    if (args.length) assert.match(r.stdout, /\+ +provider: quotum/);
    else assert.match(r.stdout, /default model kept: custom\/x/);
  }
});

test('--subagent turns an empty list into a valid delegation block', () => {
  for (const empty of ['[]', '[ ] # none', '{}', 'null', '']) {
    const home = tmpHome();
    seed(home, { 'config.yaml': `delegation: ${empty}\nother: 1\n` });
    const plan = planHermes({ env: { HOME: home }, base: s.base, model: 'm', key: KEY, envVar: 'QUOTUM_API_KEY', subagent: true, models: [] });
    assert.match(plan.changes.find((c) => c.path.endsWith('config.yaml')).after, /^delegation:( # none)?\n {2}provider: quotum\n {2}model: m\nother: 1$/m, empty);
  }
});
