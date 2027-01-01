import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpHome, okServer, cli, listFiles, KEY, HERMES } from './helpers.mjs';
import { MODEL } from '../lib/main.mjs';

let s;
before(async () => { s = await okServer(); });
after(async () => { await s.close(); });

const tip = 'tip: send subagents to it · opencode: llm-key --subagent · hermes: delegation.model in ~/.hermes/config.yaml';
const fast = { mode: 'subagent', model: `quotum/${MODEL}`, description: 'routine delegated work: search, edits, tests, summaries' };
const oc = '.config/opencode/opencode.json';
const hermes = `${HERMES}/config.yaml`;
const snapshot = (home) => listFiles(home).map((file) => [file, fs.readFileSync(file, 'utf8')]);

function seed(home, file, text) {
  const dest = path.join(home, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
}

test('--subagent merges both blocks, preserves other keys, backs up once and is idempotent', async () => {
  const home = tmpHome();
  const originalOc = JSON.stringify({ agent: { review: { model: 'other/review' }, fast: { model: 'old/fast' } }, theme: 'dark' });
  const originalHermes = 'delegation:\n  max_iterations: 7\n  provider: old\n  model: old/fast\n  settings:\n    model: keep/nested\nother: keep\n';
  seed(home, oc, originalOc);
  seed(home, hermes, originalHermes);
  const r = await cli(['--subagent'], { home, base: s.base });
  assert.equal(r.code, 0, r.stderr);
  const cfg = JSON.parse(fs.readFileSync(path.join(home, oc), 'utf8'));
  assert.deepEqual(cfg.agent, { review: { model: 'other/review' }, fast });
  assert.equal(cfg.theme, 'dark');
  const yaml = fs.readFileSync(path.join(home, hermes), 'utf8');
  assert.ok(yaml.startsWith(`delegation:\n  max_iterations: 7\n  provider: quotum\n  model: ${MODEL}\n  settings:\n    model: keep/nested\nother: keep\n`));
  assert.equal(fs.readFileSync(path.join(home, oc + '.bak'), 'utf8'), originalOc);
  assert.equal(fs.readFileSync(path.join(home, hermes + '.bak'), 'utf8'), originalHermes);
  assert.equal(listFiles(home).filter((f) => f.includes('.bak')).length, 2);
  assert.ok(r.stdout.endsWith(tip + '\n'));
  const before = snapshot(home);
  const again = await cli(['--subagent'], { home, base: s.base });
  assert.equal(again.code, 0);
  assert.deepEqual(snapshot(home), before);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
});

test('--subagent creates both blocks in a new home', async () => {
  const home = tmpHome();
  const r = await cli(['--subagent'], { home, base: s.base });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, oc), 'utf8')).agent.fast, fast);
  assert.match(fs.readFileSync(path.join(home, hermes), 'utf8'), new RegExp(`delegation:\n  provider: quotum\n  model: ${MODEL}\n`));
  assert.equal(listFiles(home).filter((f) => f.includes('.bak')).length, 0);
});

test('--subagent dry run shows both diffs and writes no files or backups', async () => {
  for (const existing of [false, true]) {
    const home = tmpHome();
    if (existing) {
      seed(home, oc, '{"agent":{"review":{"model":"other/review"}}}');
      seed(home, hermes, 'delegation:\n  max_iterations: 7\n');
    }
    const before = snapshot(home);
    const r = await cli(['--subagent', '--dry-run'], { home, base: s.base });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(snapshot(home), before);
    assert.match(r.stdout, /\+\s+"fast":/);
    assert.match(r.stdout, /\+\s+provider: quotum/);
    assert.match(r.stdout, new RegExp(`\\+\\s+model: ${MODEL}`));
    assert.ok(!r.stdout.includes('tip:'));
    assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
  }
});

test('without --subagent existing delegation and agents are unchanged, normal write prints tip', async () => {
  const home = tmpHome();
  const agents = { review: { model: 'other/review' } };
  seed(home, oc, JSON.stringify({ agent: agents }));
  const delegation = 'delegation:\n  provider: other\n  model: other/fast\n  max_iterations: 7\n';
  seed(home, hermes, delegation);
  const r = await cli([], { home, base: s.base });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, oc), 'utf8')).agent, agents);
  assert.ok(fs.readFileSync(path.join(home, hermes), 'utf8').startsWith(delegation));
  assert.ok(!r.stdout.includes('"fast"'));
  assert.ok(r.stdout.endsWith(tip + '\n'));
});

test('--subagent handles empty inline delegation and custom indentation', async () => {
  for (const src of ['delegation: {}\nother: keep\n', 'delegation:\n    max_iterations: 7\nother: keep\n']) {
    const home = tmpHome();
    seed(home, hermes, src);
    const r = await cli(['--subagent'], { home, base: s.base });
    assert.equal(r.code, 0, r.stderr);
    const yaml = fs.readFileSync(path.join(home, hermes), 'utf8');
    const ind = src.includes('max_iterations') ? '    ' : '  ';
    assert.ok(yaml.includes(`${ind}provider: quotum\n${ind}model: ${MODEL}\n`));
    assert.ok(yaml.includes('other: keep\n'));
    if (src.includes('max_iterations')) assert.ok(yaml.includes('    max_iterations: 7\n'));
  }
});

test('--subagent preserves other keys in inline delegation mappings', async () => {
  const home = tmpHome();
  seed(home, hermes, 'delegation: {provider: other, model: other/fast, max_iterations: 7, settings: {label: "keep, this"}} # keep\nother: keep\n');
  const r = await cli(['--subagent'], { home, base: s.base });
  assert.equal(r.code, 0, r.stderr);
  const yaml = fs.readFileSync(path.join(home, hermes), 'utf8');
  assert.ok(yaml.startsWith(`delegation: # keep\n  provider: quotum\n  model: ${MODEL}\n  max_iterations: 7\n  settings: {label: "keep, this"}\nother: keep\n`));
});
