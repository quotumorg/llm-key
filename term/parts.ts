// plain javascript without pi, so the tests can load it. a .ts name, because pi gives its own modules only to .ts files
export const BLOCK = /^( {0,12})(`{3,}|~{3,})[ \t]*([^\n`]*)\n([\s\S]*?)^\1?\2[ \t]*$/gm;

export const codeBlocks = (md) => [...md.matchAll(BLOCK)].map(([, pad, , lang, code]) => ({
  lang: lang.trim().split(/\s+/)[0],
  code: pad ? code.replace(new RegExp(`^ {1,${pad.length}}`, 'gm'), '') : code,
}));

// what a terminal types when files are dropped on it: plain, quoted, with backslashes, or as file:// addresses
export function droppedPaths(raw, windows = false) {
  const text = raw.trim(), tokens = [];
  if (!text || text.length > 20000) return [];
  let word = '', quote = '', open = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ''; else word += c; continue; }
    if (c === "'" || c === '"') { quote = c; open = true; continue; }
    if (c === '\\' && !windows && i + 1 < text.length) { word += text[++i]; open = true; continue; }
    if (/[ \t\r\n]/.test(c)) { if (word || open) tokens.push(word); word = ''; open = false; continue; }
    word += c;
  }
  if (word || open) tokens.push(word);
  const path = (s) => {
    if (s.startsWith('file://')) { try { s = decodeURIComponent(new URL(s).pathname); } catch { return ''; } }
    return /^(\/|~\/|[A-Za-z]:[\\/])/.test(s) ? s : '';
  };
  const each = tokens.map(path), whole = path(text);
  return [each.every(Boolean) ? each : [], whole ? [whole] : []].filter((list) => list.length);
}

// screenshots of macos carry a narrow space before AM and PM that people and chats turn into a plain one
export const spellings = (file) => [file, file.replace(/ (?=[AP]M\b)/g, '\u202f'), file.normalize('NFD'), file.normalize('NFC')].filter((v, i, all) => all.indexOf(v) === i);

const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./~QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?";
const RU = 'ёйцукенгшщзхъфывапролджэячсмитьбю.ЁЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,';
const swap = (from, to) => (s) => [...s].map((c) => { const i = from.indexOf(c); return i < 0 ? c : to[i]; }).join('');
export const toRussian = swap(EN, RU), toEnglish = swap(RU, EN);
const PAIRS = {
  ru: 'ст но то на ен ов ни ра во ко ал по пр ро ре ли ор от ер ом ос ла те не ка ат та ть ле ел ет ва де ин ол ло го ог да ла ми ма мо со со сл ск та ти ит ны ый ая ое ие ем ам ас ак ек ик ог бы вы вс ве ви дл ля че что ду ди до за из ис их ку ль лю му на об он пе пи рь ру ри се си ся тр ту ты уд ут уч хо чт ши эт ше же'.split(' '),
  en: 'th he in er an re on at en nd ti es or te of ed is it al ar st to nt ng se ha as ou io le ve co me de hi ri ro ic ne ea ra ce li ch ll be ma si om ur ca el ta la ns di fo ho pe ec pr no ct us ac ot il tr ly nc et ut ss so rs un lo wa ge ie wh ee wi em ad ol rt po we na ul ni ts mo ow pa im mi ai sh ir su id os iv ia am fi ci vi pl ig tu ev ld ry mp fe bl ab gh ty op wo sa ay ex ke fr oo av ag if ap gr od bo sp rd do uc bu ei ov by rm ep tt oc fa ef cu rn sc gi da yo cr cl du ga qu ue ff ba ey ls va um pp ua up lu go ht ru ug ds lt pi rc rr eg au ck ew mu br bi pt ak pu ui rg ib tl ny ki rk ys ob mm fu ph og ms ye ud mb ip ub oi rl gu dr hr cc tw ft wn nu af hu nn eo vo rv nf xp gn sm fl iz ok nl my gl aw ju oa eq sy sl ps jo lf nv je nk kn gs dy hy ze ks xt bs ik dd pt sk'.split(' '),
};
const known = { ru: new Set(PAIRS.ru), en: new Set(PAIRS.en) };
function share(text, lang) {
  let hit = 0, all = 0;
  for (const word of text.toLowerCase().match(lang === 'ru' ? /[а-яё]{2,}/g : /[a-z]{2,}/g) || []) for (let i = 1; i < word.length; i++) { all++; if (known[lang].has(word.slice(i - 1, i + 1))) hit++; }
  return all ? hit / all : 0;
}

