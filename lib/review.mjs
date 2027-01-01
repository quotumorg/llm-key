// one change, several readers: what they get to see, what they are asked, what comes back. for `llm-key review` and for /review in the terminal
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createVeil } from './veil.mjs';

export const STROKES = ['│', '┃', '║'];
export const SECRET = /(^|\/)\.env(\.(?!example|sample|template|dist)[\w.-]+)?$|(^|\/)\.(ssh|aws|gnupg|kube|docker)(\/|$)|(^|\/)id_(rsa|ed25519|ecdsa)$|\.(pem|p12|pfx|keystore|jks|kdbx)$|(^|\/)\.(npmrc|netrc|pypirc|git-credentials)$|(^|\/)\.config\/(gh|gcloud|op)(\/|$)|(^|\/)\.llm-key\/key$|(^|\/)quotum\.key$|(^|\/)(credentials|auth|secrets?)\.(json|ya?ml|toml)$|(^|\/)\.?credentials$|mnemonic|seed-?phrase/i;
const MOST = 160000, PART = 14000;
const HEAD = 'A code change. Every line shows its number in the new file; + is new, - was removed.';
const WALK = 'Look for bugs. Go through the change from top to bottom, function by function, also every timer, signal, listener, loop, file and process. For each one name the single most harmful thing that can really go wrong there: what happens when it runs late, twice, never, or with an empty, old or foreign value; what is never cleaned up; who may call it. Up to 14, each with its file, its line, up to 35 words (the case, then what the person sees) and its harm: 3 = lost work, a wrong result, a hang, a hole; 2 = a failure somebody has to repeat; 1 = small. Leave out what is fine and what is only style. Answer as JSON: {"findings":[{"file":"src/a.js","line":12,"text":"...","harm":3}]}';
const CHECK = 'One claim about this change is below. Check it against exactly this code. First quote the lines it is about, with their numbers. Then follow them step by step with real values, and look for a line that already takes care of it. At most 120 words. Then one last line: « verdict: fine » when its main point is wrong, the case cannot happen or nobody would notice; when it really happens with this code « verdict: bug - » and up to 25 plain words on what goes wrong for the person.';
const LIKE = 'Findings about one file. Some may tell of the same mistake: the same case in the same code, gone with the same repair, even when the words and the line differ. Name the 4 pairs that most likely do, the likeliest first, one pair a line and nothing else, for example 5=2. Always 4 lines.';
const SAME = 'Two findings about this change are below. Are they the same mistake told twice? It is the same when the case, the code and what goes wrong are the same and only the words or the line differ. It is not when the case is another one, when each place needs a repair of its own, or when one of them tells something the other leaves out and a reader would miss it. First write for A and for B, one line each: the case, the line that goes wrong, what goes wrong. Then one last line: « verdict: same » or « verdict: two ».';
// a short check: 120 words are asked for, one that rambles on is cut
const SHORT = { reasoning_effort: 'none', temperature: 0.2, max_tokens: 1000 };
const FORM = { type: 'json_schema', json_schema: { name: 'review', schema: { type: 'object', properties: { findings: { type: 'array', maxItems: 14, items: { type: 'object', properties: { file: { type: 'string' }, line: { type: 'integer' }, text: { type: 'string' }, harm: { type: 'integer' } }, required: ['file', 'line', 'text', 'harm'] } } }, required: ['findings'] } } };

const split = (diff) => diff.split(/^(?=diff --git |--- \/dev\/null\n\+\+\+ b\/)/m).filter((p) => p.trim()).map((part) => ({ part, file: /^\+\+\+ (?:b\/)?(?!\/dev\/null)([^\t\n]+)/m.exec(part)?.[1] || /^--- (?:a\/)?([^\t\n]+)/m.exec(part)?.[1] || / b\/(.+)$/m.exec(part)?.[1] }));

