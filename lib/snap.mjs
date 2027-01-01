// a picture of an answer, drawn here: no screenshot, no browser, nothing of the other windows in it
import fs from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { spawn } from 'node:child_process';
import { ESCAPE, WIDE } from './cover.mjs';

export const PAPER = { night: { paper: [14, 14, 16], ink: [232, 232, 230], line: [98, 98, 101], text: [146, 146, 149], accent: [130, 162, 253] }, day: { paper: [250, 250, 248], ink: [26, 26, 28], line: [136, 136, 139], text: [100, 100, 102], accent: [49, 78, 234] } };
const W = 17, H = 37, EM = W / 300, BASE = 29; // one cell, one half font unit, where the letters stand
const SAME = { '✔': '✓', '✅': '✓', '☑': '✓', '✘': '✗', '❌': '✗', '✖': '✗', '‑': '-', '‐': '-', '⏺': '●', '⚫': '●', '⚪': '○', '➜': '→', '➔': '→', '➡': '→', '∙': '·', '⋅': '·', '―': '—', '★': '◆', '☆': '◇', '⚠': '!', 'Ѐ': 'È', 'ѐ': 'è' };
const BASIC = [[40, 40, 42], [226, 112, 104], [52, 165, 112], [232, 180, 90], [130, 162, 253], [185, 162, 255], [90, 190, 200], [200, 200, 202]];
const fixed = (n) => n < 16 ? BASIC[n % 8] : n < 232 ? [36, 6, 1].map((k) => { const v = Math.floor((n - 16) / k) % 6; return v && 55 + v * 40; }) : [8 + (n - 232) * 10, 8 + (n - 232) * 10, 8 + (n - 232) * 10];

// a line of a terminal as cells: letter, width, colours, bold and so on
export function cells(line) {
  const out = [];
  let s = {}, from = 0;
  const take = (text) => {
    for (const { segment } of new Intl.Segmenter().segment(text)) {
      const sign = [...segment][0];
      if (/\p{Cc}|\p{Cf}|\p{M}/u.test(sign)) continue;
      const ch = SAME[sign] || segment.replace(/\ufe0f/g, '').normalize('NFC');
      out.push({ ...s, ch, w: WIDE.test(sign) || /\p{Emoji_Presentation}/u.test(sign) || segment.includes('\ufe0f') ? 2 : 1 });
    }
  };
  for (const m of line.matchAll(ESCAPE)) {
    take(line.slice(from, m.index)); from = m.index + m[0].length;
    if (!/^\x1b\[[\d;:]*m$/.test(m[0])) continue;
    const codes = m[0].slice(2, -1).split(/[;:]/).map(Number);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i], side = c < 40 ? 'fg' : 'bg';
      if (c === 38 || c === 48) { if (codes[i + 1] === 2) { s = { ...s, [side]: codes.slice(i + 2, i + 5) }; i += 4; } else { s = { ...s, [side]: fixed(codes[i + 2]) }; i += 2; } }
      else if (c === 0) s = {};
      else if (c >= 30 && c < 38 || c >= 40 && c < 48) s = { ...s, [side]: BASIC[c % 10] };
      else if (c >= 90 && c < 98 || c >= 100 && c < 108) s = { ...s, [c < 100 ? 'fg' : 'bg']: BASIC[c % 10] };
      else if (c === 39 || c === 49) s = { ...s, [side]: undefined };
      else if (c === 22) s = { ...s, bold: false, dim: false };
      else { const k = { 1: ['bold', true], 2: ['dim', true], 3: ['italic', true], 4: ['under', true], 7: ['turned', true], 9: ['struck', true], 23: ['italic', false], 24: ['under', false], 27: ['turned', false], 29: ['struck', false] }[c]; if (k) s = { ...s, [k[0]]: k[1] }; }
    }
  }
  take(line.slice(from));
  return out;
}
const MOST = 48;
const width = (row) => row.reduce((n, c) => n + c.w, 0);

