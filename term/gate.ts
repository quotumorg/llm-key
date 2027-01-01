// which calls of the agent a person wants to hear about first. a question, not a sandbox: it reads the command, it does not hold it
import os from 'node:os';
import path from 'node:path';
import { SECRET } from '../lib/review.mjs';

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const FREE_WORDS = /^(-|\+|[A-Za-z_]\w*=)/;
const LOCAL = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[?::1\]?|.*\.localhost)$/i;

// one shell line as simple commands. every command: { words, writes, from, body }, from = the command it reads from through a pipe
export function commands(line, depth = 0) {
  const out = [], inner = [];
  let words = [], writes = [], word = '', has = false, quote = '', target = false, piped = null, here = [];
  const endWord = () => {
    if (!has && !word) return;
    if (target) writes.push(word); else words.push(word);
    word = ''; has = false; target = false;
  };
  const end = (pipe) => {
    endWord();
    const own = words.length || writes.length ? { words, writes, from: piped, body: '' } : null;
    if (own) out.push(own);
    piped = pipe ? own : null; words = []; writes = [];
    return own;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === "'") { if (c === "'") quote = ''; else word += c; continue; }
    if (c === '\\') { i++; if (line[i] !== '\n') { word += line[i] ?? ''; has = true; } continue; }
    if (c === '$' && line[i + 1] === '(' || c === '`' || (c === '<' || c === '>') && line[i + 1] === '(' && !quote) {
      let j = c === '`' ? i + 1 : i + 2, level = 1;
      for (; j < line.length; j++) {
        if (c === '`') { if (line[j] === '`') break; continue; }
        if (line[j] === '(') level++; else if (line[j] === ')' && !--level) break;
      }
      inner.push([line.slice(c === '`' ? i + 1 : i + 2, j), c === '<']);
      word += c === '<' ? '<()' : '$()'; has = true; i = j;
      continue;
    }
    if (quote) { if (c === quote) quote = ''; else word += c; continue; }
    if (c === "'" || c === '"') { quote = c; has = true; continue; }
    if (c === '#' && !word && !has) { while (i < line.length && line[i] !== '\n') i++; i--; continue; }
    if (c === '<' && line[i + 1] === '<' && line[i + 2] !== '<') {
      const mark = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(line.slice(i));
      if (mark) { endWord(); here.push(mark[2]); i += mark[0].length - 1; continue; }
    }
    if (c === '>') { if (/^\d$|^&$/.test(word)) { word = ''; has = false; } endWord(); if (line[i + 1] === '>') i++; if (line[i + 1] === '|') i++; if (line[i + 1] === '&') { i++; while (/[\d-]/.test(line[i + 1] || '')) i++; } else target = true; continue; }
    if (c === '<') { endWord(); continue; }
    if (c === '&' && line[i + 1] === '>') { word = '&'; continue; }
    if (/[;&|\n(){}]/.test(c) && !(/[{}]/.test(c) && (word || !/[\s;]/.test(line[i + 1] || ' ')))) {
      const double = (c === '|' || c === '&') && line[i + 1] === c, own = end(c === '|' && !double);
      if (double) i++;
      if (c === '\n' && here.length) {
        for (const mark of here) {
          const rest = line.slice(i + 1), stop = new RegExp(`^\\s*${mark.replace(/[.\-]/g, '\\$&')}\\s*$`, 'm').exec(rest);
          const body = stop ? rest.slice(0, stop.index) : rest;
          if (own) own.body += body;
          i += stop ? stop.index + stop[0].length : rest.length;
        }
        here = [];
      }
      continue;
    }
    if (/\s/.test(c)) { endWord(); continue; }
    word += c;
  }
  end();
  if (depth < 4) for (const [text, fed] of inner) { const own = commands(text, depth + 1); if (fed) for (const cmd of out) if (cmd.words.includes('<()')) cmd.from = own.at(-1); out.push(...own); }
  return out;
}

