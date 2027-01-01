// a key never reaches the model or the screen: it is put under a name that can be copied into a command, and comes back only where the command runs
import { createHmac } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

export const NAME = /HIDDEN_[a-z0-9_]{1,32}_([0-9a-f]{6})\b/g;
const SHAPES = [
  ['jwt', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
  ['stripe_key', /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g],
  ['github_token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})/g],
  ['gitlab_token', /\bglpat-[\w-]{20,}/g],
  ['aws_key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['google_key', /\bAIza[\w-]{35}/g],
  ['slack_token', /\bxox[abeoprs]-[\w-]{20,}/g],
  ['xai_key', /\bxai-[A-Za-z0-9]{40,}/g],
  ['huggingface_token', /\bhf_[A-Za-z0-9]{30,}/g],
  ['npm_token', /\bnpm_[A-Za-z0-9]{36}/g],
  ['telegram_token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g],
  ['quotum_key', /\bq[fk]_(?=[\w-]*\d)[\w-]{16,}/g],
  ['key', /\bsk-(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{20,}/g],
];
const PASS = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"]{0,80}:([^\s/@'"]{3,200})@/g;
const BEARER = /\bbearer\s+([\w.~+/-]{20,}=*)/gi;
const LINE = /^[ \t]*(?:export[ \t]+)?([A-Z][A-Z0-9_]{1,60})=(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"'#]+))/gm;
const QUOTED = /(?<![\w$])([A-Za-z_][\w-]{1,60})["']?[ \t]*(?::|=(?!=))[ \t]*(?:"([^"\n]*)"|'([^'\n]*)')/g;
const YAML = /^[ \t]*(?:-[ \t]+)?([A-Za-z][\w-]{1,60}):[ \t]+([^\s"'#,{}[\]()]+)[ \t]*$/gm;

const words = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[_-]+/).filter(Boolean);
const SECRET = new Set(['token', 'secret', 'password', 'passwd', 'passphrase', 'pwd', 'pass', 'mnemonic', 'seed', 'credential', 'credentials', 'pat', 'apikey']);
const BEFORE_KEY = new Set(['api', 'secret', 'private', 'access', 'auth', 'signing', 'encryption', 'service', 'master', 'wallet', 'client', 'license', 'deploy']);
const secret = (name, upper) => {
  const w = words(name);
  return !w.includes('public') && w.some((x, i) => SECRET.has(x) || x === 'key' && i === w.length - 1 && (upper || BEFORE_KEY.has(w[i - 1])));
};
const DUMMY = /^(?:[$<{%]|[.~]?\/|\.\.\/|HIDDEN_)|\$\{|\{\{|process\.env|\b(?:your|example|placeholder|change-?me|redacted)\b|^(.)\1*$|^\d{1,12}$|^0x[0-9a-f]{40}$|^(?:true|false|null|none|undefined|pass|password|passwd|secret|token)$/i;
const value = (text, upper) => {
  if (!text || DUMMY.test(text)) return false;
  if (/\s/.test(text)) return /^(?:[a-z]{3,8}\s+){11,23}[a-z]{3,8}$/.test(text);
  return upper ? text.length >= 6 : text.length >= 8 && /\d/.test(text) && /[A-Za-z]/.test(text);
};
// where a private key stands in a text, whole or cut at its start or its end. code that only names its first line is left alone
function blocks(text) {
  if (!text.includes('PRIVATE KEY-----') && !text.includes('PRIVATE KEY BLOCK-----')) return [];
  const marks = [...text.matchAll(/-----(BEGIN|END) [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g)].map((m) => ({ begin: m[1] === 'BEGIN', from: m.index, to: m.index + m[0].length })), found = [];
  marks.forEach((m, i) => {
    const next = marks[i + 1], before = marks[i - 1];
    if (m.begin) {
      if (next && !next.begin && /[A-Za-z0-9+/=]{40}/.test(text.slice(m.to, next.from))) { found.push([m.from, next.to]); return; }
      const rest = text.slice(m.to, next?.from), run = /^(?:\s*[\w-]+: [^\n]*\n)*(?:(?:[\s"'`+,-]|\\[nr])*[A-Za-z0-9+/=]{24,})+/.exec(rest)?.[0].length;
      if (run) found.push([m.from, m.to + (/^\s*[A-Za-z0-9+/=]*$/.test(rest.slice(run)) ? rest.length : run)]);
    } else if (!before?.begin) {
      let at = m.from;
      for (;;) { const from = text.lastIndexOf('\n', at - 2) + 1; if (at < 2 || from < (before?.to ?? 0) || !/^[-+ ]?[A-Za-z0-9+/=]{16,}\r?\n$/.test(text.slice(from, at))) break; at = from; }
      if (at < m.from) found.push([at, m.to]);
    }
  });
  return found;
}

export function createVeil({ salt, env = {} }) {
  const byTail = new Map(), names = new Map(), vars = new Map();
  let known;
  const name = (text, label) => {
    let found = names.get(text);
    if (!found) {
      const tail = createHmac('sha256', salt).update(text).digest('hex').slice(0, 6);
      found = `HIDDEN_${words(label).join('_').replace(/[^a-z0-9_]/g, '').slice(0, 32) || 'key'}_${tail}`;
      names.set(text, found);
      byTail.set(tail, text);
      known = undefined;
    }
    return found;
  };
  for (const [label, text] of Object.entries(env)) if (typeof text === 'string' && text.length >= 8 && secret(label, true) && value(text, true)) vars.set(label, name(text, label));
  // the longest first: a short value may be a part of a long one. under 8 signs it may be a common word, so it is hidden only where it was found
  const seen = () => known ??= new RegExp([NAME.source, ...[...names.keys()].filter((text) => text.length >= 8).sort((a, b) => b.length - a.length).map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))].join('|'), 'g');
  // the value is the last thing in what a rule finds
  const put = (all, found, label) => { const at = all.lastIndexOf(found); return `${all.slice(0, at)}${name(found, label)}${all.slice(at + found.length)}`; };

  const hideText = (text) => {
    const again = (t) => t.replace(seen(), (found) => names.get(found) ?? found);
    text = again(text);
    for (const [from, to] of blocks(text).reverse()) text = `${text.slice(0, from)}${name(text.slice(from, to), 'private_key')}${text.slice(to)}`;
    text = text.replace(LINE, (all, label, a, b, c) => { const found = a ?? b ?? c; return secret(label, true) && value(found, true) ? put(all, found, label) : all; });
    text = text.replace(QUOTED, (all, label, a, b) => { const found = a ?? b; return secret(label) && value(found) ? put(all, found, label) : all; });
    text = text.replace(YAML, (all, label, found) => secret(label) && value(found) ? put(all, found, label) : all);
    text = text.replace(PASS, (all, found) => DUMMY.test(found) ? all : put(all, found, 'password'));
    text = text.replace(BEARER, (all, found) => DUMMY.test(found) ? all : put(all, found, 'bearer'));
    for (const [label, shape] of SHAPES) text = text.replace(shape, (found) => name(found, label));
    return again(text);
  };
  // what has nothing to change comes back as it is, the data of a picture is not text
  const walk = (thing, f) => {
    if (typeof thing === 'string') return thing.startsWith('data:') ? thing : f(thing);
    if (!thing || typeof thing !== 'object' || thing.type === 'image') return thing;
    const was = Object.entries(thing), now = was.map(([k, x]) => [k, walk(x, f)]);
    return now.every(([, x], i) => x === was[i][1]) ? thing : Array.isArray(thing) ? now.map(([, x]) => x) : Object.fromEntries(now);
  };
  return {
    hide: (thing) => walk(thing, hideText),
    show(thing) {
      const missing = new Set();
      const text = walk(thing, (t) => t.replace(NAME, (all, tail) => { if (byTail.has(tail)) return byTail.get(tail); missing.add(all); return all; }));
      return { text, missing: [...missing] };
    },
    // the names in a call. a variable that holds a key counts as its name
    named(thing, withVars = true) {
      const found = new Set();
      walk(thing, (t) => {
        for (const [all] of t.matchAll(NAME)) found.add(all);
        if (withVars) for (const [, a, b] of t.matchAll(/\$(?:env:)?(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*))/g)) if (vars.has(a ?? b)) found.add(vars.get(a ?? b));
        return t;
      });
      return [...found];
    },
    // output that comes in pieces goes on line by line, a private key waits for its end
    stream(emit) {
      const decoder = new StringDecoder('utf8');
      let held = '';
      const send = (text) => { if (text) emit(Buffer.from(hideText(text))); };
      return {
        push(data) {
          held += decoder.write(data);
          const open = held.lastIndexOf('-----BEGIN '), key = open >= 0 && held.length - open < 20000 && /^-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?![\s\S]*-----END [^\n]*\n)/.test(held.slice(open)), cut = Math.min(Math.max(held.lastIndexOf('\n'), held.lastIndexOf('\r')) + 1, key ? open : Infinity);
          send(held.slice(0, cut)); held = held.slice(cut);
        },
        end() { send(held + decoder.end()); held = ''; },
      };
    },
  };
}