// keys go under their names line by line, so that every line keeps its number
function veiled(diff, hide) {
  let key = false;
  return diff.split('\n').map((line) => {
    const at = /^[-+ ]/.test(line) ? 1 : 0, text = line.slice(at);
    if (key && /^\s*["'`]?[A-Za-z0-9+/=]{4,}(?:\\n)?["'`,+\s]*$/.test(text)) return `${line.slice(0, at)}(more of a private key)`;
    key = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----/.test(text);
    return line.slice(0, at) + hide(text);
  }).join('\n');
}
const veil = () => createVeil({ salt: randomUUID(), env: process.env }).hide;

// a diff as its readers get it: without files that hold keys, without the keys in the others, cut where it gets too long
export function readable(diff, hide = veil()) {
  const files = [], kept = [];
  let hidden = 0;
  for (const { part, file } of split(diff)) {
    if (file && SECRET.test(`/${file}`)) { hidden++; continue; }
    if (file) files.push(file);
    kept.push(part);
  }
  const text = kept.join('');
  return { diff: veiled(text.slice(0, MOST), hide), files, hidden, long: text.length > MOST, plus: (text.match(/^\+(?!\+\+ )/gm) || []).length, minus: (text.match(/^-(?!-- )/gm) || []).length };
}

// the change of a folder: since the last commit, new files too, or this branch against another one
export function change(cwd, base, hide) {
  const git = (args) => execFileSync('git', args, { cwd, maxBuffer: 256e6, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  if (/^-/.test(base || '')) return { bad: `git does not know ${base}` };
  try {
    let diff = git(['diff', base ? `${base}...HEAD` : 'HEAD', '--no-ext-diff', '--no-color', '--relative', '-U5', '--']);
    if (!base) for (const f of git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean).slice(0, 40)) {
      const full = path.join(cwd, f);
      if (SECRET.test(full) || fs.statSync(full).size > 60000) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (!text.includes('\0')) diff += `\n--- /dev/null\n+++ b/${f}\n@@ new file @@\n${text.split('\n').map((l) => `+${l}`).join('\n')}\n`;
    }
    return readable(diff, hide);
  } catch {
    try { git(['rev-parse', '--git-dir']); } catch { return { bad: 'this folder is not a git repository' }; }
    return { bad: base ? `git does not know ${base}` : 'there is no commit yet to compare with' };
  }
}

// file:line - what is wrong, one a line, with or without a list mark
export const findings = (text, files) => text.split('\n').flatMap((row) => {
  const m = /^\s*(?:[-*]|\d+[.)])?\s*[`*]*([\w./@+ -]+?\.\w+|[\w./-]+):(\d+)(?:-\d+)?[`*]*\s*(?:[-:·–—]+|\s)\s*(.{8,400})$/.exec(row);
  const file = m && files.find((f) => f === m[1].trim() || f.endsWith(`/${m[1].trim()}`) || m[1].trim().endsWith(`/${f}`));
  return file ? [{ file, line: +m[2], text: m[3].replace(/\*\*|`/g, '').trim(), harm: 1 }] : [];
});
// several lists as one: the same file within three lines is one finding, voices = who saw it
export function merge(lists) {
  const all = [];
  lists.forEach((list, voice) => {
    for (const f of list) {
      const same = all.find((x) => x.file === f.file && !x.voices.includes(voice) && Math.abs(x.line - f.line) <= 3);
      if (same) { same.voices.push(voice); same.harm = Math.max(same.harm, f.harm); if (same.text !== f.text) same.text += ` Another reader: ${f.text}`; } else all.push({ ...f, voices: [voice] });
    }
  });
  return all.sort((a, b) => b.voices.length - a.voices.length || a.file.localeCompare(b.file) || a.line - b.line);
}

// every line with its number in the new file: a reader that counts lines itself counts them wrong
function numbered(part) {
  let n = null;
  return part.split('\n').flatMap((l) => {
    const h = /^@@ (?:-\S+ \+(\d+))?/.exec(l);
    if (h) { n = +(h[1] ?? 1); return ['...']; }
    if (n === null || !/^[+ -]/.test(l)) return [];
    return [l[0] === '-' ? `      ${l}` : `${String(n++).padStart(5)} ${l}`];
  });
}
// the change in pieces a reader can hold: small files together, a long one cut between two lines
export function parts(diff, most = PART) {
  const all = [];
  for (const { part, file } of split(diff)) {
    const head = `file ${file}\n`, pieces = [head];
    for (const row of numbered(part)) { if (pieces.at(-1).length + row.length > most && pieces.at(-1) !== head) pieces.push(head); pieces[pieces.length - 1] += `${row}\n`; }
    for (const p of pieces) if (p !== head) { if (all.length && all.at(-1).length + p.length <= most) all[all.length - 1] += p; else all.push(p); }
  }
  return all;
}
// what a reader named, as json or line by line
export function hints(text, files) {
  let list; try { list = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).findings; } catch { list = [...text.matchAll(/\{[^{}]*"line"[^{}]*\}/g)].flatMap((m) => { try { return [JSON.parse(m[0])]; } catch { return []; } }); }
  if (!Array.isArray(list) || !list.length) return findings(text, files);
  return list.flatMap((x) => {
    const name = String(x?.file || '').replace(/^\.\//, ''), file = files.find((f) => f === name || f.endsWith(`/${name}`) || name.endsWith(`/${f}`)) || (files.length === 1 ? files[0] : null), say = String(x?.text || '').replace(/['"\]},{\s]+$/, '').trim();
    return file && Number.isInteger(+x.line) && say.length > 7 ? [{ file, line: +x.line, text: say, harm: +x.harm || 1 }] : [];
  });
}
const pool = (n) => { let on = 0; const wait = []; return async (job) => { if (on < n) on++; else await new Promise((go) => wait.push(go)); try { return await job(); } finally { if (wait.length) wait.shift()(); else on--; } }; };

export const asker = ({ base, key, agent, timeoutMs = 300000, signal, used = () => {} }) => async (model, content, extra) => {
  const late = AbortSignal.timeout(timeoutMs);
  try {
    const r = await fetch(`${base}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'user-agent': agent, 'idempotency-key': randomUUID() }, body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: 8192, ...extra }), signal: signal ? AbortSignal.any([signal, late]) : late });
    if (!r.ok) return { error: String(r.status) };
    const body = await r.json(), text = body.choices?.[0]?.message?.content;
    used(model, body.usage || {});
    return { text: typeof text === 'string' ? text.trim() : '' };
  } catch { return { error: signal?.aborted ? 'stopped' : late.aborted ? 'timeout' : 'connection-failed' }; }
};

