import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpHome, KEY } from './helpers.mjs';
import { planOpencode } from '../lib/opencode.mjs';
import { planHermes } from '../lib/hermes.mjs';
import { MODEL } from '../lib/main.mjs';

const fixture = new URL('./fixtures/MODELS.json', import.meta.url);
const publicModels = JSON.parse(fs.readFileSync(fixture, 'utf8')).models.filter((m) => m.public === true).map(({ id, name }) => ({ id, name }));

test('gen-models fixture output equals committed module and contains only public ids, names and catalog booleans', async () => {
  const home = tmpHome();
  const output = path.join(home, 'models.mjs');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/gen-models.mjs', import.meta.url)), fileURLToPath(fixture), output], { encoding: 'utf8', env: { HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(output, 'utf8'), fs.readFileSync(new URL('../lib/models.mjs', import.meta.url), 'utf8'));
  const expected = JSON.parse(fs.readFileSync(fixture, 'utf8')).models.filter((m) => m.public === true).map(({ id, name, uncensored, we_host, served_by }) => ({ id, name, uncensored: uncensored === true, officina: we_host === true || served_by === 'officina' }));
  assert.deepEqual((await import(output)).MODELS, expected);
});

test('both provider blocks use public catalog ids and display names', async () => {
  const home = tmpHome();
  const opts = { env: { HOME: home }, base: 'http://127.0.0.1:9/v1', model: MODEL, key: KEY, envVar: 'QUOTUM_API_KEY' };
  const oc = JSON.parse(planOpencode(opts).changes.find((c) => c.path.endsWith('opencode.json')).after);
  assert.deepEqual(Object.entries(oc.provider.quotum.models).map(([id, m]) => ({ id, name: m.name })), publicModels);
  const yaml = planHermes(opts).changes.find((c) => c.path.endsWith('config.yaml')).after;
  for (const { id, name } of publicModels) {
    assert.ok(yaml.includes(`      - id: ${JSON.stringify(id)}\n        name: ${JSON.stringify(name)}\n`));
  }
});
