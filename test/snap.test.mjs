import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { inflateSync } from 'node:zlib';
import { PAPER, boxes, cells, clip, snap } from '../lib/snap.mjs';
import { createCover, createLook } from '../lib/cover.mjs';

const W = 17, H = 37, X = 4 * W, Y = 73, HIGH = Y + 44 + 27; // one cell, the first letter, a picture without a row
// reads our own png back: size and the colour of a pixel
function read(file) {
  assert.deepEqual([...file.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = {};
  for (let at = 8; at < file.length;) { const n = file.readUInt32BE(at); parts[file.toString('latin1', at + 4, at + 8)] = file.subarray(at + 8, at + 8 + n); at += n + 12; }
  const w = parts.IHDR.readUInt32BE(0), h = parts.IHDR.readUInt32BE(4), raw = inflateSync(parts.IDAT);
  assert.equal(raw.length, (w * 3 + 1) * h);
  return { w, h, parts, at: (x, y) => [...raw.subarray(y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3)] };
}
// how much ink a cell of the text holds
const inked = (p, col, row) => { let n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) n += p.at(X + col * W + x, Y + row * H + y)[0] - PAPER.night.paper[0]; return n; };

test('a line of the terminal is read with its colours, widths and marks', () => {
  const row = cells('\x1b[1m\x1b[38;2;1;2;3ma\x1b[22mb\x1b[39m \x1b]8;;https://a.example\x07c\x1b]8;;\x07\x1b[38;5;231;48;5;16m你\x1b[0m✅e\u0301');
  assert.deepEqual(row.map((c) => [c.ch, c.w]), [['a', 1], ['b', 1], [' ', 1], ['c', 1], ['你', 2], ['✓', 2], ['é', 1]]);
  assert.deepEqual([row[0].fg, row[0].bold, row[1].fg, row[1].bold, row[3].fg], [[1, 2, 3], true, [1, 2, 3], false, undefined]);
  assert.deepEqual([row[4].fg, row[4].bg, row[5].fg], [[255, 255, 255], [0, 0, 0], undefined]);
  assert.equal(cells('a\x07\u200db').length, 2);
});

test('the picture is as wide as its longest line, and every letter of it is drawn', () => {
  const text = 'The quick brown fox, съешь ещё ґ! àéîõüßøł €5 → ✓ · λ', got = snap([text, '']), p = read(got.png);
  assert.deepEqual([got.w, got.h, got.odd], [(text.length + 8) * W, HIGH + 2 * H, 0]);
  assert.deepEqual([p.w, p.h], [got.w, got.h]);
  [...text].forEach((ch, i) => assert.equal(inked(p, i, 0) > 0, ch !== ' ', ch));
  assert.equal(read(snap(['hi']).png).w, 56 * W);
  assert.equal(snap([`${'x'.repeat(50)}\x1b[38;2;1;2;3m${' '.repeat(12)}\x1b[0m`]).w, 58 * W);
  assert.equal(snap([`x\x1b[48;2;1;2;3m${' '.repeat(59)}\x1b[0m`]).w, 68 * W); // spaces with a colour behind them are seen
});

test('letters take the colour of the terminal, paper and ink follow its look', () => {
  for (const look of ['night', 'day']) {
    const p = read(snap(['\x1b[38;2;200;10;20m█\x1b[0m█'], { look }).png);
    assert.deepEqual([p.at(X + 5, Y + 5), p.at(X + W + 5, Y + 5), p.at(2, 2)], [[200, 10, 20], PAPER[look].ink, PAPER[look].paper]);
  }
  const p = read(snap(['\x1b[7m \x1b[0m\x1b[48;2;9;8;7m ']).png);
  assert.deepEqual([p.at(X + 5, Y + 5), p.at(X + W + 5, Y + 5)], [PAPER.night.ink, [9, 8, 7]]);
});

test('bold is darker than plain, slanted is not the same as straight', () => {
  const p = read(snap(['n\x1b[1mn\x1b[22m\x1b[3mn']).png), n = [0, 1, 2].map((i) => inked(p, i, 0));
  assert.ok(n[1] > n[0] * 1.1, String(n));
  assert.notEqual(n[2], n[0]);
});

test('lines meet from cell to cell, also the frame around it', () => {
  for (const ch of '│┃║╎─━═┌┐└┘├┤┬┴┼┯┷┿┳╸╭╮╰╯░▒▓█▀▄▌▐▖⠋') assert.ok(boxes(ch)?.length, ch);
  assert.equal(boxes('a'), null);
  const p = read(snap(['│', '┷', '──']).png), ink = (x, y) => String(p.at(x, y)) !== String(PAPER.night.paper);
  for (let y = Y; y < Y + H + H / 2; y++) assert.ok(ink(X + 8, y), `gap at ${y}`);
  for (let x = X; x < X + 2 * W; x++) assert.ok(ink(x, Y + 2 * H + 18), `gap at ${x}`);
  // the frame: as far from the edge on every side, closed at the corners, open only around the key and the name
  for (let y = 25; y < p.h - 25; y++) assert.ok(ink(25, y) && ink(p.w - 26, y), `frame ${y}`);
  for (const [x, y] of [[24, 25], [25, 24], [p.w - 25, 25], [24, p.h - 26], [p.w - 26, p.h - 25]]) assert.ok(!ink(x, y), `${x} ${y}`);
  const open = (y) => { const gaps = []; for (let x = 25; x < p.w - 25; x++) if (!ink(x, y)) gaps.push(x); return gaps; };
  const top = open(25), jump = top.findIndex((x, i) => i && x > top[i - 1] + 1);
  assert.deepEqual([top[0], jump, top.length], [51, 16, 32]); // the same air left and right of the key
  assert.ok(open(p.h - 26).length > 0);
});

test('a corner ends where the other line ends, nothing sticks out', () => {
  const edge = (ch, side) => { const all = boxes(ch); return side === 'left' ? Math.min(...all.map((b) => b[0])) : Math.max(...all.map((b) => b[0] + b[2])); };
  for (const [ch, side] of [['┌', 'left'], ['└', 'left'], ['├', 'left'], ['┏', 'left'], ['┐', 'right'], ['┘', 'right'], ['┤', 'right'], ['┛', 'right']]) {
    const up = boxes(ch).filter((b) => b[3] > b[2] || b[2] < 5);
    assert.equal(edge(ch, side), side === 'left' ? up[0][0] : up[0][0] + up[0][2], ch);
  }
});

test('one rail from top to bottom, the line of a code block ends with the longest row', () => {
  const same = (a, b) => assert.ok(snap(a).png.equals(snap(b).png), a[0]);
  same(['┃ a', '╎ b', '║ c'], ['│ a', '│ b', '│ c']);
  const long = 'x'.repeat(52);
  assert.equal(snap([`│ js ${'─'.repeat(70)}`, long]).w, (52 + 8) * W);
  same([`│ js ${'─'.repeat(70)}`, long], [`│ js ${'─'.repeat(47)}`, long]);
  assert.equal(snap(['─'.repeat(70)]).w, 78 * W); // a line of its own is no such line
});

test('findings stand apart, the rail goes through', () => {
  const rows = ['│ check', '│  1. one', '│     more', '│ 10. two', '┷ 2 findings'], tight = snap(rows), got = snap(rows, { loose: true }), p = read(got.png);
  assert.equal(got.h, tight.h + 3 * 12);
  for (let y = Y; y < Y + 4 * H + 36 + 18; y++) assert.notDeepEqual(p.at(X + 8, y), PAPER.night.paper, `gap at ${y}`);
});

test('what is covered is one tone, whatever the colour of its text', () => {
  const one = snap(['░░░░░░']).png;
  for (const s of ['\x1b[38;2;9;200;9m', '\x1b[4m', '\x1b[1m', '\x1b[2m']) assert.ok(snap([`${s}░░░░░░\x1b[0m`]).png.equals(one), JSON.stringify(s));
  assert.ok(snap(['\x1b[4;31m░░░░@░░░░\x1b[0m']).png.equals(snap(['░░░░@░░░░']).png));
});

test('letters we do not have are counted, an emoji only leaves its place empty', () => {
  assert.equal(snap(['你好 世界']).odd, 1);
  assert.equal(snap(['done 🎉 👩‍💻 ✅ ⚠️']).odd, 0);
  assert.ok(snap(['a long line of plain words with one 字 in it']).odd < 0.05);
});

test('a long answer is cut and says so', () => {
  const p = snap(Array.from({ length: 60 }, (_, i) => `${i}`));
  assert.equal(p.h, HIGH + 48 * H);
});

test('the picture is covered with the private look off, also where a value goes on in the next row', () => {
  const c = createCover({ home: '/Users/annlee', names: ['Ann Lee'], words: ['project otter'] });
  const B = '░░░░░░', M = '░░░░@░░░░';
  assert.deepEqual(c.all(['│ the plan for project', '│ otter is with Ann', '  Lee now']), [`│ the plan for ${B}`, `│ ${B} is with ${B}`, `  ${B} now`]);
  const wallet = `0x${'a1b2c3d4e5'.repeat(4)}`;
  assert.deepEqual(c.all([`\x1b[31m│\x1b[39m ${wallet.slice(0, 20)}`, `\x1b[31m│\x1b[39m ${wallet.slice(20)} ok`]), [`\x1b[31m│\x1b[39m 0x${B}`, `\x1b[31m│\x1b[39m ${B} ok`]);
  // one bar for one thing, its length says nothing
  assert.deepEqual(c.all(['by Ann Lee ann@lee.example, a.very.long.name@mail.host.example.']), [`by ${B} ${M}, ${M}.`]);
  assert.deepEqual(c.all(['ssh annlee@203.0.113.7', 'at github.com/leeworks/shop.']), [`ssh ${M}`, `at github.com/${B}.`]);
  assert.deepEqual(c.all(['\x1b[1mAnn \x1b[34mLee\x1b[0m went']), [`\x1b[1m${B}\x1b[34m\x1b[0m went`]);
  assert.deepEqual(c.all(['plain words', 'stay as they are', '']), ['plain words', 'stay as they are', '']);
  const table = ['│ ┌─────────┬──────────────────────┐', '│ │ Ann Lee │ ann@lee.example      │', '│ │ Bob     │ bob@a.example and Bo │', '│ │ annlee  │ x                    │'], got = c.all(table);
  assert.deepEqual(got, [table[0], `│ │ ${B}  │ ${M}            │`, `│ │ Bob     │ ${M} and Bo     │`, `│ │ ${B}  │ x                    │`]);
  assert.deepEqual(createCover({ words: ['zoé', 'abcdefghijk'] }).all(['│ │ zoé │ k │', '│ │ abcdefghijk │ zoé │']), ['│ │ ░░░ │ k │', `│ │ ${B}      │ ░░░ │`]);
});

test('the picture is covered while the look is off', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-snap-')), look = createLook({ file: path.join(dir, 'private.json'), who: () => ({ home: '/home/annlee' }) });
  look.load();
  assert.deepEqual([look.on, look.line('annlee'), look.all(['annlee'])], [false, 'annlee', ['░░░░░░']]);
});