// how much of each pixel a shape covers, from the signed area left of its edges
function fill(path, slant) {
  const area = new Float32Array((W * 2 + 2) * H), row = W * 2 + 2, out = new Float32Array(area.length);
  const edge = (x0, y0, x1, y1) => {
    if (y0 === y1) return;
    const dir = y0 < y1 ? 1 : -1;
    if (dir < 0) [x0, y0, x1, y1] = [x1, y1, x0, y0];
    const dx = (x1 - x0) / (y1 - y0);
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) {
      const top = Math.max(y, y0), end = Math.min(y + 1, y1), a = x0 + (top - y0) * dx, b = x0 + (end - y0) * dx, high = (end - top) * dir;
      const lo = Math.min(Math.max(Math.min(a, b), 0), row - 2), hi = Math.min(Math.max(Math.max(a, b), 0), row - 2), first = Math.floor(lo), last = Math.floor(hi);
      let left = 0;
      for (let x = first; x <= last; x++) {
        // the part of the edge inside this column, and the area right of it here
        const from = Math.max(lo, x), to = Math.min(hi, x + 1), part = hi === lo ? 1 : (to - from) / (hi - lo), mid = (from + to) / 2 - x;
        const here = high * part * (1 - mid);
        area[y * row + x] += here + left; left = high * part * mid;
      }
      area[y * row + last + 1] += left;
    }
  };
  const at = (x, y) => [1 + (x + (slant ? y * 0.2 : 0)) * EM, BASE - y * EM];
  let now, start;
  for (const [, op, rest] of path.matchAll(/([MLQ])([^MLQ]+)/g)) {
    const v = rest.split(' ').map(Number), end = at(...v.slice(-2));
    if (op === 'M') { if (start) edge(...now, ...start); start = end; }
    else if (op === 'L') edge(...now, ...end);
    else { const mid = at(v[0], v[1]), [a, b] = now; let was = now; for (let i = 1; i <= 6; i++) { const t = i / 6, u = 1 - t, p = [u * u * a + 2 * u * t * mid[0] + t * t * end[0], u * u * b + 2 * u * t * mid[1] + t * t * end[1]]; edge(...was, ...p); was = p; } }
    now = end;
  }
  if (start) edge(...now, ...start);
  for (let y = 0; y < H; y++) for (let x = 0, sum = 0; x < row; x++) { sum += area[y * row + x]; out[y * row + x] = Math.min(1, Math.abs(sum)); }
  return { row, out };
}

