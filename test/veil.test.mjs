import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVeil, NAME } from '../lib/veil.mjs';

// written in pieces, so that no scanner takes this file for a leak
const mix = (n) => 'a1B2c3D4e5F6g7H8i9J0'.repeat(9).slice(0, n);
const SHAPES = {
  openai: 'sk-' + 'proj-' + mix(48), claude: 'sk-' + 'ant-api03-' + mix(40), quotum: 'qf_' + mix(32), github: 'gh' + 'p_' + mix(36), github_new: 'github' + '_pat_' + mix(60),
  gitlab: 'gl' + 'pat-' + mix(20), aws: 'AK' + 'IA' + 'Q3EGABCD5FGH7JKL', google: 'AI' + 'za' + mix(35), slack: 'xo' + 'xb-' + '123456789012-' + mix(24), xai: 'xa' + 'i-' + mix(60),
  huggingface: 'h' + 'f_' + mix(34), npm: 'np' + 'm_' + mix(36), stripe: 'sk' + '_live_' + mix(24), telegram: '1234567890:' + mix(35),
  jwt: ['ey' + 'J' + mix(20), 'ey' + 'J' + mix(30), mix(40)].join('.'),
};
const veil = (o = {}) => createVeil({ salt: 'salt', ...o });

test('a key is found by its shape wherever it stands, and comes back whole', () => {
  for (const [what, key] of Object.entries(SHAPES)) {
    const v = veil(), text = `see (${key}), "${key}" and\n${key}`, hidden = v.hide(text);
    assert.ok(!hidden.includes(key.slice(4, 20)), `${what}: ${hidden}`);
    assert.equal(new Set(hidden.match(NAME)).size, 1, what);
    assert.deepEqual(v.show(hidden), { text, missing: [] });
  }
});

test('a private key is hidden whole, also when its end is not there yet', () => {
  const head = '-----BEGIN ' + 'OPENSSH PRIVATE KEY-----', body = `\n${mix(64)}\n${mix(64)}\n`, v = veil();
  assert.match(v.hide(`a\n${head}${body}-----END OPENSSH PRIVATE KEY-----\nb`), /^a\nHIDDEN_private_key_[0-9a-f]{6}\nb$/);
  assert.match(v.hide(`a\n${head}${body}`), /^a\nHIDDEN_private_key_[0-9a-f]{6}$/);
});

test('a private key is seen in a diff, in a string and by its end alone, code that only names its first line stays', () => {
  const line = (sign) => sign + '-----BEGIN ' + 'PRIVATE KEY-----', end = '-----END ' + 'PRIVATE KEY-----', v = veil();
  assert.match(v.hide(`${line('+')}\n+${mix(64)}\n+${mix(20)}==\n+${end}\n+x`), /^\+HIDDEN_private_key_\w{6}\n\+x$/);
  assert.match(v.hide(`k = "${line('')}\\n${mix(64)}\\n${end}\\n";`), /^k = "HIDDEN_private_key_\w{6}\\n";$/);
  assert.match(v.hide(`a\n${mix(64)}\n${mix(30)}\n${end}\nb`), /^a\nHIDDEN_private_key_\w{6}\nb$/);
  assert.match(v.hide(`${line('')}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n${mix(64)}\n${mix(64)}\n${mix(9)}`), /^HIDDEN_private_key_\w{6}$/);
  for (const text of [`if (pem.startsWith('${line('')}')) return parse(pem);\nconst somethingElse = 1;`, `pem.replace('${line('')}', '').replace('${end}', '').trim()`, `${line('')} is what the first line looks like, and then the letters follow`]) assert.equal(v.hide(text), text);
});

test('a value is found by the name beside it', () => {
  const v = veil();
  const kept = (text) => { const hidden = v.hide(text); assert.equal(v.show(hidden).text, text); return hidden.replace(/_[0-9a-f]{6}\b/g, ''); };
  assert.equal(kept('export DB_PASSWORD=blue-otter-lamp\nPORT=8080'), 'export DB_PASSWORD=HIDDEN_db_password\nPORT=8080');
  assert.equal(kept("WALLET_PRIVATE_KEY='0x" + 'ab12'.repeat(16) + "' # main"), "WALLET_PRIVATE_KEY='HIDDEN_wallet_private_key' # main");
  assert.equal(kept('MNEMONIC="one two three four five six seven eight nine ten eleven twelve"'), 'MNEMONIC="HIDDEN_mnemonic"');
  assert.equal(kept('{"apiKey": "zz81-kk20-qq11", "user": "ann"}'), '{"apiKey": "HIDDEN_api_key", "user": "ann"}');
  assert.equal(kept("const clientSecret = 'p9x8w7v6u5t4';"), "const clientSecret = 'HIDDEN_client_secret';");
  assert.equal(kept('db:\n  password: hunter2x9\n  host: db1'), 'db:\n  password: HIDDEN_password\n  host: db1');
  assert.equal(kept('postgres://ann:s3cretpw@db.example/x'), 'postgres://ann:HIDDEN_password@db.example/x');
  assert.equal(kept('authorization: Bearer ' + mix(30)), 'authorization: Bearer HIDDEN_bearer');
});