test('the clipboard gets the picture where there is one, not the one of a far computer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-clip-')), file = path.join(dir, "a 'b.png"), ran = [];
  fs.writeFileSync(file, 'x');
  const run = (end) => (bin, args, o) => { ran.push([bin, args, o]); const child = new EventEmitter(); setImmediate(() => end === 'none' ? child.emit('error', new Error('ENOENT')) : child.emit('exit', end)); return child; };
  assert.equal(await clip(file, { platform: 'darwin', env: {}, run: run(0) }), true);
  assert.deepEqual([ran[0][0], ran[0][1].at(-1)], ['osascript', file]);
  assert.equal(await clip(file, { platform: 'win32', env: {}, run: run(0) }), true);
  assert.deepEqual([ran[1][0], ran[1][2].env.LLM_KEY_SNAP, ran[1][1].join(' ').includes(file)], ['powershell', file, false]);
  assert.equal(await clip(file, { platform: 'linux', env: { WAYLAND_DISPLAY: 'w' }, run: run(1) }), false);
  assert.equal(await clip(file, { platform: 'linux', env: { DISPLAY: ':0' }, run: run('none') }), false);
  assert.deepEqual(ran.slice(2).map((r) => r[0]), ['wl-copy', 'xclip']);
  assert.equal(await clip(file, { platform: 'linux', env: {}, run: run(0) }), false);
  assert.equal(await clip(file, { platform: 'darwin', env: { SSH_CONNECTION: 'x' }, run: run(0) }), false);
  assert.equal(ran.length, 4);
  assert.equal(await clip(file, { platform: 'linux', env: { SSH_CONNECTION: 'x', DISPLAY: 'localhost:10.0' }, run: run(0) }), true);
});