// lines and blocks join from cell to cell, so they are drawn as boxes: [x, y, width, height, how dark]
const ARMS = { '─': 'rl', '━': 'RL', '│': 'ud', '┃': 'UD', '┌': 'rd', '╭': 'rd', '┐': 'ld', '╮': 'ld', '└': 'ru', '╰': 'ru', '┘': 'lu', '╯': 'lu', '├': 'rud', '┤': 'lud', '┬': 'rld', '┴': 'rlu', '┼': 'rlud', '┯': 'RLd', '┷': 'RLu', '┿': 'RLud', '┳': 'RLD', '┻': 'RLU', '┣': 'RUD', '┫': 'LUD', '╋': 'RLUD', '┏': 'RD', '┓': 'LD', '┗': 'RU', '┛': 'LU', '╸': 'L', '╺': 'R', '╹': 'U', '╻': 'D', '╴': 'l', '╶': 'r', '╵': 'u', '╷': 'd' };
const PAIR = { '═': 'rl', '║': 'ud', '╔': 'rd', '╗': 'ld', '╚': 'ru', '╝': 'lu', '╠': 'rud', '╣': 'lud', '╦': 'rld', '╩': 'rlu', '╬': 'rlud' };
export function boxes(ch) {
  const cx = W / 2, cy = Math.round(H / 2);
  if (ARMS[ch]) {
    const thick = (a) => a < 'a' ? 4 : 2, most = (of) => Math.max(0, ...[...ARMS[ch]].filter((a) => of.includes(a.toLowerCase())).map(thick)), up = most('ud'), flat = most('lr'), left = Math.round(cx - up / 2), top = cy - flat / 2;
    return [...ARMS[ch]].map((a) => { const t = thick(a), x = Math.round(cx - t / 2), y = cy - t / 2; return { l: [0, y, left + (up || 1), t], r: [left, y, W - left, t], u: [x, 0, t, top + flat], d: [x, top, t, H - top] }[a.toLowerCase()]; });
  }
  if (PAIR[ch]) return [...PAIR[ch]].flatMap((a) => [-3, 2].map((o) => ({ l: [0, cy + o, cx + 3, 2], r: [cx - 3, cy + o, W - cx + 3, 2], u: [Math.round(cx) + o, 0, 2, cy + 3], d: [Math.round(cx) + o, cy - 3, 2, H - cy + 3] })[a]));
  const dash = { '╎': 2, '╏': 2, '┆': 3, '┇': 3, '┊': 4, '┋': 4 }[ch];
  if (dash) return Array.from({ length: dash }, (_, i) => [8, Math.round((i + 0.22) * H / dash), 2, Math.round(0.56 * H / dash)]);
  const flat = { '╌': 2, '┄': 3, '┈': 4 }[ch];
  if (flat) return Array.from({ length: flat }, (_, i) => [Math.round((i + 0.2) * W / flat), cy - 1, Math.round(0.6 * W / flat), 2]);
  if (ch === '░') return [[0, 6, W, 27, 0.3]]; // what /private covers: a quiet bar
  const dark = { '▒': 0.5, '▓': 0.75, '█': 1 }[ch];
  if (dark) return [[0, 0, W, H, dark]];
  const code = ch.codePointAt(0);
  if (code === 0x2580) return [[0, 0, W, cy]];
  if (code > 0x2580 && code < 0x2588) { const h = (code - 0x2580) / 8 * H; return [[0, H - h, W, h]]; }
  if (code > 0x2588 && code < 0x2590) return [[0, 0, (0x2590 - code) / 8 * W, H]];
  if (code === 0x2590) return [[cx, 0, cx, H]];
  if (code >= 0x2596 && code <= 0x259f) return [[0, 0], [cx, 0], [0, cy], [cx, cy]].filter((_, i) => [4, 8, 1, 13, 9, 7, 11, 2, 6, 14][code - 0x2596] >> i & 1).map(([x, y]) => [x, y, cx, y ? H - cy : cy]);
  if (code > 0x2800 && code < 0x2900) return [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]].filter((_, i) => code - 0x2800 >> i & 1).map(([x, y]) => [3 + x * 7, 6 + y * 7, 4, 4]);
  return null;
}

export function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const part = (name, data) => { const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length); b.write(name, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, -4)), data.length + 8); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2], 8);
  // 144 dots an inch: pasted into a document it is as large as it was on the screen
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('pHYs', Buffer.from([0, 0, 0x16, 0x25, 0, 0, 0x16, 0x25, 1])), part('IDAT', deflateSync(raw, { level: 9 })), part('IEND', Buffer.alloc(0))]);
}

