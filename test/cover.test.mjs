import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCover, createLook, owners } from '../lib/cover.mjs';
import { onlyOwner } from './helpers.mjs';

const cover = (o = {}) => createCover({ home: '/Users/annlee', host: 'anns-macbook.local', names: ['Ann Lee-Müller', 'ann@lee.example', 'leeworks'], words: ['Project Otter'], ...o });
const hex = (n) => 'a1b2c3d4e5f60718'.repeat(8).slice(0, n);

test('what tells who you are is covered, its shape and its width stay', () => {
  const c = cover();
  for (const [text, want] of [
    ['write to bob.ray+x@mail.example.com now', 'write to ░░░.░░░+░@░░░░.░░░░░░░.░░░ now'],
    ['ssh deploy@203.0.113.7 -p 22', 'ssh ░░░░░░@░░░.░.░░░.░ -p 22'],
    ['cd /Users/annlee/work/shop', 'cd /Users/░░░░░░/work/shop'],
    ['/home/bob/x C:\\Users\\bob\\x', '/home/░░░/x C:\\Users\\░░░\\x'],
    ['annlee  staff  12 May', '░░░░░░  staff  12 May'],
    ['Author: Ann Lee-Müller <ann@lee.example>', 'Author: ░░░ ░░░-░░░░░░ <░░░@░░░.░░░░░░░>'],
    ['on anns-macbook.local and anns-macbook', 'on ░░░░-░░░░░░░.░░░░░ and ░░░░-░░░░░░░'],
    ['git@github.com:leeworks/shop.git https://github.com/someone/else', 'git@github.com:░░░░░░░░/░░░░.░░░ https://github.com/░░░░░░░/░░░░'],
    [`to 0x${hex(40)} ok`, `to 0x${'░'.repeat(40)} ok`],
    ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', `░░░${'░'.repeat(39)}`],
    ['7EqQdEULxWcraVx3mXKFjc84LhCkMGZCkRuDpvcMwJeK', '░'.repeat(44)],
    ['id 11111111-2222-3333-4444-555555555555', 'id ░░░░░░░░-░░░░-░░░░-░░░░-░░░░░░░░░░░░'],
    [`session ${hex(32)}`, `session ${'░'.repeat(32)}`],
    ['2001:db8:85a3:8d3:1319:8a2e:370:7348 and fe80::1ff:fe23:4567:890a', '░░░░:░░░:░░░░:░░░:░░░░:░░░░:░░░:░░░░ and ░░░░::░░░:░░░░:░░░░:░░░░'],
    ['call +49 170 1234567', 'call +░░ ░░░ ░░░░░░░'],
    ['the project otter starts', 'the ░░░░░░░ ░░░░░ starts'],
  ]) assert.equal(c(text), want);
});

test('ordinary work stays readable', () => {
  const c = cover();
  for (const text of [
    'npm i react@18.2.0 @scope/pkg@1.2.3', 'http://localhost:3000/a 127.0.0.1:8080 0.0.0.0 ::1', `commit ${hex(40)}`, '12:34:56 took 3.4s', 'std::vector<int> a::b', 'the annleex and lee', 'version 1.2.3 and 10.0.1', 'https://example.com/docs/a.html', '@media (min-width: 40rem)', 'Users/readme.md', 'sum += 12345678901', 'https://github.com/features', 'const aVeryLongCamelCaseNameOfAFunctionHere = 1;', 'a@b',
  ]) assert.equal(c(text), text);
});

test('colours inside the text do not hide it from us and stay where they were', () => {
  const c = cover();
  assert.equal(c('\x1b[32m"bob@\x1b[1mmail.example\x1b[0m" ok'), '\x1b[32m"░░░@\x1b[1m░░░░.░░░░░░░\x1b[0m" ok');
  assert.equal(c('\x1b]8;;https://a.example\x07link\x1b]8;;\x07 annlee'), '\x1b]8;;https://a.example\x07link\x1b]8;;\x07 ░░░░░░');
  for (const end of ['\x07', '\x1b\\']) assert.equal(c(`\x1b]8;;mailto:bob@mail.example${end}write\x1b]8;;${end} \x1b]8;id=1;file:///Users/annlee/a${end}a\x1b]8;;${end}`), `\x1b]8;;${end}write\x1b]8;;${end} \x1b]8;;${end}a\x1b]8;;${end}`);
  const picture = `\x1b_Gf=100;${hex(64)}\x1b\\`;
  assert.equal(c(picture), picture);
});

test('a wide letter is covered as wide as it is', () => {
  assert.equal(cover({ names: ['李雷雷'] })('by 李雷雷 today'), 'by ░░░░░░ today');
});

test('a user name that everybody has is no secret, short ones are left alone', () => {
  const c = cover({ home: '/home/ubuntu', host: 'pc', names: ['al', ''], words: [] });
  for (const text of ['ubuntu 24.04', 'a pc of al']) assert.equal(c(text), text);
  assert.equal(c('/home/ubuntu/app'), '/home/░░░░░░/app');
});

test('the private look is kept: on, off and the words of the person survive a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-cover-')), file = path.join(dir, 'private.json'), start = () => { const l = createLook({ file, who: () => ({ home: '/home/annlee', host: 'box', names: ['Ann Lee'] }) }); l.load(); return l; };
  try {
    const a = start();
    assert.deepEqual([a.on, a.line('Ann Lee')], [false, 'Ann Lee']);
    assert.match(a.run(''), /look on/);
    assert.equal(a.line('Ann Lee, Otter'), '░░░ ░░░, Otter');
    assert.match(a.run('Otter'), /1 entry/);
    assert.equal(a.line('Ann Lee, Otter'), '░░░ ░░░, ░░░░░');
    onlyOwner(file);
    const b = start();
    assert.deepEqual([b.on, b.words, b.line('otter')], [true, ['Otter'], '░░░░░']);
    assert.match(b.run('otter'), /1 entry/);
    assert.match(b.run('off'), /look off/);
    assert.equal(b.line('otter'), 'otter');
    // another window has changed the list in the meantime: nothing of it is lost
    assert.match(a.run('big plan'), /2 entries/);
    assert.match(a.run('-OTTER'), /1 entry/);
    assert.deepEqual([start().words, a.line('otter big plan')], [['big plan'], 'otter ░░░ ░░░░']);
    assert.match(a.run('-nobody'), /not in your list/);
    assert.match(a.run('x'), /two letters/);
    assert.deepEqual(start().words, ['big plan']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a broken file of the private look does not stop the terminal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-cover-')), file = path.join(dir, 'private.json');
  try {
    for (const text of ['', '{', 'null', '[]', '{"on":1,"words":"x"}', '{"on":true,"words":[1,null,"  ","Otter"]}']) {
      fs.writeFileSync(file, text);
      const l = createLook({ file, who: () => ({}) }); l.load();
      assert.equal(l.line('an Otter'), text.includes('Otter') ? 'an ░░░░░' : 'an Otter', text);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the owner of a remote is a name as well', () => {
  assert.deepEqual(owners('origin\tgit@github.com:leeworks/shop.git (fetch)\norigin\tgit@github.com:leeworks/shop.git (push)\nmine\thttps://git.example/ann-lee/shop (fetch)\nx\t/srv/git/shop.git (fetch)\ny\tssh://git@git.example:22/team/shop.git (fetch)\n'), ['leeworks', 'ann-lee', 'team']);
  assert.deepEqual(owners(''), []);
});