test('ordinary code stays as it is', () => {
  const v = veil();
  for (const text of [
    'const token = await getToken();', 'if (event.key === "Escape") close();', 'max_tokens: 4096, tokens: 128000', 'MAX_TOKENS=4096', 'const key = `${a}:${b}`;', '<li key="item-1234567890">',
    'password: process.env.DB_PASSWORD', 'API_KEY=$OTHER_KEY', 'API_KEY=${API_KEY:-none}', 'API_KEY=your-api-key-here', 'API_KEY=<paste it here>', 'API_KEY=xxxxxxxxxxxx', 'SSH_KEY=/home/ann/.ssh/id_ed25519', 'SECRET=', 'SEED=42',
    'NEXT_PUBLIC_KEY=pk1234567890', 'label: "auth.password.label"', '"password": "Enter your password"', 'type Token = "string" | "number";', 'the token: see below', 'sk-learn and task-runner-for-the-whole-team-of-people',
    'sha256: ' + 'ab12'.repeat(16), 'commit 23229485a1b2c3d4e5f60718293a4b5c6d7e8f90', 'id 11111111-2222-3333-4444-555555555555', 'https://example.com:8080/a@b', '"integrity": "sha512-' + mix(80) + '=="', 'keyboard: qwerty12345', '"token": "0x' + 'ab12'.repeat(10) + '"',
  ]) assert.equal(v.hide(text), text);
});

test('what the environment holds is known from the start, also without a name beside it', () => {
  const v = veil({ env: { SERVICE_TOKEN: 'plainwordsonly', PATH: '/usr/bin', HOME: '/home/ann', EDITOR_TOKEN: 'vi', MAX_TOKENS: '100000000', QUOTUM_API_KEY: SHAPES.quotum } });
  assert.match(v.hide('x plainwordsonly y /usr/bin vi 100000000'), /^x HIDDEN_service_token_[0-9a-f]{6} y \/usr\/bin vi 100000000$/);
  assert.match(v.hide(`it is ${SHAPES.quotum}`), /^it is HIDDEN_quotum_api_key_[0-9a-f]{6}$/);
});

test('a value that was seen once beside its name is known without it from then on', () => {
  const v = veil();
  v.hide('DB_PASSWORD=blue-otter-lamp');
  assert.match(v.hide('login failed for blue-otter-lamp'), /^login failed for HIDDEN_db_password_[0-9a-f]{6}$/);
});

test('the same value has the same tail after a restart, another salt another one, and the tail alone brings it back', () => {
  const key = SHAPES.openai, a = veil().hide(`OPENAI_API_KEY=${key}`).split('=')[1], again = veil();
  const b = again.hide(key), other = veil({ salt: 'pepper' }).hide(key), tail = (s) => s.slice(-6);
  assert.equal(tail(a), tail(b));
  assert.notEqual(tail(b), tail(other));
  assert.notEqual(a, b);
  assert.deepEqual(again.show(`curl -H "x: ${a}"`), { text: `curl -H "x: ${key}"`, missing: [] });
});

test('a name nobody knows stays and is told', () => {
  assert.deepEqual(veil().show('echo HIDDEN_db_password_0a1b2c HIDDEN_db_password_0a1b2c'), { text: 'echo HIDDEN_db_password_0a1b2c HIDDEN_db_password_0a1b2c', missing: ['HIDDEN_db_password_0a1b2c'] });
});

test('hiding twice changes nothing, and a value inside another one is not hidden first', () => {
  const v = veil({ env: { SHORT_TOKEN: 'abcd1234', LONG_TOKEN: 'abcd12345678efgh' } });
  const once = v.hide('abcd12345678efgh abcd1234 API_KEY=abcd1234');
  assert.equal(v.hide(once), once);
  assert.match(once, /^HIDDEN_long_token_\w{6} HIDDEN_short_token_\w{6} API_KEY=HIDDEN_short_token_\w{6}$/);
});

