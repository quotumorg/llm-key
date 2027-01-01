import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KEY, tmpHome, cli, okServer, listFiles } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';

const seed = (home, file, text) => {
  const dest = path.join(home, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
};
const read = (home, file) => fs.readFileSync(path.join(home, file), 'utf8');
const snapshot = (home) => listFiles(home).map((f) => [f, fs.readFileSync(f, 'utf8')]);

for (const flag of ['aider', 'continue']) test(`--${flag} creates only its opt-in extra file, backs up, is idempotent and supports dry run`, async () => {
  const s = await okServer();
  try {
    const home = tmpHome();
    const files = { aider: '.aider.conf.yml', continue: '.continue/config.yaml' };
    const file = files[flag];
    const original = 'other: keep\n';
    seed(home, file, original);
    const before = snapshot(home);
    const dry = await cli([`--${flag}`, '--dry-run'], { home, base: s.base });
    assert.equal(dry.code, 0, dry.stderr);
    assert.deepEqual(snapshot(home), before);
    const r = await cli([`--${flag}`], { home, base: s.base });
    assert.equal(r.code, 0, r.stderr);
    const text = read(home, file);
    assert.ok(text.startsWith(original));
    assert.ok(text.includes(s.base));
    assert.equal(read(home, file + '.bak'), original);
    assert.ok(!text.includes(KEY));
    assert.ok(!r.stdout.includes(KEY));
    const after = snapshot(home);
    await cli([`--${flag}`], { home, base: s.base });
    assert.deepEqual(snapshot(home), after);
    for (const [other, f] of Object.entries(files)) if (other !== flag) assert.ok(!fs.existsSync(path.join(home, f)));
    if (flag === 'aider') assert.match(r.stdout, /export OPENAI_API_KEY/);
    if (flag === 'continue') assert.ok(text.includes('${{ secrets.QUOTUM_API_KEY }}'));
  } finally { await s.close(); }
});

test('--aider keeps existing keys and prints changes without a key value', async () => {
  const s = await okServer();
  try {
    const home = tmpHome();
    const src = 'openai-api-base: https://keep\nmodel: keep\n';
    seed(home, '.aider.conf.yml', src);
    const r = await cli(['--aider'], { home, base: s.base });
    assert.equal(read(home, '.aider.conf.yml'), src);
    assert.ok(r.stdout.includes(`openai-api-base: ${s.base}`));
    assert.ok(r.stdout.includes(`model: openai/${MODEL}`));
    assert.ok(!r.stdout.includes(KEY));
    assert.ok(!fs.existsSync(path.join(home, '.aider.env')));
  } finally { await s.close(); }
});

test('--aider leaves a file with an own model, base url or key alone, so that key does not go to quotum', async () => {
  const s = await okServer();
  try {
    for (const src of ['model: gpt-4o\n', 'openai-api-key: sk-other-secret\n', 'openai-api-base: http://localhost:1234/v1 # mine\n', 'model:\n']) {
      const home = tmpHome();
      seed(home, '.aider.conf.yml', src);
      const r = await cli(['--aider'], { home, base: s.base });
      assert.equal(read(home, '.aider.conf.yml'), src);
      assert.ok(r.stdout.includes(`aider · set openai-api-base: ${s.base}\naider · set model: openai/${MODEL}\n`), src);
      assert.equal(r.stdout.includes('aider · set openai-api-key: your quotum key'), src.includes('api-key'));
      assert.ok(!r.stdout.includes('sk-other-secret'));
    }
    const older = tmpHome();
    seed(older, '.aider.conf.yml', `openai-api-base: ${s.base}\nmodel: openai/older\n`);
    assert.deepEqual((await cli(['--aider'], { home: older, base: s.base })).stdout.match(/aider · set .*/g), [`aider · set model: openai/${MODEL}`]);
    const home = tmpHome(), half = `model: "openai/${MODEL}" # quotum\r\nopenai-api-key: ${KEY}\r\n`;
    seed(home, '.aider.conf.yml', half);
    for (let i = 0; i < 2; i++) {
      const r = await cli(['--aider'], { home, base: s.base });
      assert.equal(read(home, '.aider.conf.yml'), `${half}openai-api-base: "${s.base}"\n`);
      assert.ok(!r.stdout.includes('aider · set '));
    }
  } finally { await s.close(); }
});

test('--continue keeps existing matching apiBase entry byte for byte', async () => {
  const s = await okServer();
  try {
    const home = tmpHome();
    const src = `models:\n  - name: keep\n    apiBase: "${s.base}"\n    model: keep\nother: keep\n`;
    seed(home, '.continue/config.yaml', src);
    const r = await cli(['--continue'], { home, base: s.base });
    assert.equal(r.code, 0);
    assert.equal(read(home, '.continue/config.yaml'), src);
  } finally { await s.close(); }
});

test('--continue appends inside models and gives instructions for uncertain flow yaml', async () => {
  const s = await okServer();
  try {
    for (const src of ['models:\n  - name: keep\n    model: keep\nother: keep\n', 'models: [{name: keep, model: keep}]\n']) {
      const home = tmpHome();
      seed(home, '.continue/config.yaml', src);
      const r = await cli(['--continue'], { home, base: s.base });
      assert.equal(r.code, 0);
      const text = read(home, '.continue/config.yaml');
      if (src.includes('[{')) {
        assert.equal(text, src);
        assert.match(r.stdout, /paste/);
      } else {
        assert.ok(text.includes(`    apiBase: "${s.base}"\n`));
        assert.ok(text.endsWith('other: keep\n'));
      }
    }
  } finally { await s.close(); }
});

test('--continue keeps a list without indent valid and gives a new file the fields continue needs', async () => {
  const s = await okServer();
  try {
    const entry = (ind) => ['- name: quotum', '  provider: openai', `  model: "${MODEL}"`, `  apiBase: "${s.base}"`, '  apiKey: "${{ secrets.QUOTUM_API_KEY }}"'].map((line) => `${ind}${line}\n`).join('');
    const home = tmpHome();
    seed(home, '.continue/config.yaml', 'models:\n- name: keep\n  model: keep\ncontext:\n- provider: code\n');
    for (let i = 0; i < 2; i++) {
      await cli(['--continue'], { home, base: s.base });
      assert.equal(read(home, '.continue/config.yaml'), `models:\n- name: keep\n  model: keep\n${entry('')}context:\n- provider: code\n`);
    }
    const fresh = tmpHome();
    await cli(['--continue'], { home: fresh, base: s.base });
    assert.equal(read(fresh, '.continue/config.yaml'), `name: Local Config\nversion: 1.0.0\nschema: v1\nmodels:\n${entry('  ')}`);
  } finally { await s.close(); }
});

test('yaml that starts with a byte order mark or an indent is left alone, a second top key or a mixed indent would break it', async () => {
  const s = await okServer();
  try {
    for (const [flag, file, src] of [
      ['--aider', '.aider.conf.yml', '\ufeffmodel: keep\n'],
      ['--aider', '.aider.conf.yml', '# mine\n\n  dark-mode: true\n'],
      ['--continue', '.continue/config.yaml', '\ufeffmodels:\n  - name: keep\n    model: keep\n'],
      ['--continue', '.continue/config.yaml', '# mine\r\n  name: a\r\n'],
    ]) {
      const home = tmpHome();
      seed(home, file, src);
      const r = await cli([flag], { home, base: s.base });
      assert.equal(read(home, file), src);
      assert.match(r.stdout, /unsupported yaml, paste/);
    }
    const home = tmpHome();
    seed(home, '.aider.conf.yml', '\ufeffdark-mode: true\n');
    seed(home, '.continue/config.yaml', '\ufeffname: a\nmodels:\n  - name: keep\n    model: keep\n');
    await cli(['--aider'], { home, base: s.base });
    await cli(['--continue'], { home, base: s.base });
    assert.equal(read(home, '.aider.conf.yml'), `\ufeffdark-mode: true\nopenai-api-base: "${s.base}"\nmodel: "openai/${MODEL}"\n`);
    assert.ok(read(home, '.continue/config.yaml').startsWith('\ufeffname: a\nmodels:\n  - name: keep\n    model: keep\n  - name: quotum\n'));
  } finally { await s.close(); }
});

test('--cline only prints four settings without prompting, writes or requests', async () => {
  const home = tmpHome();
  const r = await cli(['--cline'], { home, env: { QUOTUM_API_KEY: undefined } });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /OpenAI Compatible/);
  assert.match(r.stdout, /base url:/);
  assert.match(r.stdout, /model id:/);
  assert.match(r.stdout, /key:.*QUOTUM_API_KEY/);
  assert.deepEqual(listFiles(home), []);
});