// a model that thinks aloud names a verdict more than once: the last one counts
const verdict = (text, words) => [...(text || '').matchAll(new RegExp(`verdict:\\W*(${words})\\b[\\s·:.»*\`-]*(.*)`, 'gi'))].at(-1);

// one mistake named at two lines is one finding. a list alone does not show it (a model asked that way joins what only sounds alike), so each likely pair is held against the code. the first keeps the lines of the others
export async function joined(held, list, ask, most) {
  const by = new Map(), line = (i) => `${held[i].file}:${held[i].line}: ${held[i].text}`;
  held.forEach((f, i) => { const k = `${f.p} ${f.file}`; by.set(k, [...(by.get(k) || []), i]); });
  const likely = await Promise.all([...by.values()].map(async (at) => {
    const all = at.flatMap((x, n) => at.slice(n + 1).map((y) => [x, y]));
    if (all.length < 4) return all;
    const said = (await ask(`${LIKE}\n\n${at.map((i, n) => `${n + 1}. ${held[i].text} (line ${held[i].line})`).join('\n')}`)).text || '';
    const named = [...said.matchAll(/^\W*(\d+)\s*=\s*(\d+)\W*$/gm)].map(([, a, b]) => `${Math.min(a, b) - 1} ${Math.max(a, b) - 1}`);
    return [...new Set(named)].map((x) => x.split(' ').map((n) => at[n])).filter(([x, y]) => x !== y && y !== undefined && x !== undefined).slice(0, 4);
  }));
  const pairs = [0, 1, 2, 3].flatMap((n) => likely.flatMap((l) => l[n] ? [l[n]] : [])).slice(0, most), to = held.map((_f, i) => i), first = (i) => to[i] === i ? i : first(to[i]);
  const same = await Promise.all(pairs.map(async ([x, y]) => verdict((await ask(`${HEAD}\n\n${list[held[x].p]}\n${SAME}\n\nA. ${line(x)}\nB. ${line(y)}`)).text, 'same|two')?.[1].toLowerCase() === 'same'));
  pairs.forEach(([x, y], i) => { const [a, b] = [first(x), first(y)]; if (same[i]) to[Math.max(a, b)] = Math.min(a, b); });
  return held.flatMap(({ p, ...f }, i) => {
    if (to[i] !== i) return [];
    const all = held.filter((_x, j) => first(j) === i), also = [...new Set(all.map((x) => x.line))].filter((n) => n !== f.line).sort((a, b) => a - b);
    return [{ ...f, voices: [...new Set(all.flatMap((x) => x.voices))], ...(also.length && { also }) }];
  });
}
export const told = (f) => `${f.text}${f.also ? ` · also line ${f.also.join(', ')}` : ''}`;

