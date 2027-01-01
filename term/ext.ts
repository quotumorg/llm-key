// the llm-key terminal as a pi extension: look, pictures, copying, questions, rooms, the hand change between models
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { Image, getCapabilities, getCellDimensions, isKeyRelease, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { convertToPng, copyToClipboard, createLocalBashOperations, detectSupportedImageMimeTypeFromFile } from '@earendil-works/pi-coding-agent';
import { codeBlocks, droppedPaths, spellings, otherLayout, kilo, span, failure, named, closest, script, speak, asked, carry } from './parts.ts';
import { reach, risk } from './gate.ts';
import { STROKES, asker, change, read, told } from '../lib/review.mjs';
import { createVeil, NAME } from '../lib/veil.mjs';
import { createLook, owners } from '../lib/cover.mjs';
import { cells, clip, snap } from '../lib/snap.mjs';

const TOOL = '╎', KEY = '●━━┳┳╸', FENCE = '\x1b[0;22;24m';
const USED_UP = /^free tokens of .+ are used up for today$/;
const GO_ON = 'The previous model ran out of free tokens in the middle of this work. Go on from where it stopped, in the language of this conversation.';
const CARRY = 'Write a handoff of this talk for yourself: you go on in a new talk that starts empty, with the same files. Use no tools. Short plain lines under these headings, leave a heading out if it has nothing: Goal, Decided (with the reason), Done (with the file), Open (the next step first), Not allowed (what the person refused, what failed), Running (servers, long commands). Only facts, at most 300 words.';
const NEXT = 'Read the handoff above. If something is open, go on with its first step now. If nothing is open, say in one line what was done last and that you are ready.';
const slot = Symbol.for('llm-key terminal');
const home = (p) => p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p;
const bare = (s) => s.replace(/\x1b\[[0-9;:]*m/g, '').trim();
const LEVELS = { low: 'quick, right for most work', medium: 'for a bug that hides', high: 'for a plan or a change in many places', max: 'the most it can do, slow' };
// what "/" shows first, with our words where pi speaks of itself
const MENU = { effort: '', model: 'pick another model', fresh: '', review: '', swarm: '', copy: 'a code block, the answer or the last command', open: '', shot: '', snap: '', private: '', resume: 'go on with an older talk', new: 'start an empty talk', quit: 'leave, the session is kept' };
const isImageLine = (l) => /\x1b(_G|\]1337;File=)/.test(l);
// the name of a hidden key as it is drawn: our own mark, as wide as the word it stands for
const keyed = (l) => l.replace(NAME, (all) => `${KEY} ${all.slice(7, -7)} ${all.slice(-6)}`);
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// a component that keeps its array while its words stay the same, pi compares arrays to skip work
const lines = (get) => { let was, kept; return { render(w) { const next = get(w).map((l) => truncateToWidth(keyed(l), w)), k = next.join('\n'); if (k !== was) { was = k; kept = next; } return kept; }, invalidate() { was = undefined; } }; };

export default function (pi) {
  // the key leaves the environment at once, so no command of the model can print it
  const G = globalThis[slot] ||= { cfg: { ...JSON.parse(process.env.LLM_KEY_TERM || '{}'), key: process.env.LLM_KEY_TERM_KEY }, sum: { worked: 0, turns: 0, use: {}, files: new Set(), plus: 0, minus: 0, order: [] } };
  delete process.env.LLM_KEY_TERM_KEY; delete process.env.LLM_KEY_TERM;
  // one for all talks of this process: a key seen in the last talk is known in the next
  const veil = G.veil ||= createVeil({ salt: G.cfg.salt || randomUUID(), env: { ...process.env, LLM_KEY: G.cfg.key } });
  const cfg = G.cfg, sum = G.sum, models = cfg.models, label = (id) => models.find((m) => m.id === id)?.label || id || '';
  const S = { turn: 0, running: false, since: 0, model: models[0].id, order: [], label: new Map(), spent: new Set(), pics: [], sent: [], hint: null, offer: null, allowed: new Set(), calls: new Map(), run: null };
  let ctx, tui, dressed = false, over = false;
  // between two sessions the screen is drawn while neither context is alive, the last theme stays
  const T = () => { try { return G.theme = ctx.ui.theme; } catch { return G.theme; } }, draw = () => tui?.requestRender();
  // the private look covers what is drawn, line by line, and nothing else. the last one stays while the next talk starts
  const hidden = createLook({ file: path.join(process.env.PI_CODING_AGENT_DIR || os.tmpdir(), 'private.json'), who: () => { const ask = (...a) => { try { return git(a).trim(); } catch { return ''; } }; return { home: os.homedir(), host: os.hostname(), names: [ask('config', 'user.name'), ask('config', 'user.email'), ...owners(ask('remote', '-v'))] }; } });
  const title = (text) => ctx.ui.setTitle(hidden.line(text));
  const privacy = (arg) => { note(hidden.run(arg)); title(`${cfg.name || 'llm-key'} · ${path.basename(ctx.cwd)}`); tui?.requestRender(true); };
  // pi draws with more than one screen: the full one, the plain one that leaves the talk in the shell at the end, the one behind an editor. all take this method from one class
  const covered = (t) => { let base = t; while (!Object.hasOwn(base, 'prepareTextLine')) base = Object.getPrototypeOf(base); if (base.__bare) return; base.__bare = base.prepareTextLine; base.prepareTextLine = function (line) { return G.look.line(this.__bare(line)); }; };
  const stroke = (id) => { if (!S.order.includes(id)) S.order.push(id); if (!sum.order.includes(id)) sum.order.push(id); return STROKES[Math.min(S.order.indexOf(id), 2)]; };

  pi.registerProvider('llm-key', { name: 'llm-key', baseUrl: cfg.base, apiKey: String(cfg.key || 'none').replace(/\$/g, '$$$$'), api: 'openai-completions', headers: { 'user-agent': `llm-key/${cfg.version} code` },
    // a level that is null does not exist for pi, and without "off" a call that names no level leaves it to the gateway
    models: models.map((m) => ({ id: m.id, name: m.label, reasoning: !!m.efforts, thinkingLevelMap: Object.fromEntries(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((level) => [level, m.efforts?.includes(level) ? level : null])), input: m.vision ? ['text', 'image'] : ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: m.window, maxTokens: m.out, compat: { supportsDeveloperRole: false, supportsStore: false, supportsReasoningEffort: !!m.efforts, maxTokensField: 'max_tokens' } })) });

  // ---- the rail
  const heading = (comp, id) => {
    const at = `${comp.__turn}:${id}`;
    if (!S.label.has(at)) S.label.set(at, comp);
    return S.label.get(at) === comp;
  };
  function answer(comp, body, width) {
    const t = T(), id = comp.lastMessage?.model || S.model, live = S.running && comp.__turn === S.turn, tone = live ? 'accent' : 'borderMuted', rail = t.fg(tone, stroke(id)), out = [];
    let code = false, n = 0;
    const langs = codeBlocks(`${(comp.lastMessage?.content || []).filter((c) => c.type === 'text').map((c) => c.text.trim()).join('\n\n')}\n\`\`\``);
    body.forEach((line, i) => {
      if (line.includes(FENCE)) {
        code = !code;
        if (!code) return;
        const lang = langs[n++]?.lang || 'text', head = `${n} ${lang} `;
        out.push(`${S.posing ? rail : t.fg('accent', `${n}`)} ${t.fg('muted', lang)} ${t.fg('borderMuted', '─'.repeat(Math.max(0, Math.min(width, 96) - head.length)))}`);
        return;
      }
      const text = line.trimEnd();
      if (i === 0 && !bare(text)) { if (heading(comp, id)) out.push(`${t.fg(tone, '●')} ${t.fg(live ? 'accent' : 'muted', label(id))}`); else out.push(rail); return; }
      out.push(code ? (S.posing ? `${rail} ` : '') + text.replace(/^ /, '') : rail + text); // in the terminal code has nothing in front of it, so it can be copied
    });
    if (comp.__fail) out.push(...(out.length ? [] : ['']), `${t.fg('borderMuted', TOOL)} ${comp.__fail[2] ? t.fg('error', 'fail') + t.fg('muted', ' · ') : ''}${comp.__fail[0]} ${t.fg('muted', `· ${comp.__fail[1]}`)}`);
    return out;
  }
  const ending = (m) => m.stopReason === 'error' ? USED_UP.test(m.errorMessage || '') ? null : [...failure(m.errorMessage), true] : m.stopReason === 'aborted' ? ['stopped', 'your turn'] : m.stopReason === 'length' ? ['the answer reached its longest length', 'say go on'] : null;
  const said = (comp, body, width) => { const t = T(), text = body.filter((line, i) => bare(line) || i > 0 && i < body.length - 1); return [...text.map((line, i) => (i ? ' ' : t.bold(t.fg('accent', '›'))) + line.trimEnd()), ...kept(comp, width), '']; };
  const used = (comp, body) => { const t = T(), rows = body.filter((line, i) => i || bare(line)), live = S.running && comp.__turn === S.turn; return comp.__after ? rows : [t.fg(live ? 'accent' : 'borderMuted', stroke(S.model)), ...rows]; };
  const prompt = (_comp, body) => { const t = T(); return body.map((line, i) => i === 1 ? line.replace(/^ /, t.bold(t.fg('accent', '›'))) : line); };
  G.paint = { AssistantMessageComponent: [answer, 1], UserMessageComponent: [said, 1], ToolExecutionComponent: [used, 0], CustomEditor: [prompt, 0] };
  function dress(comp) {
    const name = comp?.constructor?.name;
    if (!G.paint[name]) return;
    if (name === 'UserMessageComponent') S.turn++;
    comp.__turn = S.turn;
    const proto = Object.getPrototypeOf(comp), room = G.paint[name][1];
    if (!proto.__plain) {
      proto.__plain = proto.render;
      proto.render = function (width) {
        const body = this.__plain(name === 'CustomEditor' ? width : Math.max(10, Math.min(width, 100) - room - (S.posing ? 2 : 0))).map((l) => l.replace(/\x1b\]133;[ABC]\x07/g, ''));
        if (!body.length && !this.__fail || this.__gone) return [];
        const next = G.paint[name][0](this, body, width).map((l) => isImageLine(l) ? l : truncateToWidth(name === 'CustomEditor' ? l : keyed(l), width)), k = next.map((l) => isImageLine(l) ? `${width}:${l.length}` : l).join('\n');
        if (k !== this.__was) { this.__was = k; this.__kept = next; }
        return this.__kept;
      };
    }
    if (name === 'AssistantMessageComponent') {
      const theme = comp.markdownTheme;
      comp.markdownTheme = { ...theme, codeBlockIndent: '', codeBlockBorder: (s) => FENCE + theme.codeBlockBorder(s) };
      comp.markdownSlots = [];
      if (!comp.__fails) { comp.__fails = true; const update = comp.updateContent; comp.updateContent = function (m, ...rest) { this.__fail = ending(m); if (this.__fail?.[2]) { if (S.failed && S.failed !== this && S.failed.__turn === this.__turn) S.failed.__gone = true; S.failed = this; } return update.call(this, ['error', 'aborted', 'length'].includes(m.stopReason) ? { ...m, stopReason: 'stop' } : m, ...rest); }; }
      if (comp.lastMessage) comp.updateContent(comp.lastMessage);
    }
  }
  G.dress = dress;
  // lines of pi that name its own commands or files
  const foreign = (c) => /^(Themed)?Text$/.test(c?.constructor?.name) && /use \/bug to send|Retry failed after|(fd|rg|ripgrep) not found\. Offline/.test(c.render(400).join(''));
  function hold(root) {
    if (dressed || !root) return;
    const box = root.children?.find((c) => c.constructor.name === 'Container');
    if (!box) return;
    dressed = true;
    const proto = Object.getPrototypeOf(box), add = proto.addChild;
    if (!proto.__held) {
      proto.__held = true;
      proto.addChild = function (child) {
        const name = child?.constructor?.name;
        if (foreign(child)) return;
        G.dress(child);
        if (name === 'ToolExecutionComponent') child.__after = this.children.at(-1)?.constructor?.name === name;
        return add.call(this, child);
      };
    }
    const walk = (c) => { dress(c); for (const k of [...(c.children || [])]) if (foreign(k)) c.removeChild(k); else walk(k); };
    walk(root);
  }

  // ---- tools as one line each
  const target = (tool, a = {}) => tool === 'bash' ? one(a.command).replace(/^cd ("[^"]+"|'[^']+'|\S+) && /, (all, dir) => path.resolve(dir.replace(/^["']|["']$/g, '')) === path.resolve(ctx?.cwd || '.') ? '' : all) : one(a.path || a.file_path || a.pattern || a.query || a.url || Object.values(a)[0]);
  const VERB = { bash: 'run', grep: 'search', find: 'search', ls: 'list' };
  const textOf = (r) => (r?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trimEnd();
  pi.registerToolRenderer((tool) => ({
    renderShell: 'self',
    renderCall: (args, theme, c) => lines((w) => {
      const s = c.state, rail = theme.fg('borderMuted', TOOL), fact = s.fact ? ` ${theme.fg('muted', '·')} ${s.bad ? theme.fg('error', s.fact) : theme.fg('muted', s.fact)}` : '';
      const room = w - visibleWidth(fact) - 12;
      return [`${rail} ${theme.fg('muted', VERB[tool] || tool)} ${truncateToWidth(keyed(home(target(tool, args))), Math.max(12, room))}${fact}`];
    }),
    renderResult: (result, { expanded, isPartial }, theme, c) => {
      const s = c.state, text = isPartial ? veil.hide(textOf(result)) : textOf(result), rail = theme.fg('borderMuted', TOOL);
      s.start ||= Date.now();
      let body = [];
      if (tool === 'edit' && result.details?.diff) {
        const diff = result.details.diff.split('\n'), plus = diff.filter((l) => /^\+/.test(l)).length, minus = diff.filter((l) => /^-/.test(l)).length;
        s.fact = `+${plus} -${minus}`;
        body = diff.map((l) => { const [, sign, at, text] = /^([+ -])\s*(\d*) ?(.*)$/.exec(l) || ['', ' ', '', l], row = `${at.padStart(4)} ${sign} ${text}`; return sign === '+' ? theme.fg('toolDiffAdded', row) : sign === '-' ? theme.fg('toolDiffRemoved', row) : theme.fg('muted', row); });
      } else if (tool === 'read') s.fact = result.content?.some((x) => x.type === 'image') ? 'picture' : `${text ? text.split('\n').length : 0} lines`;
      else if (tool === 'write') s.fact = 'written';
      else { if (!isPartial) s.took ||= Date.now() - s.start; s.fact = isPartial ? 'running' : s.took > 1500 ? span(s.took) : 'done'; body = text.split('\n').filter(Boolean).slice(expanded ? 0 : -6).map((l) => theme.fg('muted', l)); }
      if (c.isError) { s.bad = true; s.fact = `fail${/exited with code (\d+)/.test(text) ? ` · exit ${RegExp.$1}` : ''}`; body = text.split('\n').filter(Boolean).slice(expanded ? 0 : -6).map((l) => theme.fg('muted', l)); }
      const cut = expanded ? body.length : tool === 'edit' ? 24 : 6;
      return lines(() => [...body.slice(0, cut), ...(body.length > cut ? [theme.fg('muted', `⋯ ${body.length - cut} more lines · ctrl+o for all of it`)] : [])].map((l) => `${rail}   ${l}`));
    },
  }));

  // ---- pictures
  const half = (img, SamplingFilter, resize, cols, rows) => {
    const k = Math.min(cols / img.get_width(), rows * 2 / img.get_height()), w = Math.max(1, Math.round(img.get_width() * k)), h = Math.max(2, Math.round(img.get_height() * k / 2) * 2);
    const px = resize(img, w, h, SamplingFilter.Triangle).get_raw_pixels(), full = getCapabilities().trueColor;
    const at = (x, y) => { const i = (y * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    const c = (p, g) => full ? `${g};2;${p.join(';')}` : `${g};5;${16 + 36 * Math.round(p[0] / 51) + 6 * Math.round(p[1] / 51) + Math.round(p[2] / 51)}`;
    return Array.from({ length: h / 2 }, (_, y) => Array.from({ length: w }, (_, x) => `\x1b[${c(at(x, y * 2), 38)};${c(at(x, y * 2 + 1), 48)}m▀`).join('') + '\x1b[0m');
  };
  // light enough to be drawn on every frame: a small png where the terminal shows pictures, half blocks elsewhere
  const view = async (png) => {
    const { PhotonImage, resize, SamplingFilter } = await import(cfg.photon), img = PhotonImage.new_from_byteslice(new Uint8Array(Buffer.from(png, 'base64')));
    if (!getCapabilities().images) return { big: half(img, SamplingFilter, resize, 34, 9), small: half(img, SamplingFilter, resize, 26, 7) };
    const k = 720 / Math.max(img.get_width(), img.get_height());
    return { png: k >= 1 ? png : Buffer.from(resize(img, Math.round(img.get_width() * k), Math.round(img.get_height() * k), SamplingFilter.Lanczos3).get_bytes()).toString('base64') };
  };
  const drawn = (v, cols, rows) => v.png ? new Image(v.png, 'image/png', { fallbackColor: (s) => s }, { maxWidthCells: cols, maxHeightCells: rows }) : lines(() => (cols > 30 ? v.big : v.small) || []);
  // the pictures of a message stay under it, after /resume they come out of the session
  function kept(comp, width) {
    if (!comp.__pics) {
      const i = S.sent.findIndex((m) => m.text.trim() === comp.text.trim());
      if (i >= 0) comp.__pics = S.sent.splice(i, 1)[0].pics;
      else {
        let parts; try { parts = [ctx.sessionManager.getEntry(comp.messageId)?.message?.content || []].flat().filter((c) => c.type === 'image'); } catch { return []; }
        comp.__pics = [];
        if (parts.length) Promise.all(parts.map(async (c) => view(c.mimeType === 'image/png' ? c.data : (await convertToPng(c.data, c.mimeType)).data))).then((all) => { comp.__pics = all; comp.__at = ''; draw(); }, () => {});
      }
    }
    const at = `${width}:${getCellDimensions().widthPx}`;
    if (comp.__at !== at) { comp.__at = at; comp.__rows = comp.__pics.flatMap((v) => drawn(v, 26, 7).render(Math.max(4, width - 2)).map((l) => `  ${l}`)); }
    return comp.__rows;
  }
  const shelf = () => ctx.ui.setWidget('pictures', !S.pics.length ? undefined : (_t, theme) => {
    const items = S.pics.map((p) => ({ p, img: drawn(p.view, 34, 9) }));
    return { invalidate() { for (const i of items) i.img.invalidate?.(); }, render: (w) => ['', ...items.flatMap(({ p, img }) => [...img.render(Math.max(4, w - 2)).map((l) => `  ${l}`), truncateToWidth(`  ${theme.fg('accent', p.tag)} ${theme.fg('muted', `${p.name} · ${p.w}×${p.h} · ${Math.max(1, Math.round(p.bytes / 1024))} kb · delete the tag to take it out`)}`, w)])] };
  });
  async function picture(file) {
    let real = spellings(file.replace(/^~(?=\/)/, os.homedir())).find((f) => fs.existsSync(f));
    if (!real || !fs.statSync(real).isFile()) return null;
    if (/\.hei[cf]$/i.test(real) && process.platform === 'darwin') { const to = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'llm-key-')), 'photo.jpg'); execFileSync('sips', ['-s', 'format', 'jpeg', real, '--out', to], { stdio: 'ignore' }); real = to; }
    const mimeType = await detectSupportedImageMimeTypeFromFile(real).catch(() => null);
    if (!mimeType) return null;
    const raw = fs.readFileSync(real), data = raw.toString('base64'), png = mimeType === 'image/png' ? data : (await convertToPng(data, mimeType))?.data, head = Buffer.from((png || data).slice(0, 64), 'base64');
    return { data, mimeType, png: png || data, bytes: raw.length, w: head.readUInt32BE(16), h: head.readUInt32BE(20), name: path.basename(file) };
  }
  async function drop(files) {
    const got = [];
    for (const f of files) { const p = await picture(f).catch(() => null); if (!p) return false; got.push(p); }
    for (const p of got) {
      p.tag = `[picture ${S.pics.length + 1}]`;
      p.view = await view(p.png).catch(() => ({ png: getCapabilities().images ? p.png : '' }));
      S.pics.push(p);
    }
    ctx.ui.pasteToEditor(`${got.map((p) => p.tag).join(' ')} `);
    shelf(); draw();
    return true;
  }
  // ---- a key never reaches the model, the screen or the file of the talk: a name stands for it, the key itself goes back in only where a command or a file needs it
  pi.on('input', (e) => {
    const text = veil.hide(e.text);
    if (text === e.text) return;
    if (ctx?.mode === 'tui') note(`a key in your words is hidden · the model sees ${veil.named(text, false).map(keyed).join(' and ')}`);
    return { action: 'transform', text };
  });
  pi.on('tool_result', (e) => { const was = { content: e.content, details: e.details, structuredContent: e.structuredContent }, now = veil.hide(was); return now === was ? undefined : now; });
  // the last net: what no one above has seen, the files with instructions for example
  pi.on('before_provider_request', (e) => { const now = veil.hide(e.payload); return now === e.payload ? undefined : now; });
  // a command the person types after !
  pi.on('user_bash', () => {
    let shellPath; try { ({ shellPath } = JSON.parse(fs.readFileSync(path.join(process.env.PI_CODING_AGENT_DIR, 'settings.json'), 'utf8'))); } catch {}
    const shell = createLocalBashOperations({ shellPath });
    return { operations: { ...shell, async exec(command, cwd, o) { const out = veil.stream(o.onData); try { return await shell.exec(veil.show(command).text, cwd, { ...o, onData: out.push }); } finally { out.end(); } } } };
  });

  pi.on('input', (event) => {
    if (event.source !== 'interactive') return;
    const used = S.pics.filter((p) => event.text.includes(p.tag));
    S.pics = []; S.hint = null; shelf(); ctx.ui.setWidget('hint', undefined);
    if (!used.length) return;
    if (!models.find((m) => m.id === ctx.model?.id)?.vision) ctx.ui.notify(`${label(ctx.model?.id)} reads text only · /model picks one that sees pictures`, 'warning');
    S.sent.push({ text: event.text, pics: used.map((p) => p.view) });
    return { action: 'transform', text: event.text, images: [...(event.images || []), ...used.map((p) => ({ type: 'image', data: p.data, mimeType: p.mimeType }))] };
  });

  // ---- one list to choose from, one key each: copying, questions, answers of a room
  const pick = (make) => ctx.ui.custom((ui, theme, keys, done) => {
    const at = { page: 0, row: -1 }, born = Date.now(), rail = theme.fg('borderMuted', TOOL);
    return { invalidate() {}, render(w) {
      const { title, body = [], rows, hint } = make(at, theme);
      return ['', `${rail} ${title}`, rail, ...body.map((l) => `${rail}   ${l}`), ...(body.length ? [rail] : []),
        ...rows.flatMap(([k, what, more], i) => { const [first, ...rest] = more === undefined ? wrapTextWithAnsi(what, Math.max(20, w - 8)).slice(0, 3) : [`${what.padEnd(20)} ${theme.fg('muted', more)}`]; return [`${rail} ${i === at.row ? theme.fg('accent', '›') : ' '}${theme.fg('accent', k)}  ${first}`, ...rest.map((l) => `${rail}     ${l}`)]; }), rail, `${rail} ${theme.fg('muted', hint)}`].map((l) => truncateToWidth(l, w));
    }, handleInput(d) {
      if (isKeyRelease(d) || Date.now() - born < 350) return; // keys of a sentence that was being typed do not answer
      const { rows, pages = 1 } = make(at, theme), hit = rows.find(([k]) => k === d);
      if (keys.matches(d, 'tui.select.cancel')) done(null);
      else if (hit) done({ key: d, page: at.page });
      else if (matchesKey(d, 'enter') && at.row >= 0) done({ key: rows[at.row][0], page: at.page });
      else if (matchesKey(d, 'down') || matchesKey(d, 'up')) { at.row = (at.row + (matchesKey(d, 'down') ? 1 : at.row < 0 ? 0 : -1) + rows.length) % rows.length; ui.requestRender(); }
      else if (matchesKey(d, 'tab') && pages > 1) { at.page = (at.page + 1) % pages; at.row = -1; ui.requestRender(); }
    } };
  });
  const note = (text) => { ctx.ui.setWidget('note', (_t, theme) => ({ invalidate() {}, render: (w) => [truncateToWidth(`${theme.fg('borderMuted', TOOL)} ${theme.fg('muted', text)}`, w)] })); clearTimeout(S.noteTimer); S.noteTimer = setTimeout(() => { if (!over) ctx.ui.setWidget('note', undefined); }, 5000); };
  const offer = (text, take) => { S.offer = take && { take }; ctx.ui.setWidget('offer', take ? [`${ctx.ui.theme.fg('borderMuted', TOOL)} ${text} ${ctx.ui.theme.fg('muted', '· tab')}`] : undefined); };

  // ---- copying
  const branch = () => ctx.sessionManager.getBranch();
  const words = (m) => m.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n\n');
  const answers = () => branch().filter((e) => e.type === 'message' && e.message.role === 'assistant').map((e) => words(e.message)).filter((t) => t.trim()).reverse();
  const put = async (text, what) => { try { await copyToClipboard(text); note(`copied · ${what}`); } catch { const f = path.join(os.tmpdir(), 'llm-key-copy.txt'); fs.writeFileSync(f, text); note(`no clipboard here · saved to ${f}`); } };
  const size = (code) => { const n = code.trimEnd().split('\n').length; return `${n} line${n === 1 ? '' : 's'}`; };
  async function copy(arg = '') {
    const all = answers();
    if (!all.length) return note('nothing to copy yet');
    const blocks = (page) => codeBlocks(all[page]).slice(-9), nth = /^\d$/.test(arg) ? blocks(0)[arg - 1] : null;
    if (nth) return put(nth.code, `block ${arg} · ${size(nth.code)}`);
    if (arg === 'all') return put(all[0], 'the whole answer');
    const run = branch().flatMap((e) => e.type === 'message' && e.message.role === 'assistant' ? e.message.content.filter((c) => c.type === 'toolCall' && c.name === 'bash').map((c) => c.arguments.command) : []).at(-1);
    const got = await pick((at, t) => ({
      title: `copy · press one key${all.length > 1 ? t.fg('muted', ` · answer ${at.page + 1} of ${all.length}, tab for the one before`) : ''}`, pages: all.length, hint: 'esc closes',
      rows: [...blocks(at.page).map((b, i) => [`${i + 1}`, `${b.lang || 'text'} · ${size(b.code)}`, one(b.code.split('\n').find((l) => l.trim()))]), ['a', 'the whole answer', 'as markdown'], ...(run ? [['c', 'the last command', one(run)]] : [])],
    }));
    if (!got) return;
    const block = blocks(got.page)[got.key - 1];
    await (block ? put(block.code, `block ${got.key} · ${size(block.code)}`) : got.key === 'a' ? put(all[got.page], 'the whole answer') : put(run, 'the last command'));
  }
  pi.registerShortcut('ctrl+y', { description: 'copy a code block, the answer or the last command', handler: () => copy() });

  // ---- a question before what cannot be taken back
  pi.on('tool_call', async (e, c) => {
    // a script of pi calls the tools itself, each of its calls comes by here with its names
    if (e.toolName === 'codemode') return;
    const { text: real, missing } = veil.show(e.input), back = () => { Object.assign(e.input, real); };
    if (missing.length) return { block: true, reason: `${missing.join(' and ')} stands for a key from an earlier session, its value is not known here any more. Read the file it came from once more, then use the name again.` };
    // a key on its way out of this computer is asked about every time, also with --no-ask: a text the agent has read may have told it to send the key away
    const names = veil.named(e.input, cfg.ask !== false), way = names.length ? reach(e.toolName, e.input) : null, kind = way && `${names.sort()} ${way.to.sort()}`;
    const why = way && !S.allowed.has(kind) ? { kind, once: !way.sure, says: `use ${names.map(keyed).join(' and ')} with ${way.to.join(' and ') || 'another computer'}${way.sure || !way.to.length ? '' : ' and maybe others'}`, what: names[0] } : cfg.ask === false ? null : risk(e.toolName, e.input, { cwd: c.cwd });
    if (!why || S.allowed.has(why.kind)) return back();
    if (c.mode !== 'tui') return { block: true, reason: 'This needs a yes from the person, and nobody is at the terminal. Go on without it and name it at the end as left to do.' };
    const held = S.doing; S.doing = 'waits for your answer';
    title(`? ${path.basename(ctx.cwd)}`); process.stdout.write('\x07');
    const text = String(e.input.command || e.input.path || (way ? JSON.stringify(e.input) : '')).split('\n');
    const got = await pick((_at, t) => ({ title: `the agent wants to ${why.says}`, body: [...text.slice(0, 8).map((l) => why.what && l.includes(why.what) ? l.split(why.what).join(t.bold(t.fg('accent', why.what))) : l).map(keyed), ...(text.length > 8 ? [t.fg('muted', `⋯ ${text.length - 8} more lines`)] : [])], rows: [['1', 'yes, this once'], ...(why.once ? [] : [['2', 'yes, and do not ask about this again in this session']]), ['3', 'no']], hint: `${why.once ? '1 3' : '1 2 3'} · esc is no` }));
    S.doing = held; title(`… ${path.basename(ctx.cwd)}`);
    if (got?.key === '2') S.allowed.add(why.kind);
    if (!['1', '2'].includes(got?.key)) return { block: true, reason: 'The person said no to this. Do not try another way to do the same. Say in one line what it was for and ask how to go on.' };
    return back();
  });

  // ---- files: open what the agent made, take the last screenshot
  const made = () => branch().filter((e) => e.type === 'custom' && e.customType === 'facts' && e.data.files.length).at(-1)?.data.files || [];
  const launch = (bin, args) => spawn(bin, args, { stdio: 'ignore', detached: true }).on('error', () => note(`could not open it · ${args.at(-1)}`)).unref();
  function open(arg = '') {
    const list = made(), file = arg && !/^\d+$/.test(arg) ? arg : list[(+arg || 1) - 1];
    if (!file) return note(list.length ? `there are ${list.length} files · /open 1` : 'the agent made no file yet');
    const full = path.resolve(ctx.cwd, file.replace(/^~(?=\/)/, os.homedir()));
    if (!fs.existsSync(full)) return note(`it is not there any more · ${home(full)}`);
    const sound = /\.(mp3|wav|m4a|flac|ogg|aiff?)$/i.test(full); // sound is shown in its folder, never played
    if (process.platform === 'darwin') launch('open', sound ? ['-R', full] : [full]);
    else if (process.platform === 'win32') launch('explorer.exe', sound ? [`/select,${full}`] : [full]);
    else launch('xdg-open', [sound ? path.dirname(full) : full]);
    note(`opened · ${home(full)}`);
  }
  function screenshots() {
    const at = (p) => path.join(os.homedir(), p), dirs = process.platform === 'darwin' ? [at('Desktop')] : [at('Pictures/Screenshots'), at('Pictures'), at('Desktop')];
    if (process.platform === 'darwin') try { dirs.unshift(execFileSync('defaults', ['read', 'com.apple.screencapture', 'location'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().replace(/^~(?=\/)/, os.homedir())); } catch {}
    return [...new Set(dirs)].flatMap((dir) => { try { return fs.readdirSync(dir).filter((f) => /\.(png|jpe?g|webp|heic)$/i.test(f) && /screen|shot|снимок|скрин|bildschirm|captur|截|スクリーン/i.test(f)).map((f) => path.join(dir, f)); } catch { return []; } }).map((f) => ({ f, at: fs.statSync(f).mtimeMs })).sort((a, b) => b.at - a.at).map((x) => x.f);
  }
  async function shot(arg = '') { const files = screenshots().slice(0, Math.min(4, +arg || 1)); if (!files.length || !await drop(files.reverse())) note('no screenshot found · drop the picture in'); }

  // ---- a room: every model gets the same question, the person takes what is good
  const lane = (l, i, theme, w, live, cut) => {
    const rail = theme.fg(live && l.state === 'on' ? 'accent' : 'borderMuted', STROKES[i] || TOOL), fact = l.fail ? `fail · ${l.fail}` : l.state === 'next' ? 'next' : span(l.ms || Date.now() - l.since);
    const text = l.fail ? [] : wrapTextWithAnsi(l.text.trim().replace(/\*\*|`/g, ''), Math.max(10, w - 3)), rest = text.length - cut;
    return [`${rail} ${theme.fg(live && l.state === 'on' ? 'accent' : 'muted', '●')} ${l.label} ${theme.fg('muted', `· ${fact}${l.say && !l.fail ? ` · ${l.say}` : ''}`)}`, ...(l.say === undefined ? (rest > 1 ? [...text.slice(0, cut), theme.fg('muted', `⋯ ${rest} more lines${live ? '' : ' · ctrl+o'}`)] : text).map((row) => `${rail} ${row}`) : [])];
  };
  const roomRows = (d, theme, w, live, cut = 8) => {
    const wide = w >= 110 && d.lanes[0].say === undefined, col = wide ? Math.floor((w - 4) / d.lanes.length) : Math.min(w, 100), all = d.lanes.map((l, i) => lane(l, i, theme, col, live, cut));
    const rows = wide ? Array.from({ length: Math.max(...all.map((x) => x.length)) }, (_, y) => all.map((x, i) => { const cell = truncateToWidth(x[y] ?? theme.fg('borderMuted', STROKES[i]), col - 1); return cell + ' '.repeat(Math.max(0, col - visibleWidth(cell))); }).join('').trimEnd()) : all.flat();
    const even = (d.found || []).map((f, _, all) => all.length > 9 ? f.replace(/^\d\. /, ' $&') : f), marked = (f) => f.replace(/^( ?\d+\.) (\S+:\d+) - /, (_, n, at) => `${theme.fg('accent', n)} ${theme.fg('muted', at)} `);
    const found = (d.at && d.at === S.list ? [] : even).flatMap((f) => cut > 8 ? wrapTextWithAnsi(marked(f), Math.min(w, 100) - 6).map((l, i) => i ? ' '.repeat(/^ ?\S* /.exec(f)[0].length) + l : l) : [truncateToWidth(marked(f), w - 2, '…')]), more = found.length - cut;
    const kept = (more > 1 ? [...found.slice(0, cut), theme.fg('muted', `⋯ ${more} more · ctrl+o`)] : found).map((l) => `${theme.fg('borderMuted', TOOL)} ${l}`);
    return ['', `${theme.fg('accent', '┯')} ${d.title}`, ...rows, ...kept, ...(d.end ? [`${theme.fg('accent', '┷')} ${d.end}`] : [])];
  };
  pi.registerEntryRenderer('room', (entry, { expanded }, theme) => lines((w) => roomRows(entry.data, theme, w, false, expanded ? 999 : 8).slice(1)));
  function enter(d) {
    if (S.room || S.running) { note('one thing at a time · esc stops what runs'); return null; }
    const stop = S.room = new AbortController();
    ctx.ui.setWidget('room', (_t, theme) => ({ invalidate() {}, render: (w) => [...roomRows(d, theme, w, true).map((l) => truncateToWidth(l, w)), `${theme.fg('borderMuted', TOOL)} ${theme.fg('muted', 'esc stops')}`] }));
    const clock = setInterval(draw, 250);
    return { stop, close() { clearInterval(clock); S.room = null; ctx.ui.setWidget('room', undefined); } };
  }
  async function room(title, system, text) {
    const d = { title, lanes: models.map((m) => ({ id: m.id, label: m.label, text: '', state: 'next' })) }, shown = enter(d);
    if (!shown) return null;
    const { stop } = shown;
    const ask = async (l) => {
      l.state = 'on'; l.since = Date.now();
      try {
        const stream = ctx.modelRegistry.streamSimple(ctx.modelRegistry.find('llm-key', l.id), { systemPrompt: `${system} ${speak(S.tongue)}`.trim(), messages: [{ role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() }] }, { signal: stop.signal, maxTokens: 4096 });
        for await (const e of stream) if (e.type === 'text_delta') l.text += e.delta;
        const m = await stream.result();
        count(m);
        if (m.stopReason === 'error') l.fail = failure(m.errorMessage)[0]; else if (m.stopReason === 'aborted') l.fail = 'stopped';
      } catch (e) { l.fail = failure(String(e?.message || e))[0]; }
      l.ms = Date.now() - l.since; l.state = 'done';
    };
    if (cfg.single) for (const l of d.lanes) { if (stop.signal.aborted) l.fail = 'stopped'; else await ask(l); } else await Promise.all(d.lanes.map(ask));
    shown.close();
    return d;
  }
  async function swarm(question) {
    question = veil.hide(question);
    if (!question.trim()) return note('ask something · /swarm "client or queue, where should the retry live?"');
    const d = await room(`room · ${models.length} models · ${one(question).slice(0, 80)}`, 'Answer the question directly and shortly, at most 120 words. Plain text.', question);
    if (!d) return;
    const ok = d.lanes.filter((l) => !l.fail);
    const { receipt } = await import(cfg.look), r = receipt(ok.map((l) => ({ name: l.label, answer: l.text, ms: l.ms, usage: {} })), question);
    d.end = ok.length < 2 ? `${ok.length} of ${d.lanes.length} answered` : `${r.dissent ? `${r.dissent.name} says something else` : 'no one says something else'} · ${r.overlap}% of the words are the same`;
    pi.appendEntry('room', d);
    if (!ok.length) return;
    const got = await pick(() => ({ title: 'take an answer into this talk', rows: [...d.lanes.flatMap((l, i) => l.fail ? [] : [[`${i + 1}`, l.label]]), ['a', 'all of them']], hint: 'esc takes none' }));
    if (!got) return;
    const taken = got.key === 'a' ? ok : [d.lanes[got.key - 1]];
    pi.sendMessage({ customType: 'taken', display: false, content: `The person asked several models: ${question}\n\n${taken.map((l) => `${l.label} answered:\n${l.text.trim()}`).join('\n\n')}\n\nThe person took ${taken.length === 1 ? 'this answer' : 'these answers'} into the conversation. Use it from now on.` });
    note(`taken · ${taken.map((l) => l.label).join(' · ')} · say what to do with it`);
  }
  const git = (args) => execFileSync('git', args, { cwd: ctx.cwd, maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  async function review(base) {
    const seen = change(ctx.cwd, base, veil.hide);
    if (seen.bad) return note(seen.bad);
    if (!seen.files.length) return note('nothing to review · no change since the last commit · /review main compares with a branch');
    const by = models.slice(0, 1), d = { title: `review · ${seen.files.length} ${seen.files.length === 1 ? 'file' : 'files'} · +${seen.plus} -${seen.minus}${seen.long ? ' · only the first part, it is long' : ''}${seen.hidden ? ' · a file with keys is left out' : ''}`, lanes: [...by.map((m) => ({ label: m.label, text: '', state: 'next' })), { label: 'check', text: '', state: 'next' }] }, shown = enter(d);
    if (!shown) return;
    const r = await read({ seen, single: cfg.single, models: by.map((m) => ({ id: m.id, name: m.label })), ask: asker({ base: cfg.base, key: cfg.key, agent: `llm-key/${cfg.version} code`, signal: shown.stop.signal, used: (model, u) => { const cached = u.prompt_tokens_details?.cached_tokens || 0; count({ model, usage: { input: (u.prompt_tokens || 0) - cached, cacheRead: cached, output: u.completion_tokens } }); } }),
      tell: (n, state, text, ms) => { const l = d.lanes[n]; l.since ||= Date.now(); l.state = state === 'on' ? 'on' : 'done'; l.say = text; if (ms) l.ms = ms; if (state === 'fail') l.fail = text; } });
    shown.close();
    const all = r.held, say = (f) => `${f.file}:${f.line} - ${told(f)}`, pages = Math.ceil(all.length / 9);
    d.end = r.none ? 'no answer' : `${all.length ? `${all.length} ${all.length === 1 ? 'finding' : 'findings'}` : 'no findings'}${r.dropped ? ` · ${r.dropped} more did not hold against the code` : ''}${r.open ? ` · ${r.open} not checked` : ''}`;
    d.found = all.map((f, i) => `${i + 1}. ${say(f)}`);
    d.at = S.list = all.length ? Date.now() : 0; // while the list is open, the talk above does not show it a second time
    pi.appendEntry('room', d);
    if (!all.length) return;
    const got = await pick((at, t) => ({ pages, title: `findings · each one was checked against the code${pages > 1 ? ` · ${at.page + 1} of ${pages}` : ''}`, rows: [...all.slice(at.page * 9, at.page * 9 + 9).map((f, i) => [`${i + 1}`, `${t.fg('muted', `${at.page ? `${at.page * 9 + i + 1}. ` : ''}${f.file}:${f.line}`)} ${told(f)}`]), ['a', all.length === 1 ? 'fix it' : `fix all ${all.length}`], ['c', 'copy the list']], hint: `a number fixes that one${pages > 1 ? ' · tab shows the rest' : ''} · esc leaves them` }));
    S.list = 0;
    // the agent knows the list as well, so «fix 3» works later
    if (got?.key !== 'a') pi.sendMessage({ customType: 'taken', display: false, content: `A review of the change that is not committed yet found this. The person sees the same list with the same numbers. Do nothing about it before the person asks for it.\n\n${d.found.join('\n')}` });
    if (!got) return;
    if (got.key === 'c') return put(`${all.map(say).join('\n')}\n`, `${all.length} findings`);
    const chosen = got.key === 'a' ? all : [all[got.page * 9 + +got.key - 1]];
    pi.sendUserMessage(`Check and fix ${chosen.length === 1 ? 'this finding' : 'these findings'} of a review. First show that it is real, with a test that fails or the exact input. If it is not real, say so and change nothing.\n\n${chosen.map(say).join('\n')}`);
  }
  // a new talk that starts with what matters of this one. the agent writes the handoff, the last requests and the files come from here, word for word
  async function fresh(next, c) {
    next = veil.hide(next);
    if (S.running || S.room) return note('one thing at a time · esc stops what runs');
    const mine = branch().filter((e) => e.type === 'message' && e.message.role === 'user').map((e) => typeof e.message.content === 'string' ? e.message.content : words(e.message)).filter((t) => t.trim());
    if (!mine.length) return note('this talk is empty, there is nothing to take along');
    note('writes down what matters · esc keeps this talk');
    const told = new Promise((done) => { S.told = done; });
    pi.sendMessage({ customType: 'carry', display: false, content: CARRY }, { triggerTurn: true });
    const m = await told;
    if (!m) return note('no handoff came · this talk stays as it is');
    await c.waitForIdle();
    let status = ''; try { status = git(['status', '--short']).trimEnd(); } catch {}
    const text = carry({ handoff: words(m), asked: mine.slice(-4), files: [...sum.files], status }), parentSession = c.sessionManager.getSessionFile();
    await c.newSession({ parentSession, setup: async (talk) => { talk.appendCustomMessageEntry('fresh', text, true); talk.appendSessionInfo(`goes on: ${one(next || mine.at(-1)).slice(0, 60)}`); }, withSession: async (n) => { if (next) await n.sendUserMessage(next); else await n.sendMessage({ customType: 'go-on', content: NEXT, display: false }, { triggerTurn: true }); } });
  }
  pi.registerMessageRenderer('fresh', (m, { expanded }, theme) => lines((w) => {
    const rail = theme.fg('borderMuted', TOOL), rows = m.content.split('\n').slice(2).flatMap((l) => wrapTextWithAnsi(l.replace(/\*\*|^#+ /g, ''), Math.max(20, Math.min(w, 100) - 4))), cut = expanded ? rows.length : 10;
    return ['', `${theme.fg('accent', '┿')} a fresh talk ${theme.fg('muted', '· the one before is kept · /resume')}`, ...rows.slice(0, cut).map((l) => `${rail}   ${theme.fg('muted', l)}`), ...(rows.length > cut ? [`${rail}   ${theme.fg('muted', `⋯ ${rows.length - cut} more lines · ctrl+o for all of it`)}`] : []), ''];
  }));
  // ---- a picture of the last answer or review, to post: what /private covers is covered in it, also when that is off
  async function photo() {
    if (S.running || S.room) return note('one thing at a time · esc stops what runs');
    const width = 60, theme = T(), last = branch().filter((e) => e.type === 'custom' && e.customType === 'room' || e.type === 'message' && e.message.role === 'assistant' && words(e.message).trim()).at(-1);
    if (!last) return note('no answer to draw yet');
    let rows;
    if (last.type === 'custom') rows = roomRows(last.data, theme, width, false, 999);
    else {
      const talk = [], walk = (c) => { if (/^(User|Assistant)MessageComponent$/.test(c.constructor?.name)) talk.push(c); for (const k of c.children || []) walk(k); }, mine = (c) => c.constructor.name[0] === 'U';
      walk(tui);
      const at = talk.findLastIndex((c) => !mine(c) && c.lastMessage && words(c.lastMessage).trim());
      if (at < 0) return note('no answer to draw yet');
      S.posing = true;
      const drawn = (c) => c.render(width).filter((l) => !isImageLine(l)), question = talk.slice(0, at).filter(mine).at(-1), above = question ? drawn(question).slice(0, -1) : [], answer = drawn(talk[at]);
      S.posing = false;
      if ([...bare(answer[0])].length === 1) answer[0] = `${theme.fg('borderMuted', '●')} ${theme.fg('muted', label(talk[at].lastMessage.model))}`;
      rows = [...above.slice(0, 8), ...(above.length > 8 ? [theme.fg('muted', `  ⋯ ${above.length - 8} more lines`)] : []), '', ...answer];
    }
    rows = rows.filter((l, i) => bare(l) || i && bare(rows[i - 1])); // never two empty lines, never one at the top
    while (!bare(rows.at(-1))) rows.pop();
    const light = cells(theme.fg('accent', 'x'))[0].fg?.reduce((a, b) => a + b) < 480, { png, odd } = snap(hidden.all(rows.map(keyed)), { look: light ? 'day' : 'night', loose: !!last.data?.found });
    if (odd > 0.05) return note('no picture · only latin, greek and cyrillic letters so far · /private on covers a screenshot');
    const dir = path.join(os.homedir(), 'Pictures'), file = path.join(fs.existsSync(dir) ? dir : os.homedir(), `llm-key-${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', '-').replace(/:/g, '')}.png`);
    fs.writeFileSync(file, png);
    offer(`${await clip(file) ? 'picture copied' : 'picture saved'} · ${home(file)} · open it`, () => open(file));
  }
  // ---- how long the model thinks. pi goes back to its default with every new talk and model, the pick of the person stays
  const levels = () => models.find((m) => m.id === ctx.model?.id)?.efforts;
  const think = (level) => { G.effort = level; pi.setThinkingLevel(level); note(`effort ${level} · ${cfg.single && ['high', 'max'].includes(level) ? 'free tokens go up to medium, credit or a plan opens it' : LEVELS[level]}`); draw(); };
  async function effort(arg) {
    const list = levels(), now = pi.getThinkingLevel();
    if (!list) return note(`${label(ctx.model?.id)} has one level · /model picks one that has more`);
    if (arg && !list.includes(arg)) return note(`effort takes one of: ${list.join(', ')}`);
    const hit = arg || list[(await pick(() => ({ title: `how long ${label(ctx.model?.id)} thinks before it answers`, rows: list.map((level, i) => [`${i + 1}`, `${level}${level === now ? ' · now' : ''}`, LEVELS[level]]), hint: `${cfg.single ? 'free tokens go up to medium, credit or a plan opens high and max' : 'shift+tab steps through them'} · esc closes` })))?.key - 1];
    if (hit) think(hit);
  }

  // a word that is typed out is no offer any more: enter sends it
  const COMMANDS = [
    ['effort', 'how long the model thinks · /effort high', effort, (typed) => (levels() || []).filter((level) => level !== typed && level.startsWith(typed)).map((level) => ({ value: level, label: level, description: LEVELS[level] }))],
    ['fresh', 'start a new talk that takes along what matters · /fresh now the tests', fresh],
    ['swarm', 'ask every open model the same question', swarm], ['review', 'looks for bugs in your change, each one is checked against the code', review],
    ['open', 'open a file the agent made · /open 2', (a) => open(a.trim())], ['shot', 'put your last screenshot in · /shot 2 for the last two', (a) => shot(a.trim())],
    ['snap', 'a picture of the last answer or review to post, names and keys covered', photo],
    ['private', 'cover names, mail and addresses on the screen · /private big plan covers these words too', privacy, (typed) => ['on', 'off', ...hidden.words.map((w) => `-${w}`)].filter((w) => w !== typed && w.toLowerCase().startsWith(typed.toLowerCase())).map((w) => ({ value: w, label: w }))],
  ];
  for (const [name, description, run, getArgumentCompletions] of COMMANDS) pi.registerCommand(name, { description, getArgumentCompletions, handler: async (args, c) => { await run(args.trim().replace(/^"(.*)"$/, '$1'), c); } });

  // ---- one model runs out, the next goes on
  pi.registerEntryRenderer('hand', (entry, _o, theme) => lines(() => { const d = entry.data; return ['', `${theme.fg('accent', '┿')} ${d.why}`, `${theme.fg('accent', stroke(d.to))} ${theme.fg('accent', '●')} ${label(d.to)} goes on ${theme.fg('muted', '· same session, nothing lost')}`]; }));
  pi.registerEntryRenderer('facts', (entry, _o, theme) => lines((w) => {
    const d = entry.data, rail = theme.fg('borderMuted', TOOL), dot = theme.fg('borderMuted', ' · '), part = (s) => theme.fg('muted', s);
    const row = [part(span(d.took)), ...(d.files.length ? [`${part(`${d.files.length} ${d.files.length === 1 ? 'file' : 'files'}`)}${d.plus ? ` ${theme.fg('success', `+${d.plus}`)}` : ''}${d.minus ? ` ${theme.fg('error', `-${d.minus}`)}` : ''}`] : []), ...(d.runs ? [part(`${d.runs} ${d.runs === 1 ? 'command' : 'commands'}`) + (d.bad ? part(', ') + theme.fg('error', `${d.bad} failed`) : '')] : []), part(`${kilo(d.out)} tokens out`)].join(dot);
    return [`${rail} ${row}`, ...(d.files.length ? [truncateToWidth(`${rail} ${d.files.slice(0, 9).map((f, i) => `${theme.fg('accent', `${i + 1}`)} ${part(f)}`).join(dot)}${dot}${part('/open 1')}`, w)] : [])];
  }));
  pi.on('after_provider_response', (e) => { const left = /(?:^|;)\s*left=(\d+)/.exec(e.headers?.['x-quotum-quota'] || '')?.[1] ?? e.headers?.['x-ratelimit-remaining-tokens']; if (/^\d+$/.test(left || '')) sum.left = +left; });
  const count = (m) => {
    const u = m.usage || {}, mine = sum.use[m.model] ||= { calls: 0, input: 0, cached: 0, output: 0 };
    mine.calls++; mine.input += (u.input || 0) + (u.cacheRead || 0); mine.cached += u.cacheRead || 0; mine.output += u.output || 0;
    if (S.run) S.run.out += u.output || 0;
  };
  pi.on('message_end', (e) => {
    const m = e.message;
    if (m.role !== 'assistant') return;
    count(m); S.last = m;
    if (m.stopReason !== 'error' || !/free-daily-cap|daily-cap|insufficient|no-credit/.test(m.errorMessage || '')) return;
    S.spent.add(m.model);
    if (models.some((x) => !S.spent.has(x.id))) return { message: { ...m, errorMessage: `free tokens of ${label(m.model)} are used up for today` } };
  });
  async function hand(to, why) {
    pi.appendEntry('hand', { why, from: S.model, to });
    await pi.setModel(ctx.modelRegistry.find('llm-key', to));
    pi.sendMessage({ customType: 'go-on', content: GO_ON, display: false }, { triggerTurn: true });
  }
  const VERBS = { bash: 'runs', read: 'reads', edit: 'edits', write: 'writes', grep: 'searches', find: 'searches', ls: 'lists' };
  const pulse = () => {
    if (!S.running || over) return;
    const s = Math.round((Date.now() - S.since) / 1000), quiet = Date.now() - S.heard;
    ctx.ui.setWorkingMessage(ctx.ui.theme.fg('muted', `${S.doing || (quiet > 8000 ? `no word yet for ${Math.round(quiet / 1000)}s` : S.thinks ? 'thinks' : 'works')} · ${s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`} · esc stops`));
  };
  pi.on('agent_start', () => {
    if (S.running) return;
    S.running = true; S.since = S.heard = Date.now(); S.doing = ''; S.run = { files: new Set(), plus: 0, minus: 0, runs: 0, bad: 0, out: 0 };
    if (ctx?.mode !== 'tui') return;
    offer(); S.choices = null; ctx.ui.setWidget('choices', undefined); title(`… ${path.basename(ctx.cwd)}`); clearInterval(S.clock); S.clock = setInterval(pulse, 1000); pulse();
  });
  pi.on('message_update', (e) => { S.heard = Date.now(); S.thinks = /^thinking/.test(e.assistantMessageEvent?.type); });
  const short = (file) => { const rel = path.relative(ctx.cwd, path.resolve(ctx.cwd, file)); return rel.startsWith('..') ? home(path.resolve(ctx.cwd, file)) : rel; };
  pi.on('tool_execution_start', (e) => { S.calls.set(e.toolCallId, e.args || {}); S.doing = `${VERBS[e.toolName] || e.toolName} ${truncateToWidth(keyed(bare(target(e.toolName, e.args))), 48)}`; });
  pi.on('tool_execution_end', (e) => {
    const args = S.calls.get(e.toolCallId) || {}, r = S.run;
    S.calls.delete(e.toolCallId); S.doing = ''; S.heard = Date.now();
    if (!r) return;
    if (e.toolName === 'bash') { r.runs++; if (e.isError) r.bad++; }
    if (e.isError || !['edit', 'write'].includes(e.toolName) || !args.path) return;
    r.files.add(short(args.path));
    const diff = e.result?.details?.diff?.split('\n') || [];
    r.plus += e.toolName === 'write' ? String(args.content || '').split('\n').length : diff.filter((l) => /^\+/.test(l)).length; r.minus += diff.filter((l) => /^-/.test(l)).length;
  });
  pi.on('agent_settled', async (e) => {
    if (!S.running) return;
    const took = Date.now() - S.since, r = S.run, m = S.last;
    S.running = false; S.run = null; clearInterval(S.clock); sum.worked += took;
    for (const f of r.files) sum.files.add(f);
    sum.plus += r.plus; sum.minus += r.minus;
    if (ctx?.mode !== 'tui') return;
    title(`● ${path.basename(ctx.cwd)}`);
    if (S.told) { const { told } = S; S.told = null; told(e.aborted || m?.stopReason !== 'stop' || !words(m).trim() ? null : m); return; }
    const next = models.find((x) => !S.spent.has(x.id) && x.id !== S.model);
    if (!e.aborted && m?.stopReason === 'error' && USED_UP.test(m.errorMessage || '') && next) return hand(next.id, m.errorMessage);
    if (m?.stopReason === 'error' && next) offer(`${next.label} goes on instead`, () => hand(next.id, `${label(S.model)} did not answer`));
    const extra = m && !r.files.size ? named(words(m)).filter((f) => { try { return fs.statSync(path.resolve(ctx.cwd, f.replace(/^~(?=\/)/, os.homedir()))).mtimeMs >= S.since; } catch { return false; } }) : [];
    if (r.runs || r.files.size || took > 20000) pi.appendEntry('facts', { took, files: [...r.files, ...extra].slice(0, 20), plus: r.plus, minus: r.minus, runs: r.runs, bad: r.bad, out: r.out });
    if (took > 20000) process.stdout.write('\x07');
    const q = m?.stopReason === 'stop' && !e.aborted ? asked(words(m)) : null;
    if (q?.yes) offer(q.yes, () => pi.sendUserMessage(q.yes));
    else if (!S.offer && m?.stopReason === 'stop' && ctx.getContextUsage()?.percent >= 70) offer(`memory ${Math.round(ctx.getContextUsage().percent)}% full · a fresh talk takes along what matters`, () => pi.sendUserMessage('/fresh', { expandPromptTemplates: true }));
    S.choices = q?.list; ctx.ui.setWidget('choices', q?.list ? (_t, theme) => lines((w) => ['', ...q.list.map((what, i) => truncateToWidth(`${theme.fg('borderMuted', TOOL)} ${theme.fg('accent', `${i + 1}`)}  ${what}`, w)), `${theme.fg('borderMuted', TOOL)} ${theme.fg('muted', 'a number answers · or write your own')}`]) : undefined);
    draw();
  });
  pi.on('model_select', (e) => { S.model = e.model.id; if (G.effort) pi.setThinkingLevel(G.effort); draw(); });
  pi.on('input', (e) => { if (e.source === 'interactive') { sum.turns++; S.spent.clear(); } });
  // one line about the language, the same all session, so the start of the prompt stays cached
  pi.on('before_agent_start', (e) => { if (e.messageType === 'user') S.tongue = script(e.prompt, S.tongue); const line = speak(S.tongue); return line ? { systemPrompt: `${e.systemPrompt}\n\n${line}` } : undefined; });

  const KEYS = [['enter', 'send · while it works: goes in after this step'], ['ctrl+j', 'a new line'], ['esc', 'stop'], ['ctrl+c twice', 'leave, the session is kept'], ['ctrl+y', 'copy a code block, an answer or the last command'], ['ctrl+v', 'put the picture from the clipboard in, or drop a file'], ['ctrl+o', 'unfold long output'], ['ctrl+t', 'show or hide what the model thinks'], ['ctrl+p', 'the next model'], ['shift+tab', 'how long it thinks · low, medium, high, max'], ['tab', 'take what the line above the prompt offers'], ['@ ! /', 'a file · a shell command · all commands']];
  pi.on('session_start', (_e, c) => {
    ctx = c;
    if (G.effort ??= cfg.effort) pi.setThinkingLevel(G.effort);
    if (ctx.mode !== 'tui') return;
    S.model = ctx.model?.id || S.model;
    hidden.load(); G.look = hidden;
    ctx.ui.setHeader((t, theme) => { tui = t; covered(t); setTimeout(() => hold(t), 0); hold(t); return lines(() => [`${theme.fg('accent', KEY)} ${theme.bold(cfg.name || 'llm-key code')} ${theme.fg('muted', cfg.version)}`, `       ${theme.fg('muted', `${models.map((m) => m.label).join(' · ')} · ${cfg.own || 'on gpus we host'}`)}`, '', `${theme.fg('borderMuted', TOOL)} ${cfg.last ? `${theme.fg('muted', 'last session here ·')} ${cfg.last} ago ${theme.fg('muted', '· /resume goes on with it')}` : `${theme.fg('muted', 'try')} explain this repo ${theme.fg('muted', '·')} /review ${theme.fg('muted', '·')} drop a photo in ${theme.fg('muted', '· ? for the keys')}`}`]); });
    ctx.ui.setFooter((t, theme, data) => ({ ...lines((w) => {
      const pct = ctx.getContextUsage()?.percent, branch = data.getGitBranch(), dot = theme.fg('borderMuted', ' · ');
      const left = [theme.fg('accent', label(ctx.model?.id)), ...(hidden.on ? [theme.fg('accent', '░ private')] : []), ...(/medium|high|max/.test(pi.getThinkingLevel()) ? [theme.fg('muted', `effort ${pi.getThinkingLevel()}`)] : []), ...(sum.left !== undefined ? [theme.fg('muted', `${kilo(sum.left)} left today`)] : []), ...(pct ? [theme.fg('muted', `memory ${Math.round(pct)}%`)] : []), theme.fg('muted', home(ctx.cwd)), ...(branch ? [theme.fg('muted', branch)] : [])];
      const right = theme.fg('muted', S.running ? 'esc stops' : 'ctrl+y copy · ? keys');
      while (left.length > 1 && visibleWidth(left.join(dot)) > w) left.pop();
      const row = left.join(dot), gap = w - visibleWidth(row) - visibleWidth(right);
      return [gap > 1 ? row + ' '.repeat(gap) + right : row];
    }), dispose: data.onBranchChange(() => t.requestRender()) }));
    ctx.ui.setHiddenThinkingLabel('');
    const mark = (n) => ctx.ui.theme.fg('accent', KEY.slice(0, n)) + ' '.repeat(KEY.length - n);
    ctx.ui.setWorkingIndicator({ frames: process.env.LLM_KEY_MOTION === '0' ? [mark(6)] : [1, 2, 3, 4, 5, 6, 6, 6, 6].map(mark), intervalMs: 110 });
    title(`${cfg.name || 'llm-key'} · ${path.basename(ctx.cwd)}`);
    const images = (raw) => droppedPaths(raw, process.platform === 'win32').find((list) => list.every((f) => /\.(png|jpe?g|gif|webp|bmp|hei[cf])$/i.test(f)));
    const look = () => {
      if (over) return;
      const text = ctx.ui.getEditorText(), clip = /\S*pi-clipboard-[0-9a-f-]+\.\w+/.exec(text)?.[0];
      if (text === '?') { ctx.ui.setEditorText(''); table(true); return; }
      if (clip) { ctx.ui.setEditorText(text.replace(clip, '')); drop([clip]); return; }
      const from = S.before; S.before = undefined;
      if (from !== undefined && text.length > from.length && text.startsWith(from)) { const files = images(text.slice(from.length)); if (files) { ctx.ui.setEditorText(from); drop(files).then((ok) => { if (!ok) ctx.ui.setEditorText(text); }); return; } }
      const kept = S.pics.filter((p) => text.includes(p.tag));
      if (kept.length !== S.pics.length && S.pics.length) { S.pics = kept; shelf(); }
      const last = /(last|latest|newest) screen ?shot|последн\S+ (скрин|снимок)/i.test(text) && !S.pics.length, hint = last ? 'shot' : otherLayout(text);
      if (hint !== S.hint) { S.hint = hint; ctx.ui.setWidget('hint', hint ? [`${ctx.ui.theme.fg('borderMuted', TOOL)} ${last ? 'your last screenshot' : hint} ${ctx.ui.theme.fg('muted', last ? '· tab puts it in' : '· tab takes it, another keyboard layout')}`] : undefined); }
    };
    let keys = false, known = { at: 0, list: [] };
    const files = () => {
      if (Date.now() - known.at < 5000) return known.list;
      let list = [];
      try { list = git(['ls-files', '-co', '--exclude-standard']).split('\n').filter(Boolean); } catch { const walk = (dir, deep) => { for (const f of fs.readdirSync(path.join(ctx.cwd, dir), { withFileTypes: true })) { if (list.length > 4000 || /^(\.git|node_modules)$/.test(f.name)) continue; if (f.isDirectory()) { if (deep) try { walk(path.join(dir, f.name), deep - 1); } catch {} } else list.push(path.join(dir, f.name)); } }; try { walk('', 5); } catch {} }
      known = { at: Date.now(), list };
      return list;
    };
    ctx.ui.addAutocompleteProvider((next) => ({
      triggerCharacters: ['@'],
      async getSuggestions(rows, line, col, options) {
        const at = /(?:^|\s)(@([^\s@]*))$/.exec((rows[line] || '').slice(0, col));
        if (!at) {
          const got = await next.getSuggestions(rows, line, col, options), typed = (rows[line] || '').slice(0, col), rank = (item) => Object.keys(MENU).indexOf(item.value) + 1 || 99;
          if (!got || !/^\/\S*$/.test(typed)) return got;
          const items = got.items.filter((item) => !['thinking', 'share', 'bug'].includes(item.value)).map((item) => ({ ...item, description: MENU[item.value] || item.description?.replace(/^\[\w+\] /, '') })); // /effort is our /thinking, the other two send the talk away
          return items.length ? { ...got, items: typed === '/' ? items.sort((a, b) => rank(a) - rank(b)) : items } : null;
        }
        const items = closest(files(), at[2]).map((f) => ({ value: f, label: path.basename(f), description: path.dirname(f) === '.' ? '' : path.dirname(f) }));
        return items.length ? { items, prefix: at[1] } : null;
      },
      applyCompletion: (...a) => next.applyCompletion(...a), shouldTriggerFileCompletion: (...a) => next.shouldTriggerFileCompletion?.(...a) ?? true,
    }));
    const table = (on) => { keys = on; ctx.ui.setWidget('keys', on ? (_t, theme) => lines(() => ['', `${theme.fg('borderMuted', TOOL)} keys`, ...KEYS.map(([k, what]) => `${theme.fg('borderMuted', TOOL)} ${theme.fg('accent', k.padEnd(13))} ${theme.fg('muted', what)}`)]) : undefined); };
    ctx.ui.onTerminalInput((data) => {
      if (isKeyRelease(data)) return;
      const typed = ctx.ui.getEditorText().trim();
      if (keys) { table(false); if (matchesKey(data, 'escape')) return { consume: true }; }
      if (S.room && matchesKey(data, 'escape')) { S.room.abort(); return { consume: true }; }
      if (matchesKey(data, 'enter') && /^\/copy(\s+(\d|all))?$/.test(typed)) { ctx.ui.setEditorText(''); copy(typed.split(/\s+/)[1]); return { consume: true }; }
      const choice = !typed && !S.running && !S.room && S.choices?.[data - 1];
      if (choice) { pi.sendUserMessage(`${data}. ${choice}`); return { consume: true }; }
      if (matchesKey(data, 'shift+tab') && levels()) { const list = levels(); think(list[(list.indexOf(pi.getThinkingLevel()) + 1) % list.length]); return { consume: true }; }
      if (matchesKey(data, 'tab')) {
        if (S.hint) { const hint = S.hint; S.hint = null; ctx.ui.setWidget('hint', undefined); if (hint === 'shot') shot(); else ctx.ui.setEditorText(hint); return { consume: true }; }
        if (S.offer && !typed) { const { take } = S.offer; offer(); take(); return { consume: true }; }
      }
      const paste = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data)?.[1], files = paste && images(paste);
      if (files) { drop(files).then((ok) => { if (!ok) ctx.ui.pasteToEditor(paste); }); return { consume: true }; }
      if (matchesKey(data, 'ctrl+v')) { S.before = ctx.ui.getEditorText(); setTimeout(look, 350); } else setTimeout(look, 0);
    });
  });
  pi.on('session_shutdown', (e) => {
    // pi names its own command to come back, ours is under the receipt
    if (e.reason === 'quit') { const write = process.stdout.write; process.stdout.write = function (text, ...rest) { return /To resume this session/.test(String(text)) ? true : write.call(this, text, ...rest); }; }
    over = true; clearInterval(S.clock); clearTimeout(S.noteTimer);
    if (!cfg.receipt || !sum.turns) return;
    fs.writeFileSync(cfg.receipt, JSON.stringify({ worked: sum.worked, turns: sum.turns, files: sum.files.size, plus: sum.plus, minus: sum.minus, left: sum.left, models: sum.order.filter((id) => sum.use[id]).map((id) => ({ label: label(id), ...sum.use[id] })) }), { mode: 0o600 });
  });
}