// the lines in a frame of their own: our key sits on the line at the top, the name in the line at the bottom
const SIDE = 25, TEXT = 73, GAP = 17, AIR = 12; // the frame from the edge, the first row from the top, the air around the key and the name, the air between findings
let glyphs;
export function snap(rows, { look = 'night', name = 'npx llm-key', least = 48, loose = false } = {}) {
  glyphs ??= JSON.parse(fs.readFileSync(new URL('../term/glyphs.json', import.meta.url), 'utf8'));
  const c = PAPER[look], body = (rows.length > MOST ? [...rows.slice(0, MOST - 1), `\x1b[38;2;${c.text.join(';')}m  ⋯ ${rows.length - MOST + 1} more lines`] : rows).map(cells);
  for (const row of body) {
    if (row[0] && '┃║╎┆┊'.includes(row[0].ch)) row[0].ch = '│'; // one rail from top to bottom
    while (row.at(-1)?.ch === ' ' && !row.at(-1).bg && !row.at(-1).turned) row.pop(); // a terminal fills its rows with spaces
  }
  // the line beside the name of a language ends where the longest row ends
  const rule = (row) => { let n = row.length; while (row[n - 1]?.ch === '─') n--; return row.length - n > 2 && n && row[n - 1].ch === ' ' ? n : 0; };
  const inner = Math.max(least, ...body.map((row) => width(row.slice(0, rule(row) || row.length))));
  for (const row of body) if (rule(row)) while (width(row) > inner) row.pop();
  // findings stand a little apart, so the eye counts them
  let next = TEXT;
  const tops = body.map((row, i) => { if (loose && i && /^(│ +\d+\. |┷)/.test(row.map((cell) => cell.ch).join(''))) next += AIR; next += H; return next - H; });
  const w = (inner + 8) * W, foot = next + 44, h = foot + 2 + SIDE, rgb = Buffer.alloc(w * h * 3), kept = new Map();
  for (let i = 0; i < rgb.length; i += 3) rgb.set(c.paper, i);
  const mix = (x, y, tone, k) => { if (k <= 0 || x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 3; for (let n = 0; n < 3; n++) rgb[i + n] = Math.round(rgb[i + n] + (tone[n] - rgb[i + n]) * k); };
  const box = (x, y, [bx, by, bw, bh, dark = 1], tone) => { const x1 = bx + bw, y1 = by + bh; for (let j = Math.floor(by); j < y1; j++) for (let i = Math.floor(bx); i < x1; i++) mix(x + i, y + j, tone, dark * (Math.min(i + 1, x1) - Math.max(i, bx)) * (Math.min(j + 1, y1) - Math.max(j, by))); };
  let odd = 0, all = 0;
  const letter = (cell, x, y) => {
    let fg = cell.fg || (ARMS[cell.ch] ? c.line : c.ink), bg = cell.bg;
    if (cell.turned) [fg, bg] = [bg || c.paper, fg];
    if (cell.dim) fg = fg.map((v, i) => Math.round(v * 0.6 + c.paper[i] * 0.4));
    if (bg) box(x, y, [0, 0, W * cell.w, H], bg);
    if (cell.under) box(x, y, [0, BASE + 3, W * cell.w, 2], fg);
    if (cell.struck) box(x, y, [0, BASE - 10, W * cell.w, 2], fg);
    if (!cell.ch.trim() || /^\p{Extended_Pictographic}/u.test(cell.ch) && !glyphs.plain[cell.ch]) return; // an emoji leaves its place empty
    all++;
    const parts = boxes(cell.ch);
    if (parts) { const solid = parts.length > 1 && ARMS[cell.ch]; if (!solid) { for (const p of parts) box(x, y, p, fg); return; } const hit = new Set(); for (const [bx, by, bw, bh] of parts) for (let j = Math.floor(by); j < by + bh; j++) for (let i = Math.floor(bx); i < bx + bw && i < W; i++) hit.add(j * W + i); for (const n of hit) mix(x + n % W, y + Math.floor(n / W), fg, 1); return; }
    const path = cell.bold && glyphs.bold[cell.ch] || glyphs.plain[cell.ch] || glyphs.plain[cell.ch.normalize('NFD')[0]];
    if (!path) { odd++; for (const p of [[3, 9, W * cell.w - 6, 2], [3, 27, W * cell.w - 6, 2], [3, 11, 2, 16], [W * cell.w - 5, 11, 2, 16]]) box(x, y, p, fg.map((v, i) => Math.round((v + c.paper[i]) / 2))); return; }
    const key = `${cell.italic ? 1 : 0}${path}`, shape = kept.get(key) || fill(path, cell.italic); kept.set(key, shape);
    for (let j = 0; j < H; j++) for (let i = 0; i < shape.row; i++) mix(x + i - 1, y + j, fg, shape.out[j * shape.row + i]);
  };
  // what is covered: one quiet bar with soft ends, the same tone wherever it stands
  const bar = (x, y, long) => { for (let j = 0; j < 27; j++) { const off = Math.max(0, 4 - j, j - 22), cut = off && 5 - Math.sqrt(25 - off * off); box(x, y + 5 + j, [cut, 0, long - cut * 2, 1], c.line); } };
  const write = (row, x, y) => {
    for (let i = 0; i < row.length; i++) {
      let long = 0;
      while (row[i + long]?.ch === '░') long++;
      if (long) { bar(x, y, long * W); x += long * W; i += long - 1; all += long; continue; }
      const held = row[i].ch === '@' && (row[i - 1]?.ch === '░' || row[i + 1]?.ch === '░');
      letter(held ? { ch: '@', w: 1, fg: c.text } : row[i], x, y); x += row[i].w * W;
    }
  };
  const of = (text, fg, bold) => [...text].map((ch) => ({ ch, w: 1, fg, bold })), line = (...at) => box(0, 0, at, c.line), right = w - SIDE - 2, at = right - 2 * W - GAP - name.length * W;
  line(SIDE, SIDE, 2, foot + 2 - SIDE); line(right, SIDE, 2, foot + 2 - SIDE);
  line(SIDE, SIDE, 4 * W - GAP - SIDE, 2); line(4 * W + 5.5 * W + 1 + GAP, SIDE, right - 9.5 * W - 1 - GAP, 2);
  line(SIDE, foot, at - GAP - SIDE, 2); line(right - 2 * W, foot, 2 * W, 2);
  write(of('●━━┳┳╸', c.accent), 4 * W, SIDE - 18); write(of(name, c.text, true), at, foot - 18);
  odd = all = 0;
  body.forEach((row, i) => { const air = tops[i] - (tops[i - 1] ?? tops[i] - H) - H; if (air) line(4 * W + 8, tops[i] - air, 2, air); write(row, 4 * W, tops[i]); });
  return { png: png(w, h, rgb), w, h, odd: odd / (all || 1) };
}

// the picture itself goes into the clipboard, where there is one
export function clip(file, { platform = process.platform, env = process.env, run = spawn } = {}) {
  const far = platform !== 'linux' && (env.SSH_CONNECTION || env.SSH_TTY); // the clipboard of a far computer helps nobody, a forwarded display is the one in front of the person
  const how = far ? null : platform === 'darwin' ? ['osascript', ['-e', 'on run a', '-e', 'set the clipboard to (read (POSIX file (item 1 of a)) as «class PNGf»)', '-e', 'end run', file]]
    : platform === 'win32' ? ['powershell', ['-NoProfile', '-STA', '-Command', 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; [Windows.Forms.Clipboard]::SetImage([Drawing.Image]::FromFile($env:LLM_KEY_SNAP))']]
      : env.WAYLAND_DISPLAY ? ['wl-copy', ['--type', 'image/png']] : env.DISPLAY ? ['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-i', file]] : null;
  if (!how) return Promise.resolve(false);
  return new Promise((done) => {
    const input = how[0] === 'wl-copy' ? fs.openSync(file, 'r') : 'ignore', child = run(how[0], how[1], { stdio: [input, 'ignore', 'ignore'], env: { ...env, LLM_KEY_SNAP: file }, timeout: 8000 });
    if (input !== 'ignore') fs.closeSync(input);
    child.once('error', () => done(false)); child.once('exit', (code) => done(code === 0));
  });
}
