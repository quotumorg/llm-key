import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { run } from '../lib/main.mjs';
import { KEY, tmpHome, server, listFiles, onlyOwner, WINDOWS, HERMES } from './helpers.mjs';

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
      ...(io.env ? { env: { LLM_KEY_BASE: srv.base, ...io.env } } : {}),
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
  assert.equal(read('.local/share/opencode/quotum.key'), KEY);
  assert.ok(read(`${HERMES}/.env`).includes('QUOTUM_API_KEY=' + KEY));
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

test('without HOME the windows profile folder is used, without both the command stops before any request', async t => {
  const home = tmpHome(), local = tmpHome();
  const env = { USERPROFILE: home, LOCALAPPDATA: local, PATH: '', QUOTUM_API_KEY: KEY };
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  t.after(() => Object.defineProperty(process, 'platform', platform));
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  const r = await invoke([[200, device], success], [], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(home, '.local/share/opencode/quotum.key'), 'utf8'), KEY);
  assert.equal(fs.readFileSync(path.join(local, 'hermes/.env'), 'utf8'), `QUOTUM_API_KEY=${KEY}\n`);
  let line = '';
  assert.equal(await run(['claude'], { env: { ...env, LLM_KEY_BASE: 'http://127.0.0.1:9/v1' }, stdout: { write() {} }, stderr: { write: s => line += s } }), 2);
  assert.equal(line, 'claude.exe not found on your path · on windows run this in wsl\n');
  Object.defineProperty(process, 'platform', platform);
  const profile = { TELEGRAM_BOT_TOKEN: 'token', TELEGRAM_ALLOWED_USERS: '1' };
  for (const args of [[], ['--dry-run'], ['login'], ['key', 'set', '--aider'], ['telegram', '--write', 'bot']]) {
    let stderr = '', calls = 0;
    const srv = await server((req, res) => { calls++; res.end(JSON.stringify(device)); });
    try {
      const code = await run(args, { env: { PATH: '', LLM_KEY_BASE: srv.base, QUOTUM_API_KEY: KEY, ...profile }, stdout: { write() {} }, stderr: { write: s => stderr += s } });
      assert.deepEqual([code, stderr, calls], [2, 'no-home-folder · set HOME to your home folder, then run the same command again\n', 0]);
    } finally { await srv.close(); }
  }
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
  // windows has no signals, kill ends the process at once there
  assert.deepEqual(await closed, WINDOWS ? [null, 'SIGINT'] : [130, null]);
  assert.equal(stdout, before);
  assert.equal(stderr, '');
});

async function first(answer, replies, times = 1) {
  const home = tmpHome(), calls = [], asked = [], opened = [];
  let stderr = '', time = 0, code;
  const srv = await server((req, res, body) => { const [status, data] = replies[calls.length] || [500, {}]; calls.push(req.url); res.writeHead(status); res.end(JSON.stringify(data)); });
  try {
    for (let i = 0; i < times; i++) code = await run(['relay'], { env: { HOME: home, PATH: '', LLM_KEY_BASE: srv.base }, stdin: { isTTY: true }, stdout: { write() {} }, stderr: { write: (s) => stderr += s }, prompt: async (q) => { asked.push(q); return answer; }, open: async (uri) => { opened.push(uri); return true; }, now: () => time, sleep: async (ms) => { time += ms; } });
    return { code, stderr, home, calls, asked, opened, file: path.join(home, '.llm-key', 'key') };
  } finally { await srv.close(); }
}

test('the first start signs in by itself: enter opens the page, the key is kept, the client goes on, the next start asks nothing', async () => {
  const r = await first('', [[200, device], pending, success], 2);
  assert.deepEqual([r.asked.length, r.opened, r.calls.length], [1, [device.verification_uri], 3]);
  assert.match(r.asked[0], /press enter to sign in for a free one, or paste yours/);
  assert.equal(fs.readFileSync(r.file, 'utf8'), `${KEY}\n`);
  onlyOwner(r.file);
  assert.deepEqual(listFiles(r.home).filter((f) => !f.includes('.llm-key')), []);
  assert.match(r.stderr, /signed in · the key is kept in ~[\\/]\.llm-key[\\/]key/);
  assert.equal(r.stderr.match(/claude(\.exe| code) not found/g)?.length, 2);
  assert.ok(!r.stderr.includes(KEY));
});

test('leaving the question or a refused login ends the start, nothing is written', async () => {
  const left = await first(null, []);
  assert.deepEqual([left.code, left.calls.length, listFiles(left.home)], [2, 0, []]);
  assert.match(left.stderr, /no key · run: npx llm-key login/);
  const refused = await first('', [[404, {}]]);
  assert.deepEqual([refused.code, listFiles(refused.home)], [2, []]);
  assert.match(refused.stderr, /device login is not live yet/);
});
