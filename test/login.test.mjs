import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { run } from '../lib/main.mjs';
import { KEY, tmpHome, server, listFiles } from './helpers.mjs';

const device = {
  device_code: 'private-device', user_code: 'ABCD-EFGH',
  verification_uri: 'https://example.invalid/verify', interval: 5, expires_in: 600,
};
const success = [200, { key: KEY, expires: '2030-01-01T00:00:00Z', models: ['a', 'b'] }];
const pending = [400, { error: { code: 'authorization-pending', message: 'x' } }];

async function invoke(replies, args = [], io = {}) {
  const home = tmpHome(), calls = [], sleeps = [];
  let stdout = '', stderr = '', time = 0;
  const srv = await server((req, res, body) => {
    const [status, data] = replies[calls.length] || [500, {}];
    calls.push([req.method, req.url, body]);
    res.writeHead(status);
    res.end(JSON.stringify(data));
  });
  try {
    const code = await run(['login', ...args], {
      env: { HOME: home, PATH: '', LLM_KEY_BASE: srv.base },
      stdout: { write: s => stdout += s }, stderr: { write: s => stderr += s },
      now: () => time, sleep: async ms => { sleeps.push(ms); time += ms; },
      ...io,
    });
    assert.ok(!(stdout + stderr).includes(KEY));
    assert.ok(!(stdout + stderr).includes(device.device_code));
    return { code, stdout, stderr, home, calls, sleeps };
  } finally { await srv.close(); }
}

test('login polls until approved and saves both default configs', async () => {
  const r = await invoke([[200, device], pending, pending, success]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls, [
    ['POST', '/v1/free/device', ''],
    ...Array(3).fill(['POST', '/v1/free/device/token', JSON.stringify({ device_code: device.device_code })]),
  ]);
  assert.deepEqual(r.sleeps, [5000, 5000, 5000]);
  assert.ok(r.stdout.includes(device.user_code));
  assert.ok(r.stdout.includes(device.verification_uri));
  assert.ok(r.stdout.includes('open the link, sign in and approve this code · this terminal waits and saves the key · the code works for 10 min'));
  assert.ok(r.stdout.includes(`logged in · key expires ${new Date(success[1].expires).toLocaleString()} · 2 models`));
  const read = file => fs.readFileSync(path.join(r.home, file), 'utf8');
  assert.equal(JSON.parse(read('.local/share/opencode/auth.json')).quotum.key, KEY);
  assert.ok(read('.hermes/.env').includes('QUOTUM_API_KEY=' + KEY));
});

test('login slow-down persists and --no-save leaves home empty', async () => {
  const r = await invoke([[200, device], [400, { error: { code: 'slow-down', message: 'x' } }], pending, success], ['--no-save']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.sleeps, [5000, 10000, 10000]);
  assert.deepEqual(listFiles(r.home), []);
});

test('login --open tries the complete uri and tolerates opener failure', async () => {
  const uri = device.verification_uri + '?code=ABCD-EFGH';
  const opened = [];
  const r = await invoke([[200, { ...device, verification_uri_complete: uri }], success], ['--open'], {
    open: url => { opened.push(url); throw new Error(KEY); },
  });
  assert.deepEqual(opened, [uri]);
  assert.equal(r.code, 0);
  assert.match(r.stderr, /browser-open-failed/);
});

test('login stops at local expiry before the next poll', async () => {
  const r = await invoke([[200, { ...device, expires_in: 7 }], pending, success]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /login-expired/);
  assert.deepEqual(r.sleeps, [5000, 2000]);
  assert.equal(r.calls.length, 2);
});

for (const [name, replies, message] of [
  ['unavailable', [[404, {}]], /login-unavailable.*device login is not live yet · use: llm-key free/],
  ['expired', [[200, device], [400, { error: { code: 'expired-token', message: 'x' } }]], /login-expired/],
  ['unknown error', [[200, device], [400, { error: KEY }]], /login-failed/],
  ['unexpected status', [[200, device], [403, pending[1]]], /login-failed/],
  ['invalid key type', [[200, device], [200, { ...success[1], key: [KEY] }]], /login-failed/],
  ['invalid success', [[200, device], [200, { error: KEY }]], /login-failed/],
  ['discord membership missing', [[200, device], [403, { error: { code: 'free-join-discord' } }]],
    /free-join-discord · join the quotum discord at https:\/\/quotum\.org\/discord, then run llm-key login again/],
  ['discord check unavailable', [[200, device], [503, { error: { code: 'free-guild-unavailable' } }]],
    /free-guild-unavailable · could not check discord membership right now · try again in a minute/],
]) {
  test('login stops on ' + name, async () => {
    const r = await invoke(replies);
    assert.equal(r.code, 1);
    assert.match(r.stderr, message);
    assert.equal(r.calls.length, replies.length);
    assert.deepEqual(listFiles(r.home), []);
  });
}

test('login retries 503 and 429 polls, then saves the approved key', async () => {
  const r = await invoke([[200, device], [503, {}], [429, {}], pending, success], ['--no-save']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.calls.length, 5);
  assert.deepEqual(r.sleeps, [5000, 10000, 15000, 15000]);
  assert.match(r.stdout, /logged in/);
});

test('login help and unknown option make no requests', async () => {
  const help = await invoke([], ['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /llm-key login \[--open\] \[--no-save\]/);
  const bad = await invoke([], ['--dry-run']);
  assert.equal(bad.code, 2);
  assert.equal(help.calls.length + bad.calls.length, 0);
});

test('login ctrl-c exits 130 without further output', { timeout: 3000 }, async t => {
  const srv = await server((req, res) => res.end(JSON.stringify(device)));
  t.after(srv.close);
  const child = spawn(process.execPath, ['bin/llm-key.mjs', 'login'], {
    env: { HOME: tmpHome(), LLM_KEY_BASE: srv.base },
  });
  const closed = once(child, 'close');
  let stdout = '', stderr = '', before;
  child.stderr.on('data', chunk => stderr += chunk);
  child.stdout.on('data', chunk => {
    stdout += chunk;
    if (!before && stdout.includes(device.verification_uri) && stdout.includes(device.user_code)) {
      before = stdout;
      child.kill('SIGINT');
    }
  });
  assert.deepEqual(await closed, [130, null]);
  assert.equal(stdout, before);
  assert.equal(stderr, '');
});
