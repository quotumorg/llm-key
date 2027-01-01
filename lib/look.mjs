export const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const PALETTE = {
  dark: { acid: '38;5;118', hot: '38;5;201', cyan: '38;5;51', fail: '38;5;203', dim: '38;5;246' },
  light: { acid: '38;5;22', hot: '38;5;127', cyan: '38;5;23', fail: '38;5;160', dim: '38;5;242' },
  basic: { acid: '92', hot: '95', cyan: '96', fail: '91', dim: '2' },
  mono: { acid: '1', hot: '1', cyan: '1', fail: '4', dim: '' },
};

// the accent of the terminal themes, term/*.json
const ACCENT = { dark: [130, 162, 253], light: [49, 78, 234] };
const RAMP = {
  dark: [118, 84, 50, 51, 87, 123, 159, 153, 147, 183, 213, 207, 201, 207, 213, 183, 147, 153, 159, 123, 87, 51, 50, 84],
  light: [22, 23, 24, 25, 55, 91, 90, 127, 126, 125, 126, 127, 90, 91, 55, 25, 24, 23],
};

export function look(stream, env) {
  const on = !!stream?.isTTY && env.TERM !== 'dumb';
  const bg = Number((env.COLORFGBG || '').split(';').pop());
  const set = 'NO_COLOR' in env ? 'mono' : !/256|truecolor|24bit/.test(`${env.TERM || ''} ${env.COLORTERM || ''}`) ? 'basic' : bg === 7 || bg === 15 ? 'light' : 'dark';
  const paint = (code) => (s) => on && code ? `\x1b[${code}m${s}\x1b[0m` : s;
  const p = PALETTE[set], rgb = ACCENT[set];
  const accent = !rgb ? (set === 'mono' ? '1' : '94') : /truecolor|24bit/.test(env.COLORTERM || '') ? `38;2;${rgb.join(';')}` : `38;5;${rgb.reduce((n, v, i) => n + Math.round(v / 51) * [36, 6, 1][i], 16)}`;
  const ramp = RAMP[set];
  const shine = (s, phase = 0) => !on || !ramp ? s : [...s].map((ch, i) => ch === ' ' ? ch : `\x1b[1;38;5;${ramp[((i + phase) % ramp.length + ramp.length) % ramp.length]}m${ch}`).join('') + '\x1b[0m';
  return { on, set, accent: paint(accent), acid: paint(p.acid), hot: paint(p.hot), cyan: paint(p.cyan), red: paint(p.fail), dim: paint(p.dim), bold: paint('1'), shine };
}

export function banner(l, version) {
  return `${l.acid('●━━┳┳╸')} ${l.bold('llm-key')} ${l.dim(version)}\n${l.dim('       officina · deepseek v4.1 flash 1214 uncensored · on gpus we host')}\n`;
}

const sweep = (l, s, tick) => {
  const at = tick % (s.length + 12) - 6;
  return [...s].map((ch, i) => Math.abs(i - at) <= 3 ? l.shine(ch, i - at + 6) : ch).join('');
};

export function liveRows(stream, l, labels, { setInterval: every = setInterval, clearInterval: stop = clearInterval, setTimeout: later = setTimeout, ms = 80, word = 'swarming' } = {}) {
  if (!l.on) return null;
  const width = Math.max(...labels.map((s) => s.length));
  if (stream.columns < width + 28) return null;
  const state = labels.map(() => null);
  const words = labels.map(() => word);
  const landed = labels.map(() => -1);
  let tick = 0;
  let drawn = false;
  const draw = () => {
    let s = drawn ? `\x1b[${labels.length}A` : '';
    labels.forEach((label, i) => {
      const mark = state[i] === null ? l.hot(FRAMES[tick % FRAMES.length]) : state[i].ok ? l.acid('●') : l.red('●');
      const flash = state[i]?.ok && landed[i] >= 0 && tick - landed[i] < 8;
      const name = state[i] === null ? sweep(l, label.padEnd(width), tick) : flash ? l.shine(label.padEnd(width), 2 * tick) : label.padEnd(width);
      const text = state[i] === null ? l.shine(words[i], -tick - i * 3) : flash ? l.acid(state[i].text) : l.dim(state[i].text);
      s += `\r\x1b[2K${mark} ${name}  ${text}\n`;
    });
    stream.write(s);
    drawn = true;
  };
  draw();
  const timer = every(() => { tick++; draw(); }, ms);
  return {
    look: l,
    say(i, text) { words[i] = text; },
    done(i, ok, text) { state[i] = { ok, text }; landed[i] = tick; draw(); },
    stop() { stop(timer); landed.fill(-99); draw(); },
    async flourish(card, r) {
      if (r.overlap === undefined) return;
      const plain = `${r.overlap}% word overlap`;
      const lit = l.acid(l.bold(plain));
      const up = card.split('\n').length - 1;
      for (let f = 0; f <= 18; f++) {
        await new Promise((go) => later(go, 60));
        const line = card.split('\n')[1].replace(lit, f === 18 ? lit : l.shine(plain, -f));
        stream.write(`\x1b[${up}A\r\x1b[2K${line}\x1b[${up}B\r`);
      }
    },
  };
}