// every model walks through the change and names what may go wrong, then one of them holds each hint against the code, line by line. only what stands comes back
export async function read({ seen, models, ask, single, tell = () => {} }) {
  const list = parts(seen.diff), judge = models.find((m) => m.id.includes('deepseek')) || models[0], one = pool(1), lane = new Map(models.map((m) => [m.id, single ? one : pool(3)]));
  const found = list.map(() => models.map(() => [])), fails = [];
  await Promise.all(models.map(async (m, v) => {
    const since = Date.now(); let n = 0, left = list.length, bad;
    await Promise.all(list.map((text, p) => lane.get(m.id)(async () => {
      tell(v, 'on', list.length > 1 ? `reading · ${left} to go` : 'reading');
      const r = await ask(m.id, `${HEAD}\n\n${text}\n${WALK}`, { reasoning_effort: 'none', response_format: FORM });
      left--;
      if (r.text) { found[p][v] = hints(r.text, seen.files); n += found[p][v].length; } else bad = r.error || 'no answer';
    })));
    if (bad && !n) fails.push({ model: m, error: bad });
    tell(v, bad && !n ? 'fail' : 'done', bad && !n ? bad : `${n} ${n === 1 ? 'hint' : 'hints'}`, Date.now() - since);
  }));
  const claims = found.flatMap((h, p) => merge(h).map((f) => ({ ...f, p }))).sort((a, b) => b.voices.length - a.voices.length || b.harm - a.harm).slice(0, single ? 15 : 36), since = Date.now();
  let done = 0, error;
  await Promise.all(claims.map((c) => lane.get(judge.id)(async () => {
    tell(models.length, 'on', `${done} of ${claims.length} hints checked`);
    let r, m;
    for (let n = 0; n < 2 && !m && (n === 0 || r.text); n++) { r = await ask(judge.id, `${HEAD}\n\n${list[c.p]}\n${CHECK}\n\n${c.file}:${c.line}: ${c.text}`, SHORT); m = verdict(r.text, 'bug|fine'); }
    if (m) { const why = m[2].replace(/\*\*|`|\s*»\s*$/g, '').trim(); c.held = /bug/i.test(m[1]); c.why = why.split(/\s+/).length > 45 ? '' : why; } else error = r.error || 'no answer';
    tell(models.length, 'on', `${++done} of ${claims.length} hints checked`);
  })));
  const stands = claims.filter((c) => c.held).map(({ file, line, text, why, harm, voices, p }) => ({ file, line, text: why || text, hint: text, harm, voices, p })).sort((a, b) => b.harm - a.harm || b.voices.length - a.voices.length || a.file.localeCompare(b.file) || a.line - b.line);
  if (stands.length > 1) tell(models.length, 'on', 'looking for what was said twice');
  const held = await joined(stands, list, (text) => lane.get(judge.id)(() => ask(judge.id, text, SHORT)), single ? 3 : 6), twice = stands.length - held.length;
  const open = claims.filter((c) => c.held === undefined).length;
  if (claims.length) tell(models.length, open === claims.length ? 'fail' : 'done', open === claims.length ? error || 'no answer' : `${stands.length} of ${claims.length} hints stand${twice ? ` · ${twice} said twice` : ''}`, Date.now() - since);
  return { held, dropped: claims.length - stands.length - open, open, fails, none: fails.length === models.length || (claims.length > 0 && open === claims.length) };
}

// 0 = nothing stands, 1 = something does, 2 = nobody answered
export async function review({ models, seen, ask, single, json, out, err, live }) {
  const r = await read({ models, seen, ask, single, tell: (i, state, text, ms) => { if (state === 'on') live?.say(i, text); else if (live) live.done(i, state === 'done', `${state === 'fail' ? 'fail · ' : ''}${text} · ${(ms / 1000).toFixed(0)} s`); else if (state === 'fail') err(`${models[i]?.name || 'check'} · fail · ${text}`); } });
  live?.stop();
  if (r.none) return 2;
  if (json) out(JSON.stringify(r.held.map(({ voices, ...f }) => ({ ...f, seenBy: voices.map((v) => models[v].id) }))));
  else for (const f of r.held) out(`${f.file}:${f.line} - ${told(f)}`);
  if (!json) err([r.held.length ? `${r.held.length} ${r.held.length === 1 ? 'finding' : 'findings'}` : 'no findings', ...(r.dropped ? [`${r.dropped} more did not hold against the code`] : []), ...(r.open ? [`${r.open} not checked`] : [])].join(' · '));
  return r.held.length ? 1 : 0;
}
