// llm-key code: our own terminal, built on pi. pi is set up once in ~/.llm-key, a pi or any other tool the person has stays as it is
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MODELS } from './models.mjs';
import { look, codeCard, FRAMES } from './look.mjs';

const TERM = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'term');
const CLI = path.join('node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'cli.js');
const PHOTON = path.join('node_modules', '@silvia-odwyer', 'photon-node', 'photon_rs.js');
const SETTINGS = { quietStartup: true, collapseChangelog: true, hideThinkingBlock: true, defaultThinkingLevel: 'low', autocompleteMaxVisible: 8, editorPaddingX: 2, defaultProjectTrust: 'never', retry: { maxRetries: 3, baseDelayMs: 2000 } };
const KEYS = { 'tui.editor.yank': [] }; // ctrl+y opens our list of what can be copied
const HOW = `Work in small steps and check them: after a change run the test or the command that proves it. When work is finished, end with at most three short lines: "done: ..." only for what a command or a test of this turn showed, else "changed, not checked: ..."; "open: ..." for what is left; "your turn: ..." for what the person has to do. Leave out a line that has nothing to say. Answer in the language of the person. Show a command to copy in its own code block. A word like HIDDEN_api_key_0a1b2c stands for a real key you do not get to see: use it in files and commands exactly as it is, the key is put in when they run. Never ask for the key itself; when the person asks for it, name the file it is in.`;

export const short = (name) => name.toLowerCase().replace(/ uncensored$/, '').replace(/ (1214|35b a3b|30b|mini)\b/g, '');
const word = (name) => short(name).replace(/^muse /, '').split(' ')[0]; // what a person types after --model
const newer = (have, need) => { const a = have.split('.').map(Number), b = need.split('.').map(Number); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return true; };
const ago = (ms) => ms < 3600000 ? `${Math.max(1, Math.round(ms / 60000))}m` : ms < 172800000 ? `${Math.round(ms / 3600000)}h` : `${Math.round(ms / 86400000)}d`;

const OWN = { '--url': 'url', '--key-env': 'keyEnv', '--window': 'window', '--out': 'out' };
export function codeArgs(args) {
  const o = { pass: [], text: [] };
  let lone;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { o.pass.push(...args.slice(i + 1)); break; }
    if (['-c', '--continue', '-r', '--resume'].includes(a)) o.pass.push({ '--continue': '-c', '--resume': '-r' }[a] || a);
    else if (a === '-p' || a === '--print') o.print = true;
    else if (a === '--no-ask') o.ask = false;
    else if (a === '--setup') o.setup = true;
    else if (a === '--uncensored') continue;
    else if (a === '--model') o.model = args[++i] ?? '';
    else if (a === '--effort') o.effort = args[++i] ?? '';
    else if (a === '--pictures') { o.pictures = true; lone ??= a; }
    else if (OWN[a]) { o[OWN[a]] = args[++i] ?? ''; lone ??= a; }
    else if (a.startsWith('-')) return { bad: `unknown option: ${a} · options for pi itself go after --` };
    else o.text.push(a);
  }
  if (o.url === undefined) {
    if (lone) return { bad: `${lone} goes with --url` };
    const m = o.model === undefined ? MODELS[0] : MODELS.find((x) => x.id === o.model || short(x.name) === o.model || word(x.name) === o.model);
    if (!m) return { bad: `--model takes one of: ${MODELS.map((x) => word(x.name)).join(', ')}` };
    if (o.effort !== undefined && !m.efforts?.includes(o.effort)) return { bad: m.efforts ? `--effort takes one of: ${m.efforts.join(', ')}` : `${word(m.name)} has one level, leave --effort out` };
    if (o.model !== undefined) o.model = m.id;
  }
  if (o.print && !o.text.length) return { bad: 'say what to answer, for example: npx llm-key code -p "what does this repo do"' };
  return o;
}

// npx tells us where its npm is. without it npm from the path is used
function npm(env) {
  const file = env.npm_execpath && path.join(path.dirname(env.npm_execpath), 'npm-cli.js');
  return file && fs.existsSync(file) ? [process.execPath, [file], {}] : ['npm', [], { shell: process.platform === 'win32' }];
}