const words = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
const overlap = (a, b) => {
  const both = [...a].filter((w) => b.has(w)).length;
  return a.size + b.size - both ? both / (a.size + b.size - both) : 1;
};

const FILLER = new Set('the and for are was were with that this from its has have who which what when where how not but you your can she her his him they them their it is an of to in on at as by or be do if so he we my me us'.split(' '));
const terms = (text) => new Set((text.toLowerCase().match(/\p{N}+|[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !FILLER.has(w)).map((w) => w.length > 3 ? w.replace(/s$/, '') : w));
const shared = (a, b) => Math.min(a.size, b.size) ? [...a].filter((w) => b.has(w)).length / Math.min(a.size, b.size) : 1;
const verdict = (text) => text.toLowerCase().match(/^[\s*_#"'“]*(yes|no)(?![\p{L}\p{N}-])/u)?.[1];

function oddOneOut(texts, question) {
  if (texts.length < 3) return -1;
  const said = texts.map(verdict);
  if (said.every(Boolean)) {
    const lone = said.filter((v) => said.filter((w) => w === v).length === 1);
    return lone.length === 1 ? said.indexOf(lone[0]) : -1;
  }
  const asked = terms(question);
  const all = texts.map(terms);
  const fresh = all.map((set) => new Set([...set].filter((w) => !asked.has(w))));
  const sets = fresh.every((set) => set.size) ? fresh : all;
  const mean = (i, skip) => {
    const rest = sets.filter((_, j) => j !== i && j !== skip);
    return rest.reduce((s, set) => s + shared(sets[i], set), 0) / rest.length;
  };
  const scores = sets.map((_, i) => mean(i));
  const low = scores.indexOf(Math.min(...scores));
  return scores[low] < 0.2 && sets.every((_, i) => i === low || mean(i, low) >= 0.3) ? low : -1;
}

export function plainAnswer(text, bold) {
  return text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/).map((part, i) => i % 2 ? part : part
    .replace(/^#{1,6} +(.+)$/gm, (_, s) => bold(s.replace(/\*\*/g, '')))
    .replace(/(?<![\p{L}\p{N}*])\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*(?![\p{L}\p{N}*])/gu, (_, s) => bold(s))
    .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\p{L}\p{N}*])/gu, '$1')).join('');
}

export function receipt(answers, question = '') {
  const ok = answers.filter((a) => !a.error);
  const sets = ok.map((a) => words(a.answer));
  const scores = ok.map((_, i) => ok.length < 2 ? null : sets.reduce((s, set, j) => j === i ? s : s + overlap(sets[i], set), 0) / (ok.length - 1));
  const fastest = [...ok].sort((a, b) => a.ms - b.ms)[0];
  const r = { answered: ok.length, total: answers.length, fastest, tokens: ok.reduce((s, a) => s + (a.usage.completion_tokens || 0), 0) };
  if (ok.length >= 2) {
    r.overlap = Math.round(100 * scores.reduce((s, v) => s + v, 0) / ok.length);
    r.dissent = ok[oddOneOut(ok.map((a) => a.answer), question)];
    const order = ok.map((a, i) => [a, scores[i]]).filter(([a]) => a !== r.dissent).sort((x, y) => y[1] - x[1] || x[0].ms - y[0].ms);
    r.consensus = order[0][0];
  }
  return r;
}

const row = (l, k, v, paint = (s) => s) => [`${l.dim(k.padEnd(10))} ${paint(v)}`, `${k.padEnd(10)} ${v}`];

function card(l, title, lines) {
  const width = Math.max(...lines.map(([, plain]) => plain.length), title.length + 3);
  const top = `${l.dim('╭─ ')}${l.bold(title)}${l.dim(` ${'─'.repeat(width - title.length - 1)}╮`)}`;
  const body = lines.map(([text, plain]) => `${l.dim('│')} ${text}${' '.repeat(width - plain.length)} ${l.dim('│')}`);
  return [top, ...body, l.dim(`╰${'─'.repeat(width + 2)}╯`)].join('\n');
}

export function receiptCard(l, r) {
  const lines = [
    [r.overlap === undefined ? l.bold(`${r.answered}/${r.total} answered`) : l.acid(l.bold(`${r.overlap}% word overlap`)), r.overlap === undefined ? `${r.answered}/${r.total} answered` : `${r.overlap}% word overlap`],
  ];
  if (r.consensus) lines.push(row(l, 'consensus', r.consensus.name, l.cyan));
  if (r.consensus) lines.push(row(l, 'dissent', r.dissent ? r.dissent.name : 'none found', r.dissent ? l.hot : l.dim));
  if (r.fastest) lines.push(row(l, 'fastest', `${r.fastest.name} · ${r.fastest.ms} ms`));
  if (r.overlap !== undefined) lines.push(row(l, 'swarmed', `${r.answered}/${r.total} answered · ${r.tokens} tokens out`, l.dim));
  return card(l, 'swarm receipt', lines);
}

const count = (n) => n < 1000 ? String(n) : n < 1000000 ? `${Math.round(n / 1000)}k` : `${(n / 1000000).toFixed(1)}M`;
const span = (ms) => ms < 60000 ? `${Math.round(ms / 1000)}s` : ms < 3600000 ? `${Math.round(ms / 60000)}m` : `${Math.floor(ms / 3600000)}h ${Math.round(ms % 3600000 / 60000)}m`;
const turns = (n) => `${n} ${n === 1 ? 'turn' : 'turns'}`;

export function relayCard(l, { legs, label }) {
  const open = legs.filter((leg) => leg.place === 'open'), sum = (name) => open.reduce((s, leg) => s + leg[name], 0);
  const head = `${span(sum('worked'))} of work while claude's limit was used up`;
  const lines = [[l.acid(l.bold(head)), head]];
  for (const leg of legs) lines.push(row(l, leg.place === 'open' ? 'relay' : 'claude', `${leg.place === 'open' ? `${label} · ` : ''}${span(leg.worked)}${leg.turns ? ` · ${turns(leg.turns)}` : ''}`, leg.place === 'open' ? l.cyan : undefined));
  const input = sum('input');
  if (sum('calls')) lines.push(row(l, 'tokens', `${count(input)} in · ${input ? Math.round(100 * sum('cached') / input) : 0}% from the cache · ${count(sum('output'))} out`, l.dim));
  return card(l, 'relay receipt', lines);
}

// what a session in our own terminal came to
export function codeCard(l, f) {
  const sum = (name) => f.models.reduce((s, m) => s + m[name], 0), input = sum('input'), head = `${span(f.worked)} of work · ${turns(f.turns)}${f.files ? ` · ${f.files} ${f.files === 1 ? 'file' : 'files'} changed` : ''}`;
  const lines = [[l.accent(l.bold(head)), head]];
  f.models.forEach((m, i) => lines.push(row(l, i ? 'then' : 'model', `${m.label} · ${m.calls} ${m.calls === 1 ? 'call' : 'calls'}`)));
  if (f.plus || f.minus) lines.push(row(l, 'changed', `+${f.plus} -${f.minus}`));
  lines.push(row(l, 'tokens', `${count(input)} in · ${input ? Math.round(100 * sum('cached') / input) : 0}% from the cache · ${count(sum('output'))} out`));
  if (f.left !== undefined) lines.push(row(l, 'left today', count(f.left)));
  return card(l, 'session receipt', lines);
}