test('a short value is hidden where it stands and nowhere else, and never inside a name', () => {
  const v = veil(), text = 'redis://ann:word1@db/0 and word1 in a sentence, API_KEY=hidden_7 DB_PASSWORD=hidden_7';
  assert.match(v.hide(text), /^redis:\/\/ann:HIDDEN_password_\w{6}@db\/0 and word1 in a sentence, /);
  const long = veil({ env: { A_TOKEN: 'password', B_TOKEN: 'HIDDEN_password' } }), once = long.hide('postgres://ann:s3cretpw@db/x password');
  assert.equal(long.show(once).text, 'postgres://ann:s3cretpw@db/x password');
  assert.equal(long.hide(once), once);
  assert.equal(v.hide('http://user:pass@host http://user:password@host'), 'http://user:pass@host http://user:password@host');
});

test('objects are walked to the last string, the given one stays as it was', () => {
  const v = veil(), given = { path: 'a', edits: [{ oldText: 'x', newText: `KEY=${SHAPES.aws}` }], n: 3, no: null };
  const hidden = v.hide(given);
  assert.ok(!JSON.stringify(hidden).includes(SHAPES.aws) && given.edits[0].newText.includes(SHAPES.aws));
  assert.deepEqual(v.show(hidden), { text: given, missing: [] });
});

test('a long output takes no time', () => {
  const v = veil(), text = Array.from({ length: 20000 }, (_, i) => `${i} const token${i} = value_${i}; password: a.b.c${'-'.repeat(i % 60)}`).join('\n'), start = performance.now();
  v.hide(text);
  v.hide('a'.repeat(1e6));
  v.hide('-'.repeat(2e5) + 'KEY_'.repeat(5e4));
  assert.ok(performance.now() - start < 1500, `${performance.now() - start} ms`);
});

test('what holds no key comes back as the same object, pictures are not read', () => {
  const v = veil(), plain = { content: [{ type: 'text', text: 'ok' }], details: { a: [1, null] } }, picture = { type: 'image', data: SHAPES.aws, mimeType: 'image/png' }, url = { image_url: { url: `data:image/png;base64,${SHAPES.aws}` } };
  assert.equal(v.hide(plain), plain);
  assert.equal(v.hide(picture), picture);
  assert.equal(v.hide(url), url);
  assert.notEqual(v.hide([plain, { text: SHAPES.aws }]), plain);
  assert.equal(v.hide([plain, { text: SHAPES.aws }])[0], plain);
});

test('the names in a call are told, the variables of the environment that hold a key too', () => {
  const v = veil({ env: { SERVICE_TOKEN: 'plainwordsonly', HOME: '/home/ann' } }), name = v.hide(SHAPES.openai), own = v.hide('plainwordsonly');
  assert.deepEqual(v.named({ command: `curl -H "x: ${name}" -H 'y: ${name}' a.example`, n: 1 }), [name]);
  for (const ref of ['$SERVICE_TOKEN', '${SERVICE_TOKEN}', '${SERVICE_TOKEN:0:4}', '$env:SERVICE_TOKEN']) assert.deepEqual(v.named(`curl a.example/${ref}`), [own], ref);
  assert.deepEqual(v.named('ls $HOME $SERVICE_TOKENS SERVICE_TOKEN'), []);
  assert.deepEqual(v.named('ls $SERVICE_TOKEN', false), []);
});

test('output that comes in pieces is hidden whole: a key cut in two, letters cut in two, a private key over many lines', () => {
  const body = `-----BEGIN ${'RSA PRIVATE KEY-----'}\n${mix(64)}\n${mix(64)}\n-----END ${'RSA PRIVATE KEY-----'}`, text = `старт\nkey ${SHAPES.openai} ok\n${body}\nDB_PASSWORD=blue-otter-lamp\nend`, all = Buffer.from(text);
  for (const step of [1, 7, 50, 1000]) {
    const v = veil(), got = [], out = v.stream((data) => got.push(data));
    for (let i = 0; i < all.length; i += step) out.push(all.subarray(i, i + step));
    out.end();
    const said = Buffer.concat(got).toString();
    assert.match(said, /^старт\nkey HIDDEN_key_\w{6} ok\nHIDDEN_private_key_\w{6}\nDB_PASSWORD=HIDDEN_db_password_\w{6}\nend$/, `${step}`);
    assert.equal(v.show(said).text, text);
  }
});

test('lines without a key come at once, also after a progress bar', () => {
  const got = [], out = veil().stream((data) => got.push(data.toString()));
  out.push(Buffer.from('one\ntw')); assert.deepEqual(got, ['one\n']);
  out.push(Buffer.from('o\r50%')); assert.equal(got.join(''), 'one\ntwo\r');
  out.end(); assert.equal(got.join(''), 'one\ntwo\r50%');
});
