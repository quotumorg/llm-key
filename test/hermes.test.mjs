import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KEY, tmpHome, okServer, cli, listFiles } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';
import { MODELS } from '../lib/models.mjs';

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
    '.config/opencode/opencode.json', '.hermes/.env', '.hermes/config.yaml', '.local/share/opencode/auth.json',
  ]);
  assert.equal(fs.statSync(path.join(home, '.local/share/opencode/auth.json')).mode & 0o777, 0o600);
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
  assert.match(r.stdout, /"key": "<key>"/);
  assert.match(r.stdout, /\+   quotum:/);
  assert.match(r.stdout, /nothing written/);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
});