async function setup({ home, env, err, io, l }) {
  const lock = fs.readFileSync(path.join(TERM, 'pi-lock.json'), 'utf8'), root = JSON.parse(lock).packages[''], version = root.dependencies['@earendil-works/pi-coding-agent'], dir = path.join(home, `pi-${version}`);
  if (fs.existsSync(path.join(dir, CLI))) return { dir };
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const tmp = fs.mkdtempSync(path.join(home, 'new-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ private: true, ...root }));
  fs.writeFileSync(path.join(tmp, 'package-lock.json'), lock);
  const [bin, first, extra] = npm(env), screen = io.stderr || process.stderr, say = `setting up the terminal · pi ${version} · once, about 125 mb`;
  let tick = 0, text = '';
  const timer = l.on ? setInterval(() => screen.write(`\r\x1b[2K${l.dim(FRAMES[tick++ % FRAMES.length])} ${say}`), 90) : null;
  if (!timer) err(say);
  const code = await new Promise((resolve) => {
    // no install scripts, every package is checked against the hash in our list
    const child = (io.spawn || spawn)(bin, [...first, 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: tmp, env, stdio: ['ignore', 'ignore', 'pipe'], ...extra });
    child.stderr?.on('data', (d) => { text = (text + d).slice(-4000); });
    child.once('error', () => resolve('npm')); child.once('close', resolve);
  });
  if (timer) { clearInterval(timer); screen.write('\r\x1b[2K'); }
  if (code === 0 && fs.existsSync(path.join(tmp, CLI))) {
    try { fs.renameSync(tmp, dir); } catch { fs.rmSync(tmp, { recursive: true, force: true }); } // another window was faster
    if (fs.existsSync(path.join(dir, CLI))) return { dir };
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  const line = text.split('\n').map((x) => x.replace(/^npm (error|ERR!)\s*/, '').trim()).find((x) => x && !/^(code|errno|syscall|A complete log)/.test(x));
  return { bad: code === 'npm' ? 'npm is needed once to set up the terminal · it comes with node' : `could not set up the terminal${line ? ` · ${line.slice(0, 160)}` : ''} · run it again when the net is back` };
}

export async function code({ o, own, env, key, base, version, err, io }) {
  const node = io.nodeVersion || process.versions.node;
  if (!newer(node, '22.19.0')) { err(`llm-key code needs node 22.19 or newer, this is ${node} · the other commands work as they are`); return 2; }
  const top = env.LLM_KEY_HOME || path.join(env.HOME || os.homedir(), '.llm-key'), l = look(io.stderr || process.stderr, env), got = await setup({ home: top, env, err, io, l });
  if (got.bad) { err(got.bad); return 1; }
  if (o.setup) { err('the terminal is ready · start it with: npx llm-key code'); return 0; }
  const agent = path.join(top, 'code');
  fs.mkdirSync(agent, { recursive: true, mode: 0o700 });
  // both files belong to the person once they exist
  for (const [name, value] of [['settings.json', SETTINGS], ['keybindings.json', KEYS]]) if (!fs.existsSync(path.join(agent, name))) fs.writeFileSync(path.join(agent, name), `${JSON.stringify(value, null, 2)}\n`);
  // what the names of hidden keys are made with, one for all sessions of this person
  const saltFile = path.join(top, 'salt');
  let salt = ''; try { salt = fs.readFileSync(saltFile, 'utf8').trim(); } catch {}
  if (!/^[0-9a-f]{64}$/.test(salt)) fs.writeFileSync(saltFile, `${salt = randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
  const cwd = io.cwd || process.cwd(), talks = path.join(agent, 'sessions', `--${cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`);
  let last; try { last = Math.max(...fs.readdirSync(talks).filter((f) => f.endsWith('.jsonl')).map((f) => fs.statSync(path.join(talks, f)).mtimeMs)); } catch {}
  const room = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-')), receipt = path.join(room, 'receipt.json');
  const models = own?.models || [...MODELS].sort((a, b) => (b.id === o.model) - (a.id === o.model)).map((m) => ({ id: m.id, label: short(m.name), window: m.window, out: m.out, vision: !!m.vision, efforts: m.efforts }));
  const config = { version, name: 'Veredus', base, receipt, salt, models, single: key.startsWith('qf_'), own: own?.host, ask: o.ask, effort: o.effort, look: pathToFileURL(path.join(TERM, '..', 'lib', 'look.mjs')).href, photon: pathToFileURL(path.join(got.dir, PHOTON)).href, ...(last > 0 ? { last: ago(Date.now() - last) } : {}) };
  const rest = Object.fromEntries(Object.entries(env).filter(([name, value]) => name !== 'QUOTUM_API_KEY' && !(key && typeof value === 'string' && value.includes(key))));
  const file = (name) => path.join(TERM, name);
  const argv = [path.join(got.dir, CLI), '--no-extensions', '--extension', file('ext.ts'), '--no-skills', '--no-prompt-templates', '--no-themes', '--theme', file('day.json'), '--theme', file('night.json'), '--use-theme', 'llm-key-day/llm-key-night',
    '--model', `llm-key/${models[0].id}`, '--models', own ? 'llm-key/**' : 'llm-key/*', '--append-system-prompt', HOW, ...o.pass, ...(o.print ? ['-p'] : []), ...(o.text.length ? [o.text.join(' ')] : [])];
  const signals = io.signals || process, quiet = () => {};
  let child;
  const stop = () => child?.kill('SIGTERM');
  signals.on('SIGINT', quiet); signals.on('SIGTERM', stop); signals.on('SIGHUP', stop);
  try {
    const end = await new Promise((resolve) => {
      child = (io.spawn || spawn)(process.execPath, argv, { cwd, stdio: 'inherit', env: { ...rest, PI_CODING_AGENT_DIR: agent, PI_SKIP_VERSION_CHECK: '1', PI_OFFLINE: '1', LLM_KEY_TERM: JSON.stringify(config), LLM_KEY_TERM_KEY: key || 'none' } });
      child.once('error', () => resolve(1)); child.once('close', (n, signal) => resolve(n ?? (signal === 'SIGINT' ? 130 : 143)));
    });
    let facts; try { facts = JSON.parse(fs.readFileSync(receipt, 'utf8')); } catch {}
    if (facts?.models.length && !o.print) err(`${codeCard(l, facts)}\n${l.dim('go on later · npx llm-key code -c')}`);
    return end;
  } finally {
    signals.removeListener('SIGINT', quiet); signals.removeListener('SIGTERM', stop); signals.removeListener('SIGHUP', stop);
    fs.rmSync(room, { recursive: true, force: true });
  }
}
