import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpHome, KEY } from './helpers.mjs';
import { planOpencode } from '../lib/opencode.mjs';
import { planHermes } from '../lib/hermes.mjs';
import { MODEL } from '../lib/main.mjs';

const fixture = new URL('./fixtures/MODELS.json', import.meta.url);
// what GET /v1/models said on 01.01: the window, the longest answer, pictures, how long to think
const ROWS = [
  ['officina-deepseek-v4-1-flash-1214-uncensored', 262144, 32768, true, ['low', 'medium', 'high', 'max']],
  ['officina-qwen4-35b-a3b-uncensored', 131072, 8192, undefined, undefined],
  ['officina-muse-glimmer-1-5-30b-uncensored', 131072, 32768, true, ['low', 'medium', 'high']],
];
const publicModels = JSON.parse(fs.readFileSync(fixture, 'utf8')).models.filter((m) => m.public === true && m.id !== 'officina-gemma-4-31b-uncensored').map(({ id, name }) => ({ id, name })).sort((a, b) => ROWS.findIndex(([id]) => id === a.id) - ROWS.findIndex(([id]) => id === b.id));

test('gen-models fixture output equals committed module and contains only public ids, names and catalog booleans', async () => {
  const home = tmpHome();
  const output = path.join(home, 'models.mjs');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/gen-models.mjs', import.meta.url)), fileURLToPath(fixture), output], { encoding: 'utf8', env: { HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(output, 'utf8'), fs.readFileSync(new URL('../lib/models.mjs', import.meta.url), 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(fixture, 'utf8')).models;
  const expected = ROWS.map(([id, window, max, vision, efforts]) => ({ id, name: catalog.find((m) => m.id === id).name, uncensored: true, officina: true, window, out: max, ...(vision && { vision }), ...(efforts && { efforts }) }));
  assert.deepEqual((await import(pathToFileURL(output))).MODELS, expected);
});

test('a model the gateway no longer serves is not offered', () => {
  const gone = JSON.parse(fs.readFileSync(fixture, 'utf8')).models.filter((m) => m.loaded === false || m.public === false).map((m) => m.id);
  assert.ok(gone.includes('officina-inkling-2-mini-uncensored'));
  const text = ['lib', 'term', 'bin', 'docs', '.'].flatMap((dir) => fs.readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => /\.(mjs|ts|md)$/.test(f) && f !== 'CHANGELOG.md' && !/^(TASK|REPORT)/.test(f)).map((f) => [f, fs.readFileSync(new URL(`../${dir}/${f}`, import.meta.url), 'utf8')]));
  for (const [file, body] of text) assert.ok(!/inkling/i.test(body), `${file} names inkling`);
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

test('every public model and every default is uncensored', () => {
  assert.ok(publicModels.length >= 3);
  for (const { id, name } of publicModels) assert.ok(id.endsWith('-uncensored') && name.endsWith(' Uncensored'), id);
  assert.ok(publicModels.some((m) => m.id === MODEL));
});

test('the english readme is the only one npm can pick, and the links in both readmes exist', () => {
  const root = new URL('../', import.meta.url);
  assert.deepEqual(fs.readdirSync(root).filter((f) => /^readme/i.test(f)), ['README.md']);
  for (const doc of ['README.md', 'docs/README.zh-CN.md']) {
    const file = new URL(doc, root);
    const links = [...fs.readFileSync(file, 'utf8').matchAll(/\]\((?!https?:)([^)#]+)\)/g)].map((m) => m[1]);
    assert.ok(links.length);
    for (const link of links) assert.ok(fs.existsSync(new URL(link, file)), `${doc}: ${link}`);
  }
});
