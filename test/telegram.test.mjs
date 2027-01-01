import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KEY, tmpHome, cli, listFiles, slashes, onlyOwner, WINDOWS } from './helpers.mjs';

const read = (home, file) => fs.readFileSync(path.join(home, file), 'utf8');
const telegramEnv = { TELEGRAM_BOT_TOKEN: 'fake-bot-token', TELEGRAM_ALLOWED_USERS: '123456' };

test('telegram prints own-bot steps without key, network or writes', async () => {
  const home = tmpHome();
  const r = await cli(['telegram'], { home, env: { QUOTUM_API_KEY: undefined } });
  assert.equal(r.code, 0);
  for (const text of ['BotFather', 'TELEGRAM_ALLOWED_USERS', 'QUOTUM_API_KEY', 'HERMES_HOME', 'hermes gateway run']) assert.ok(r.stdout.includes(text));
  assert.deepEqual(listFiles(home), []);
});

test('telegram --write creates profile and secret env mode 600, prints escaped unit, supports dry run and refuses existing profiles', async () => {
  const home = tmpHome();
  const env = { ...telegramEnv, TELEGRAM_BOT_TOKEN: 'fake"\\token' };
  const r = await cli(['telegram', '--write', 'my-bot', '--dry-run'], { home, env });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(listFiles(home), []);
  assert.ok(!r.stdout.includes(env.TELEGRAM_BOT_TOKEN));
  const written = await cli(['telegram', '--write', 'my-bot'], { home, env });
  assert.equal(written.code, 0, written.stderr);
  const dir = '.hermes/profiles/my-bot/';
  assert.deepEqual(listFiles(home).map((f) => slashes(path.relative(home, f))), [dir + '.env', dir + 'config.yaml']);
  onlyOwner(path.join(home, dir, '.env'));
  assert.ok(read(home, dir + '.env').includes('TELEGRAM_BOT_TOKEN="fake\\"\\\\token"'));
  assert.ok(read(home, dir + 'config.yaml').includes('transport: chat_completions'));
  assert.match(written.stdout, /ExecStart=\/usr\/bin\/env hermes gateway run/);
  if (!WINDOWS) assert.ok(written.stdout.includes(`HERMES_HOME=${home}/.hermes/profiles/my-bot`));
  assert.ok(!written.stdout.includes(KEY));
  const again = await cli(['telegram', '--write', 'my-bot'], { home, env });
  assert.equal(again.code, 1);
  assert.match(again.stderr, /profile-exists/);
});

test('telegram refuses missing vars, invalid profiles and multiline values without writes or leaks', async () => {
  for (const [profile, env] of [
    ['bot', { TELEGRAM_BOT_TOKEN: '' }], ['../escape', telegramEnv],
    ['bot', { ...telegramEnv, TELEGRAM_BOT_TOKEN: 'fake\ninjected' }],
    ['bot', { ...telegramEnv, TELEGRAM_ALLOWED_USERS: '' }],
    ['bot', { ...telegramEnv, QUOTUM_API_KEY: '' }],
  ]) {
    const home = tmpHome();
    const r = await cli(['telegram', '--write', profile], { home, env });
    assert.equal(r.code, 2);
    assert.deepEqual(listFiles(home), []);
    assert.ok(!r.stderr.includes(KEY));
    assert.ok(!r.stderr.includes('injected'));
  }
});

test('telegram systemd unit escapes percent, quote and backslash in the profile path', { skip: WINDOWS && 'no such folder name on windows' }, async () => {
  const home = path.join(tmpHome(), 'quote"percent%back\\slash');
  fs.mkdirSync(home);
  const r = await cli(['telegram', '--write', 'bot', '--dry-run'], { home, env: telegramEnv });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('quote\\"percent%%back\\\\slash/.hermes/profiles/bot"'));
  assert.deepEqual(listFiles(home), []);
});
