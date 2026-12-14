import readline from 'node:readline';

const KEY_RE = /^(qf_|sk-|qk_)[A-Za-z0-9_-]{8,}$/;

export function validKey(key) {
  if (typeof key !== 'string' || key === '') return false;
  return KEY_RE.test(key) || (key.length >= 16 && !/\s/.test(key));
}

export function redact(text, key) {
  if (!key) return String(text);
  return String(text).split(key).join('<key>');
}

export function promptHidden(question, input = process.stdin, output = process.stderr) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output, terminal: !!input.isTTY });
    let muted = false;
    rl._writeToOutput = (s) => { if (!muted) output.write(s); };
    rl.question(question, (answer) => {
      muted = false;
      output.write('\n');
      rl.close();
      resolve(answer.trim());
    });
    muted = true;
    rl.once('close', () => resolve(''));
  });
}