const bare = (word) => word.split('/').pop();
// powershell: a backslash is a plain path sign there, and its commands go under the names the rules know
const POWER = { 'remove-item': 'rm', ri: 'rm', rd: 'rm', rmdir: 'rm', del: 'rm', erase: 'rm', 'copy-item': 'cp', copy: 'cp', 'move-item': 'mv', move: 'mv', 'set-content': 'tee', 'add-content': 'tee', 'out-file': 'tee' };
const typed = (tool, input) => tool === 'powershell' ? String(input.command || '').replaceAll('\\', '/').replace(/(^|[;|&({]\s*)([\w-]+)/g, (all, before, word) => before + (POWER[word.toLowerCase()] || word)) : String(input.command || '');
// env A=1 timeout 5 nice cmd -> cmd
function unwrap(words) {
  let w = [...words];
  for (;;) {
    while (/^[A-Za-z_]\w*=/.test(w[0] || '')) w.shift();
    const name = bare(w[0] || '');
    if (['env', 'time', 'nohup', 'command', 'builtin', 'exec', 'nice', 'ionice', 'stdbuf', 'caffeinate', 'then', 'do', 'else', 'if', 'while', 'until', '!'].includes(name) && w.length > 1) { w.shift(); while (/^-/.test(w[0] || '')) w.shift(); continue; }
    if (name === 'timeout' && w.length > 2) { w.shift(); while (/^-/.test(w[0] || '')) w.shift(); w.shift(); continue; }
    if (['npx', 'bunx', 'pnpx'].includes(name) && w.length > 1 || ['pnpm', 'yarn', 'npm', 'bun'].includes(name) && ['exec', 'dlx', 'x'].includes(w[1])) { w.splice(0, /x$/.test(name) ? 1 : 2); while (/^-/.test(w[0] || '')) w.shift(); if (w[0]) w[0] = w[0].replace(/(?<=.)@[\w.^~-]+$/, ''); continue; }
    if (name === 'xargs' && w.length > 1) { w.shift(); while (/^-/.test(w[0] || '')) { const flag = w.shift(); if (/^-[nPIL]$/.test(flag)) w.shift(); } return [w, true]; }
    return [w, false];
  }
}

const has = (args, short, ...long) => args.some((a) => long.includes(a.split('=')[0]) || short && /^-[A-Za-z]+$/.test(a) && [...short].some((s) => a.includes(s)));
const PUBLISH = [
  [/^(npm|pnpm|yarn|bun)$/, /^(publish|unpublish|deprecate|dist-tag)$/], [/^cargo$/, /^(publish|yank)$/], [/^gem$/, /^push$/], [/^twine$/, /^upload$/], [/^(poetry|uv|hatch|flit)$/, /^publish$/],
  [/^(docker|podman)$/, /^push$/], [/^(netlify|firebase|wrangler|fly|flyctl|eas|supabase)$/, /^(deploy|publish)$/], [/^railway$/, /^up$/], [/^(terraform|tofu)$/, /^(apply|destroy|import)$/], [/^pulumi$/, /^(up|destroy)$/],
  [/^kubectl$/, /^(apply|delete|scale|replace|patch|rollout|drain|create)$/], [/^helm$/, /^(install|upgrade|uninstall|rollback)$/], [/^(serverless|sls)$/, /^(deploy|remove)$/],
];
const INSTALL = [
  [/^brew$/, /^(install|upgrade|uninstall|remove|tap)$/], [/^(apt|apt-get|dnf|yum|zypper|apk|port|snap|flatpak|choco|winget|scoop)$/, /^(install|remove|purge|upgrade|update|add|del|autoremove|uninstall)$/], [/^pacman$/, /^-[SRU]/], [/^(pipx|cargo|go|gem)$/, /^(install|uninstall)$/],
];
const DATA = /\b(drop\s+(table|database|schema|collection)|truncate\s+(table\s+)?\w|delete\s+from)\b|flushall|flushdb|dropdatabase/i;

// null, or { kind, says, what }: kind groups the calls one yes can cover, what is the part it is about
export function risk(tool, input = {}, { cwd = process.cwd(), home = os.homedir(), tmp = [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'] } = {}) {
  let at = cwd;
  const full = (p) => path.resolve(at || '/', p.replace(/^~(?=\/|$)/, home).replace(/^\$(HOME|\{HOME\})(?=\/|$)/, home).replace(/^\$(PWD|\{PWD\})(?=\/|$)/, at || '/'));
  const under = (p, dir) => { const rel = path.relative(dir, p); return !rel || !rel.startsWith('..') && !path.isAbsolute(rel); };
  const unsure = (p) => /[$`]/.test(p.replace(/^\$(HOME|\{HOME\}|PWD|\{PWD\})(?=\/|$)/, ''));
  const outside = (p) => at === null ? !path.isAbsolute(p) || !tmp.some((dir) => under(full(p), dir)) : !under(full(p), cwd) && !tmp.some((dir) => under(full(p), dir));
  const device = (p) => /^\/dev\/(null|stdout|stderr|stdin|tty|fd\/\d+)$/.test(p);
  const say = (kind, says, what) => ({ kind, says, what });

  if (tool !== 'bash' && tool !== 'powershell') {
    const file = input.path || input.file_path;
    if (!file) return null;
    if (SECRET.test(full(file).replaceAll('\\', '/'))) return say(tool === 'read' ? 'secret' : 'secret-write', tool === 'read' ? 'read a file that holds keys' : 'change a file that holds keys', file);
    return ['write', 'edit'].includes(tool) && outside(file) ? say('outside', 'change a file outside this folder', file) : null;
  }

  const look = (line, depth) => {
    for (const cmd of commands(line)) {
      const found = one(cmd, depth);
      if (found) return found;
    }
    return null;
  };
  const one = ({ words, writes, from, body }, depth) => {
    const [w, fed] = unwrap(words), name = bare(w[0] || ''), args = w.slice(1), plain = args.filter((a) => !FREE_WORDS.test(a)), sub = plain[0] || '', shown = words.join(' ');
    if (/^(sudo|doas|su)$/.test(name)) return say('root', 'run a command as the system administrator', shown);
    if (name === 'cd' || name === 'pushd') { at = !plain.length ? home : unsure(plain[0]) || at === null ? null : full(plain[0]); return null; }
    if (SHELLS.has(name) || name === 'eval' || name === 'source' || name === '.') {
      const source = from && bare(unwrap(from.words)[0][0] || '');
      if (/^(curl|wget)$/.test(source || '') && !plain.length || args.includes('<()') && /^(curl|wget)$/.test(source || '')) return say('internet', 'run a script straight from the internet', from.words.join(' '));
      const text = name === 'eval' ? args.join(' ') : has(args, 'c') ? plain[0] : body;
      if (text && depth < 4) { const found = look(text, depth + 1); if (found) return found; }
    } else if (from && /^(python3?|node|ruby|perl|deno|bun)$/.test(name) && /^(curl|wget)$/.test(bare(unwrap(from.words)[0][0] || '')) && (!plain.length || plain[0] === '-')) return say('internet', 'run a script straight from the internet', from.words.join(' '));

    if (name === 'rm' || name === 'unlink' || name === 'shred' || name === 'trash') {
      const deep = has(args, 'rR', '--recursive');
      for (const p of plain) {
        if (device(p)) continue;
        if (unsure(p) && deep || outside(p.replace(/\*.*$/, ''))) return say('delete', 'delete files outside this folder', p);
        const real = full(p.replace(/\/?\*$/, ''));
        if (deep && (under(cwd, real) || /(^|\/)\.git\/?$/.test(p))) return say('delete-all', real === cwd || under(cwd, real) ? 'delete everything in this folder' : 'delete the history of this project', p);
      }
      if (fed && deep) return say('delete', 'delete a list of files', shown);
    }
    if (name === 'find' && (args.includes('-delete') || /-exec(dir)?\s+(rm|unlink|shred)\b/.test(args.join(' '))) && outside(sub || '.')) return say('delete', 'delete files outside this folder', sub);
    if (/^(mkfs(\.\w+)?|fdisk|parted|wipefs)$/.test(name) || name === 'diskutil' && /^(erase|partition|unmount)/i.test(sub) || name === 'dd' && args.some((a) => /^of=\/dev\//.test(a) && !device(a.slice(3)))) return say('disk', 'write to a disk', shown);

    if (name === 'git') {
      const g = args.slice(args.findIndex((a, i) => !a.startsWith('-') && !['-C', '-c', '--git-dir', '--work-tree'].includes(args[i - 1]))), verb = g[0], rest = g.slice(1), named = rest.filter((a) => !a.startsWith('-'));
      if (verb === 'push') return say('push', `push to ${named[0] || 'the remote'}${has(rest, 'f', '--force', '--force-with-lease') || named.some((a) => a.startsWith('+')) ? ' and overwrite what is there' : ''}`, shown);
      if (verb === 'reset' && rest.includes('--hard') || verb === 'clean' && has(rest, 'f', '--force') || verb === 'checkout' && (rest.includes('--') || rest.includes('.') || has(rest, 'f', '--force')) || verb === 'restore' && !rest.includes('--staged') || verb === 'stash' && /^(drop|clear)$/.test(named[0] || '') || verb === 'branch' && has(rest, 'D') || verb === 'filter-branch' || verb === 'filter-repo' || verb === 'reflog' && named[0] === 'expire') return say('discard', 'throw away changes that git does not keep', shown);
      if (verb === 'config' && has(rest, '', '--global', '--system')) return say('outside', 'change the git settings of this computer', shown);
    }
    if (name === 'gh' && /^(release|repo|pr|issue|gist|secret|workflow|run|api|auth)$/.test(sub)) {
      const verb = plain[1] || '';
      if (sub === 'auth' && verb === 'token') return say('secret', 'read your github token', shown);
      if (/^(create|delete|merge|close|edit|upload|set|run|comment|review|rename|archive|remove)$/.test(verb) || sub === 'api' && (has(args, 'XfF', '--method', '--field', '--raw-field', '--input'))) return say('publish', 'change something on github', shown);
    }
    if (name === 'vercel' && !/^(ls|list|inspect|logs|whoami|env|dev|build|pull|link|help)$/.test(sub) || PUBLISH.some(([n, v]) => n.test(name) && plain.slice(0, 3).some((a) => v.test(a)))) return say('publish', 'publish or deploy something', shown);
    if (/^(aws|gcloud|az|gsutil|s3cmd|doctl|hcloud)$/.test(name) && plain.some((a) => /^(rm|rb|delete[\w-]*|terminate[\w-]*|remove[\w-]*|create[\w-]*|put[\w-]*|update[\w-]*|deploy|sync|cp|mv|mb|run[\w-]*|start[\w-]*|stop[\w-]*)$/.test(a))) return say('publish', 'change something in your cloud account', shown);
    if (/^(npm|pnpm|yarn|bun)$/.test(name) && (has(args, 'g', '--global') && plain.some((a) => /^(i|install|add|remove|rm|uninstall|update|link)$/.test(a)) || name === 'yarn' && sub === 'global') || INSTALL.some(([n, v]) => n.test(name) && (v.test(sub) || v.test(args[0] || '')))) return say('install', 'install or remove programs on this computer', shown);

    if (name === 'curl' || name === 'wget' || /^(http|https|xh)$/.test(name)) {
      const url = args.find((a) => /^https?:\/\//i.test(a)) || plain.at(-1) || '';
      let host = ''; try { host = new URL(/^https?:/i.test(url) ? url : `http://${url}`).hostname; } catch {}
      const sends = name === 'curl' ? args.some((a, i) => /^(-d|-F|-T|--data[\w-]*|--form[\w-]*|--upload-file|--json)(=|$)|^-[dFT]./.test(a) || /^(-X|--request)/.test(a) && /POST|PUT|PATCH|DELETE/i.test(`${a} ${args[i + 1] || ''}`)) : name === 'wget' ? args.some((a) => /^--(post|body|method)/.test(a)) : plain.some((a) => /^(POST|PUT|PATCH|DELETE)$/i.test(a));
      if (sends && !LOCAL.test(host)) return say('send', `send data to ${host || 'another computer'}`, shown);
    }
    if (/^(ssh|scp|sftp|rsync|nc|ncat|netcat|telnet|ftp)$/.test(name)) {
      const host = name === 'ssh' || name === 'sftp' ? sub : plain.find((a) => /^[\w.@-]+:/.test(a) && !/^[a-z]:\\/i.test(a)) || (/^(nc|ncat|netcat|telnet|ftp)$/.test(name) && !has(args, 'l') ? sub : '');
      if (host && !LOCAL.test(host.replace(/^.*@/, '').replace(/:.*$/, ''))) return say('send', `reach another computer, ${host.replace(/^.*@/, '').replace(/:.*$/, '')}`, shown);
    }
    if (/^(killall|pkill|shutdown|reboot|halt|poweroff|crontab|launchctl|osascript)$/.test(name) && !(name === 'crontab' && args.includes('-l')) && !(name === 'launchctl' && /^(list|print)$/.test(sub)) || name === 'systemctl' && !/^(status|is-active|is-enabled|list-|show|cat)/.test(sub) || name === 'defaults' && /^(write|delete)$/.test(sub)) return say('system', 'change what runs on this computer', shown);

    if (/^(dropdb|dropuser)$/.test(name) || /^(psql|mysql|mariadb|sqlite3|mongosh?|redis-cli|clickhouse-client|duckdb)$/.test(name) && DATA.test(`${args.join(' ')} ${body} ${from ? from.words.join(' ') : ''}`) || /^(prisma|npx|bunx|pnpm|yarn|npm|rails|rake|php|python3?|sequelize|knex|drizzle-kit|supabase)$/.test(name) && /(^|\s)(migrate\s+reset|db:(drop|reset|migrate:reset|wipe)|migrate:(fresh|reset|rollback)|--accept-data-loss|--force-reset|db\s+reset|flush\s.*--no-?input)/.test(args.join(' '))) return say('data', 'delete data in a database', shown);

    if (/^(printenv|export|declare|set)$/.test(name) && !args.filter((a) => a !== '-p' && a !== '-x').length || bare(words[0] || '') === 'env' && !words.slice(1).filter((a) => !a.startsWith('-')).length || name === 'security' && /^(find|dump|export)-/.test(sub) || /^(op|pass|bw|vault)$/.test(name) && /^(read|show|get|item|kv)$/.test(sub)) return say('secret', name === 'security' || /^(op|pass|bw|vault)$/.test(name) ? 'read your saved passwords' : 'print every environment variable, keys too', shown);
    if (!/^(ls|stat|test|\[|\[\[|echo|printf|mkdir|touch|git|which|basename|dirname)$/.test(name)) { const file = [...args, ...writes].map((a) => a.replace(/^[\w-]+=|^@/, '')).find((a) => SECRET.test(a.replace(/^~/, home))); if (file) return say('secret', 'read a file that holds keys', file); }
    if (name === 'git' && args.includes('add')) { const file = plain.slice(1).find((a) => SECRET.test(a)); if (file) return say('secret', 'put a file that holds keys into git', file); }

    const into = [...writes, ...(name === 'tee' ? plain : /^(cp|mv|ln|install)$/.test(name) && plain.length > 1 ? [plain.at(-1), ...(name === 'mv' ? plain.slice(0, -1) : [])] : /^(chmod|chown|chgrp)$/.test(name) ? plain.slice(1) : /^(touch|mkdir|truncate)$/.test(name) ? plain : name === 'sed' && args.some((a) => /^-i|^--in-place/.test(a)) ? plain.slice(-1) : [])];
    const far = into.find((p) => p && !device(p) && !unsure(p) && outside(p));
    return far ? say('outside', 'change files outside this folder', far) : null;
  };
  return look(typed(tool, input), 0);
}

const CLIENT = /^(curl|wget|https?|xh|aria2c|ssh|sftp|scp|rsync|mosh|nc|ncat|netcat|telnet|ftp|lftp|dig|host|nslookup|drill|ping6?|websocat|grpcurl)$/;
const SERVICE = /^(gh|glab|hub|aws|gcloud|gsutil|az|doctl|hcloud|vercel|netlify|wrangler|fly|flyctl|heroku|supabase|firebase|railway|twine|op|vault|stripe)$/;
const TAKES = { curl: /^(-[a-zA-Z]*[oHdXuAebcFTmwrEK]|--(output|header|data[\w-]*|form[\w-]*|json|request|user|user-agent|referer|cookie|cookie-jar|upload-file|max-time|connect-timeout|write-out|range|retry[\w-]*|url-query|cacert|cert|key|config))$/, wget: /^(-[a-zA-Z]*[OoUtTP]|--(header|output-document|user|password|post-data|user-agent))$/, ssh: /^-[bcDEeFIiJLlmOopQRSWwP]$/ };
const CODE = /^(python[\d.]*|node|ruby|perl|php|deno|bun|osascript)$/;
const DIALS = /socket|https?\b|fetch|urllib|urlopen|requests|connect|xmlhttp|axios|\bnet\b|dns|tcp|smtp|curl|child_process|subprocess|system|spawn|exec/i;

// does this call leave the computer, and where to. asked when a key is in it. null = it stays here, sure = every place it goes to is in the list
export function reach(tool, input = {}) {
  if (/^(read|write|edit|grep|find|ls)$/.test(tool)) return null;
  if (!/^(bash|powershell)$/.test(tool)) return { to: [tool], sure: true };
  const to = new Set(), line = typed(tool, input);
  let out = false, sure = true;
  const lost = () => { out = true; sure = false; };
  const go = (place) => {
    const name = place.replace(/^.*@/, ''), host = name.startsWith('[') ? name.slice(0, name.indexOf(']') + 1) : name.replace(/:.*$/, '');
    if (/[$`{]/.test(host)) lost(); else if (host && !LOCAL.test(host)) { out = true; to.add(host); }
  };
  for (const [, places] of line.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/([^\s/'"`?#]*)/gi)) places.split(',').forEach(go);
  for (const [, place] of line.matchAll(/\/dev\/(?:tcp|udp)\/([^\s/]+)/g)) go(place);
  if (/\b(iwr|irm|Invoke-(WebRequest|RestMethod)|Net\.WebClient|Start-BitsTransfer)\b/i.test(line)) lost();
  const look = (text, depth) => { for (const cmd of commands(text)) one(cmd, depth); };
  const one = ({ words, from, body }, depth) => {
    const w = unwrap(words)[0], name = bare(w[0] || ''), args = w.slice(1), plain = args.filter((a) => !FREE_WORDS.test(a));
    if (/[$`]/.test(w[0] || '')) lost();
    else if (SHELLS.has(name) || name === 'eval') {
      const text = name === 'eval' ? args.join(' ') : has(args, 'c') ? plain[0] : body;
      if (text && depth < 4) look(text, depth + 1); else if (from && !plain.length || text) lost();
    } else if (CODE.test(name)) { if ((body || has(args, 'cepr', '--eval', '--print') || from && (!plain.length || plain[0] === '-')) && DIALS.test(`${args.join(' ')} ${body} ${from ? from.words.join(' ') : ''}`)) lost(); }
    else if (SERVICE.test(name) || /^(docker|podman)$/.test(name) && /^(login|push)$/.test(plain[0] || '')) { out = true; to.add(name); }
    else if (name === 'git' && plain.some((a) => /^(push|fetch|pull|clone|remote|ls-remote|submodule)$/.test(a)) || name === 'socat' || name === 'openssl' && plain[0] === 's_client') lost();
    else if (CLIENT.test(name)) {
      const skip = TAKES[/^(ssh|sftp|mosh|scp|rsync)$/.test(name) ? 'ssh' : name], rest = args.filter((a, i) => !a.startsWith('-') && !(skip && skip.test(args[i - 1] || '')));
      if (name === 'curl' && has(args, 'K', '--config')) lost();
      const places = /^(scp|rsync)$/.test(name) ? rest.filter((a) => /^[\w.@-]+:/.test(a)) : /^(https?|xh)$/.test(name) ? rest.filter((a) => !/^[A-Z]+$/.test(a)).slice(0, 1) : rest.filter((a) => !/\s/.test(a) && /[.:$`]|^localhost\b/.test(a));
      if (places.length) places.forEach((a) => go(a.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, ''))); else if (!/^(scp|rsync)$/.test(name) && !(name === 'curl' && has(args, 'K', '--config'))) { if (rest[0]) go(rest[0]); else lost(); }
    }
  };
  look(line, 0);
  return out ? { to: [...to], sure } : null;
}
