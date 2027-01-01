// the private look: what tells who a person is, is covered on the screen. letters become grain, width and signs stay, nothing but the picture changes
import fs from 'node:fs';

const COMMON = new Set(['user', 'users', 'root', 'admin', 'guest', 'test', 'demo', 'node', 'ubuntu', 'debian', 'runner', 'vagrant', 'docker', 'home', 'work', 'build', 'local', 'localhost', 'macbook', 'desktop', 'laptop', 'unknown', 'main', 'default']);
export const ESCAPE = /\x1b(?:\[[0-9;:?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|_[^\x1b]*\x1b\\)/g;
export const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]|[\u{20000}-\u{3fffd}]/u;
const LINK = /\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]+)(\x07|\x1b\\)/g;
// every rule covers its last group
const RULES = [
  /(?<![\w@/])([\w.+-]+@(?:[\w-]+\.)+[a-z]{2,24})(?![\w@])(?<!git@git(?:hub|lab)\.com)/gi,
  /(?<![\w@/])([\w.+-]+)@(?=(?:\d{1,3}\.){3}\d{1,3}(?![\w.]))/g,
  /(?<![\w.])(?!127\.|0\.0\.0\.0)((?:\d{1,3}\.){3}\d{1,3})(?![\w.])/g,
  /(?<![\w:])((?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:)+(?::[0-9a-f]{1,4}){2,7})(?![\w:])/gi,
  /(?:^|[^\w])(?:\/Users|\/home|[A-Z]:\\Users)[/\\]([^/\\\s:"'`)]+)/g,
  /\bgit(?:hub|lab)\.com[:/]([\w.-]+\/[\w.-]+)/g,
  /\b0x([0-9a-f]{12,})/gi,
  /\b(bc1[a-z0-9]{20,60})\b/g,
  /(?<![\w/+=.-])((?=[1-9A-HJ-NP-Za-km-z]*\d[1-9A-HJ-NP-Za-km-z]*\d)(?=[a-z1-9]*[A-HJ-NP-Z])(?=[A-Z1-9]*[a-km-z])[1-9A-HJ-NP-Za-km-z]{32,44})(?![\w/+=-])/g,
  /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi,
  /\b([0-9a-f]{32}|[0-9a-f]{64})\b/gi,
  /(?<![\w+])\+(\d{1,3}[ -]?\(?\d{2,4}\)?(?:[ -]?\d{2,7}){2,4})(?!\w)/g,
];
const literal = (text, flags) => new RegExp(`(?<![\\p{L}\\p{N}_])(${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s')})(?![\\p{L}\\p{N}_])`, flags);

export function createCover({ home = '', host = '', names = [], words = [] }) {
  const user = home.split(/[/\\]/).pop(), known = [user, host, host.split('.')[0], ...names].filter((n) => n && [...n].length >= 3 && !COMMON.has(n.toLowerCase()));
  const rules = [...RULES, ...[...new Set([...known, ...words.filter((w) => w.trim())])].map((n) => literal(n.trim(), 'giu'))];
  // where the signs to cover stand in a text
  const spans = (text) => rules.flatMap((rule) => [...text.matchAll(rule)].map((m) => { const start = m.index + m[0].lastIndexOf(m[1]); return [start, start + m[1].length]; }));
  const find = (text) => { const hit = new Set(); for (const [from, to] of spans(text)) for (let i = from; i < to; i++) hit.add(i); return hit; };
  // the text without its colours, and where each of its signs stands in the line
  const bare = (line) => {
    let plain = '', from = 0;
    const at = [], take = (to) => { for (let i = from; i < to; i++) { plain += line[i]; at.push(i); } };
    for (const m of line.matchAll(ESCAPE)) { take(m.index); from = m.index + m[0].length; }
    take(line.length);
    return { plain, at };
  };
  const grain = (line, hit) => {
    if (!hit.size) return line;
    let out = '';
    for (let i = 0; i < line.length;) { const sign = String.fromCodePoint(line.codePointAt(i)); out += hit.has(i) && /[\p{L}\p{N}_]/u.test(sign) ? WIDE.test(sign) ? '░░' : '░' : sign; i += sign.length; }
    return out;
  };
  const picture = (line) => line.includes('\x1b_') || line.includes('\x1b]1337;');
  // a terminal shows the address of a link under the mouse: the link goes, its text stays
  const unlinked = (line) => line.replace(LINK, (all, url, end) => find(url).size ? `\x1b]8;;${end}` : all);
  const cover = (line) => {
    if (picture(line)) return line;
    line = unlinked(line);
    const { plain, at } = bare(line);
    return grain(line, new Set([...find(plain)].map((i) => at[i])));
  };
  // one bar for one thing, always of the same length: how long a name is stays covered too. the columns of a table stay where they are
  const bars = ({ text, plain, at, hit }) => {
    const all = [];
    for (let [from, to] of hit.sort((a, b) => a[0] - b[0])) { if (plain[to - 1] === '.') to--; const was = all.at(-1); if (was && (from <= was[1] || plain.slice(was[1], from) === '@')) was[1] = Math.max(was[1], to); else all.push([from, to]); }
    const size = (t) => [...t].reduce((n, sign) => n + (WIDE.test(sign) ? 2 : 1), 0), put = new Map(), gone = new Set();
    let late = 0;
    all.forEach(([from, to], n) => {
      const was = plain.slice(from, to), wall = /[│┃║]/.exec(plain.slice(to)), long = size(was);
      let bar = was.includes('@') ? '░░░░@░░░░' : '░░░░░░';
      if (wall && bar.length > long + late) bar = '░'.repeat(long);
      for (let i = from; i < to; i++) gone.add(at[i]);
      put.set(at[from], bar);
      if (!wall) return;
      late += long - bar.length;
      const end = to + wall.index;
      if (!all[n + 1] || all[n + 1][0] > end) { put.set(at[end], ' '.repeat(late)); late = 0; }
    });
    let out = '';
    for (let i = 0; i < text.length; i++) out += (put.get(i) || '') + (gone.has(i) ? '' : text[i]);
    return out;
  };
  // lines that belong together, for a picture that leaves the computer: a value that breaks at the end of a row is found too
  cover.all = (lines) => {
    const rows = lines.map((line) => { const text = picture(line) ? '' : unlinked(line), { plain, at } = bare(text); return { text, plain, at, hit: spans(plain) }; });
    rows.forEach((row, n) => {
      const next = rows[n + 1]; if (!next) return;
      const head = row.plain.trimEnd(), lead = /^[\s╎│┃║]*/.exec(next.plain)[0].length, tail = next.plain.slice(lead);
      if (head && tail) for (const gap of ['', ' ']) for (const [from, to] of spans(head + gap + tail)) {
        const start = head.length + gap.length;
        if (from < head.length) row.hit.push([from, Math.min(to, head.length)]);
        if (to > start) next.hit.push([Math.max(from, start) - start + lead, to - start + lead]);
      }
    });
    return rows.map(bars);
  };
  return cover;
}

// the owners in what "git remote -v" says
export const owners = (text) => [...new Set([...text.matchAll(/^\S+\t(?:\w+:\/\/[^/\s]+\/|[^/\s]+:)([\w.-]+)\//gm)].map((m) => m[1]))];

// on or off and the words of the person, in one file: the next start is covered from its first line
export function createLook({ file, who }) {
  let state = { on: false, words: [] }, cover = null;
  const load = () => {
    let s; try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    state = { on: s?.on === true, words: (Array.isArray(s?.words) ? s.words : []).filter((w) => typeof w === 'string' && w.trim()) };
    cover = state.on ? createCover({ ...who(), words: state.words }) : null;
  };
  const keep = (next) => { load(); fs.writeFileSync(file, `${JSON.stringify(next(state), null, 2)}\n`, { mode: 0o600 }); load(); };
  const entries = () => `${state.words.length} ${state.words.length === 1 ? 'entry' : 'entries'}`, same = (word) => (w) => w.toLowerCase() === word.toLowerCase();
  return {
    get on() { return state.on; }, get words() { return state.words; }, load,
    line: (text) => cover ? cover(text) : text,
    all: (lines) => { load(); return createCover({ ...who(), words: state.words }).all(lines); }, // covered, also while the look is off
    run(arg) {
      if (['', 'on', 'off'].includes(arg)) { const on = arg ? arg === 'on' : !state.on; keep((s) => ({ ...s, on })); return on ? 'private look on · only this screen is covered, the model still sees everything' : 'private look off'; }
      if (arg.startsWith('-')) {
        const word = arg.slice(1).trim(); load();
        if (!state.words.some(same(word))) return 'that is not in your list';
        keep((s) => ({ ...s, words: s.words.filter((w) => !same(word)(w)) }));
        return `shown again · ${entries()} left in your list`;
      }
      if ((arg.match(/[\p{L}\p{N}]/gu) || []).length < 2) return 'a word to cover needs two letters or more';
      keep((s) => ({ on: true, words: s.words.some(same(arg)) ? s.words : [...s.words, arg] }));
      return `covered on this screen · ${entries()} in your list`;
    },
  };
}
