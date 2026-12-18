export const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const PALETTE = {
  dark: { acid: '38;5;118', hot: '38;5;201', cyan: '38;5;51', fail: '38;5;203', dim: '38;5;246' },
  light: { acid: '38;5;22', hot: '38;5;127', cyan: '38;5;23', fail: '38;5;160', dim: '38;5;242' },
  basic: { acid: '92', hot: '95', cyan: '96', fail: '91', dim: '2' },
  mono: { acid: '1', hot: '1', cyan: '1', fail: '4', dim: '' },
};

const RAMP = {
  dark: [118, 84, 50, 51, 87, 123, 159, 153, 147, 183, 213, 207, 201, 207, 213, 183, 147, 153, 159, 123, 87, 51, 50, 84],
  light: [22, 23, 24, 25, 55, 91, 90, 127, 126, 125, 126, 127, 90, 91, 55, 25, 24, 23],
};

export function look(stream, env) {
  const on = !!stream?.isTTY && env.TERM !== 'dumb';
  const bg = Number((env.COLORFGBG || '').split(';').pop());
  const set = 'NO_COLOR' in env ? 'mono' : !/256|truecolor|24bit/.test(`${env.TERM || ''} ${env.COLORTERM || ''}`) ? 'basic' : bg === 7 || bg === 15 ? 'light' : 'dark';
  const paint = (code) => (s) => on && code ? `\x1b[${code}m${s}\x1b[0m` : s;
  const p = PALETTE[set];
  const ramp = RAMP[set];
  const shine = (s, phase = 0) => !on || !ramp ? s : [...s].map((ch, i) => ch === ' ' ? ch : `\x1b[1;38;5;${ramp[((i + phase) % ramp.length + ramp.length) % ramp.length]}m${ch}`).join('') + '\x1b[0m';
  return { on, set, acid: paint(p.acid), hot: paint(p.hot), cyan: paint(p.cyan), red: paint(p.fail), dim: paint(p.dim), bold: paint('1'), shine };
}

export function banner(l, version) {
  return `${l.acid('●━━┳┳╸')} ${l.bold('llm-key')} ${l.dim(version)}\n${l.dim('       officina · qwen 4 35b a3b · on gpus we host')}\n`;
}

const sweep = (l, s, tick) => {
  const at = tick % (s.length + 12) - 6;
  return [...s].map((ch, i) => Math.abs(i - at) <= 3 ? l.shine(ch, i - at + 6) : ch).join('');
};

export function liveRows(stream, l, labels, { setInterval: every = setInterval, clearInterval: stop = clearInterval, setTimeout: later = setTimeout, ms = 80 } = {}) {
  if (!l.on) return null;
  const width = Math.max(...labels.map((s) => s.length));
  const state = labels.map(() => null);
  const landed = labels.map(() => -1);
  let tick = 0;
  let drawn = false;
  const draw = () => {
    let s = drawn ? `\x1b[${labels.length}A` : '';
    labels.forEach((label, i) => {
      const mark = state[i] === null ? l.hot(FRAMES[tick % FRAMES.length]) : state[i].ok ? l.acid('●') : l.red('●');
      const flash = state[i]?.ok && landed[i] >= 0 && tick - landed[i] < 8;
      const name = state[i] === null ? sweep(l, label.padEnd(width), tick) : flash ? l.shine(label.padEnd(width), 2 * tick) : label.padEnd(width);
      const text = state[i] === null ? l.shine('swarming', -tick - i * 3) : flash ? l.acid(state[i].text) : l.dim(state[i].text);
      s += `\r\x1b[2K${mark} ${name}  ${text}\n`;
    });
    stream.write(s);
    drawn = true;
  };
  draw();
  const timer = every(() => { tick++; draw(); }, ms);
  return {
    look: l,
    done(i, ok, text) { state[i] = { ok, text }; landed[i] = tick; draw(); },
    stop() { stop(timer); landed.fill(-99); draw(); },
    async flourish(card, r) {
      if (r.overlap === undefined) return;
      const plain = `${r.overlap}% overlap`;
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

export function receipt(answers) {
  const ok = answers.filter((a) => !a.error);
  const sets = ok.map((a) => words(a.answer));
  const scores = ok.map((_, i) => ok.length < 2 ? null : sets.reduce((s, set, j) => j === i ? s : s + overlap(sets[i], set), 0) / (ok.length - 1));
  const fastest = [...ok].sort((a, b) => a.ms - b.ms)[0];
  const r = { answered: ok.length, total: answers.length, fastest, tokens: ok.reduce((s, a) => s + (a.usage.completion_tokens || 0), 0) };
  if (ok.length >= 2) {
    r.overlap = Math.round(100 * scores.reduce((s, v) => s + v, 0) / ok.length);
    const order = ok.map((a, i) => [a, scores[i]]).sort((x, y) => y[1] - x[1] || x[0].ms - y[0].ms);
    r.consensus = order[0][0];
    if (ok.length >= 3 && order.at(-1)[1] < 0.6 * order[0][1]) r.dissent = order.at(-1)[0];
  }
  return r;
}

export function receiptCard(l, r) {
  const lines = [
    [r.overlap === undefined ? l.bold(`${r.answered}/${r.total} answered`) : l.acid(l.bold(`${r.overlap}% overlap`)), r.overlap === undefined ? `${r.answered}/${r.total} answered` : `${r.overlap}% overlap`],
  ];
  const row = (k, v, paint) => lines.push([`${l.dim(k.padEnd(10))} ${paint(v)}`, `${k.padEnd(10)} ${v}`]);
  if (r.consensus) row('consensus', r.consensus.name, l.cyan);
  if (r.consensus) row('dissent', r.dissent ? r.dissent.name : 'none', r.dissent ? l.hot : l.dim);
  if (r.fastest) row('fastest', `${r.fastest.name} · ${r.fastest.ms} ms`, (s) => s);
  if (r.overlap !== undefined) row('swarmed', `${r.answered}/${r.total} answered · ${r.tokens} tokens out`, l.dim);
  const width = Math.max(...lines.map(([, plain]) => plain.length), 16);
  const top = `${l.dim('╭─ ')}${l.bold('swarm receipt')}${l.dim(` ${'─'.repeat(width - 14)}╮`)}`;
  const body = lines.map(([text, plain]) => `${l.dim('│')} ${text}${' '.repeat(width - plain.length)} ${l.dim('│')}`);
  return [top, ...body, l.dim(`╰${'─'.repeat(width + 2)}╯`)].join('\n');
}