// words typed with the other keyboard layout: ghbdtn -> привет, руддщ -> hello. null when the text looks right as it is
export function otherLayout(text) {
  if (/^[./][а-яё]{3,}$/i.test(text.trim())) return `/${toEnglish(text.trim().slice(1))}`;
  if (/[а-яё]/i.test(text) === /[a-z]/i.test(text) || /https?:|[{}()=<>$\\|_]|^\s*[!/@]/.test(text)) return null;
  const latin = /[a-z]/i.test(text), turned = latin ? toRussian(text) : toEnglish(text);
  if ((turned.match(/[а-яёa-z]/gi) || []).length < 6) return null;
  const was = share(text, latin ? 'en' : 'ru'), now = share(turned, latin ? 'ru' : 'en');
  return now >= 0.45 && now > was + 0.15 ? turned : null;
}

export const kilo = (n) => n < 1000 ? `${n}` : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '')}k` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '')}M`;
export const span = (ms) => ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))}s` : ms < 3600000 ? `${Math.floor(ms / 60000)}m` : `${Math.floor(ms / 3600000)}h ${Math.floor(ms / 60000) % 60}m`;

// what a failed answer means for the person: [what happened, what to do]
const SAYS = [
  [/free-daily-cap|daily-cap/, 'free tokens of today are used up', 'new ones at 00:00 utc'],
  [/free-busy/, 'this key has another answer running', 'a free key does one at a time'],
  [/free-join-discord/, 'the free key needs our discord', 'join at quotum.org/discord, then send it again'],
  [/invalid-key|unauthorized|^401/, 'the key was not taken', 'run npx llm-key doctor'],
  [/insufficient|no-credit|^402/, 'the credit of this key is used up', 'top up, or use a free key'],
  [/context|too long|too many tokens/i, 'this talk is longer than the model reads', '/compact makes it short'],
  [/busy|queue|overload|capacity|^429|^503/i, 'the model is busy', 'send it again in a minute'],
  [/time.?out|timed out/i, 'no answer in time', 'send it again'],
  [/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|network|connection|socket|terminated|closed/i, 'no connection', 'send it again when the net is back'],
  [/^5\d\d/, 'the server failed', 'send it again'],
];
export function failure(raw = '') {
  const hit = SAYS.find(([like]) => like.test(raw));
  if (hit) return hit.slice(1);
  let text = raw;
  try { text = JSON.parse(raw.slice(raw.indexOf('{'))).error?.message || raw; } catch {}
  return [text.replace(/\s+/g, ' ').trim().slice(0, 160) || 'the answer failed', 'send it again'];
}

// files of a turn that a person may want to open: what the tools wrote first, then what the answer names
export const named = (text) => [...text.matchAll(/`([^`\n]{2,200})`|(?:^|\s)((?:~|\.{1,2})?\/[^\s`'"()]{2,200})/gm)].map((m) => (m[1] || m[2]).replace(/[.,:;]+$/, '').replace(/:\d+(:\d+)?$/, '')).filter((p) => /[\w-]\.\w{1,8}$/.test(p) && !/[\s*?{}<>|]/.test(p.replace(/ /g, '_')));

// file names close to what was typed: the name starts with it, holds it, or has its letters in this order
export function closest(files, typed, most = 12) {
  const want = typed.toLowerCase(), loose = new RegExp([...want].map((c) => c.replace(/[^\w]/g, '\\$&')).join('.*'));
  return files.map((f) => { const low = f.toLowerCase(), name = low.slice(low.lastIndexOf('/') + 1); return [name.startsWith(want) ? 0 : name.includes(want) ? 1 : low.includes(want) ? 2 : loose.test(low) ? 3 : 9, f]; })
    .filter(([n]) => n < 9).sort((a, b) => a[0] - b[0] || a[1].length - b[1].length || a[1].localeCompare(b[1])).slice(0, most).map(([, f]) => f);
}

// the letters a person writes in, so answers stay in their language; a word or two change nothing
export function script(text, was = '') {
  const plain = text.replace(/```[\s\S]*?```|`[^`]*`|\S*[\/\\_.]\S+/g, ' '), count = (re) => (plain.match(re) || []).length;
  const n = { Latin: count(/\p{Script=Latin}/gu), Cyrillic: 3 * count(/\p{Script=Cyrillic}/gu), Chinese: 3 * count(/\p{Script=Han}/gu), Japanese: 9 * count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu), Korean: 3 * count(/\p{Script=Hangul}/gu) };
  const [name, many] = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return many >= 12 || (many && !was) ? name : was;
}
export const speak = (name) => !name ? '' : name === 'Latin' ? 'The person writes in Latin letters. Answer in the language of their messages, in English if you are not sure. Write no Chinese.'
  : name === 'Cyrillic' ? 'The person writes in Cyrillic. Answer in the language of their messages, in Russian if you are not sure. Write no Chinese.' : `The person writes in ${name}. Answer in ${name}.`;

// what an answer asks at its end: numbered choices, or a plain yes or no
export function asked(text) {
  const rows = text.replace(/```[\s\S]*?```/g, '').trim().split('\n').map((l) => l.trim()).filter(Boolean), tail = rows.slice(-12), at = tail.findLastIndex((l) => /[?？](\W|$)/.test(l));
  if (at < 0) return null;
  const list = [];
  let first = 0, end = 0;
  tail.forEach((l, i) => {
    const [, n, what] = /^(?:[-*]\s+)?\**([1-9])[.)]\**\s+(.+)$/.exec(l) || [], plain = what?.replace(/\*\*|`/g, '');
    if (+n === list.length + 1) { if (!list.length) first = i; list.push(plain); end = i; } else if (+n === 1) { list.splice(0, list.length, plain); first = end = i; }
  });
  // the question stands under the list, or right above a list that ends the answer
  if (list.length > 1) return at >= tail.length - 2 || (end === tail.length - 1 && at === first - 1) ? { list } : null;
  const last = tail[at].split(/(?<=[.!?])\s+/).at(-1);
  if (at < tail.length - 1 || / (or|или) /i.test(last)) return null;
  return /^(\W*)(shall|should|do you want|would you like|want me to|can i|may i|is it ok|ok to|ready to|proceed|continue|go ahead)\b/i.test(last) || /^(\W*)(хотите|хочешь|сделать|делать|продолж|запустить|запускать|можно|начать|начинать|удалить|добавить|исправить|поправить|применить|показать|мне )/i.test(last) ? { yes: /[а-яё]/i.test(last) ? 'да' : 'yes' } : null;
}

// what a new talk gets from the one before: the handoff of the agent, then what is known without a model
export const carry = ({ handoff, asked, files, status }) => [
  'This talk goes on from an earlier one. What the agent wrote down at its end:', handoff.trim(),
  `The last messages of the person, word for word:\n${asked.map((t) => `- ${t.replace(/\s+/g, ' ').trim().slice(0, 600)}`).join('\n')}`,
  ...(files.length ? [`Files changed since the terminal was opened: ${files.slice(0, 40).join(', ')}`] : []),
  ...(status ? [`git status now:\n${status.split('\n').slice(0, 30).join('\n')}`] : []),
].join('\n\n');
