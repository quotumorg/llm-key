// node scripts/release.mjs v1.0.0: checks that the tag, the code and the changelog name one version, prints the notes of the release
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function notes(tag, read) {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag || '')?.[1];
  if (!version) throw new Error(`a release tag looks like v1.0.0, this is ${tag || 'empty'}`);
  const server = JSON.parse(read('server.json')), parts = read('CHANGELOG.md').split(/^## /m).slice(1), last = parts[0]?.split('\n')[0].trim();
  const found = { 'package.json': JSON.parse(read('package.json')).version, 'server.json': server.version, 'server.json, the package': server.packages[0].version, 'lib/main.mjs': /VERSION = '([^']+)'/.exec(read('lib/main.mjs'))?.[1], 'the top of CHANGELOG.md': last };
  const off = Object.entries(found).filter(([, v]) => v !== version).map(([where, v]) => `${where} says ${v || 'nothing'}`);
  if (off.length) throw new Error(`the tag says ${version} · ${off.join(' · ')}`);
  const text = parts[0].split('\n').slice(1).join('\n').trim();
  if (!text) throw new Error(`CHANGELOG.md has no lines for ${version}`);
  const before = parts[1]?.split('\n')[0].trim();
  // links of the changelog are relative to the repo, on a release page they would lead nowhere
  const linked = text.replace(/\]\((?!https?:|#)([^)]+)\)/g, `](https://github.com/quotumorg/llm-key/blob/${tag}/$1)`);
  return `\`\`\`sh\nnpx llm-key@${version}\n\`\`\`\n\n${linked}\n${before ? `\nbefore this: ${before}, see the [changelog](https://github.com/quotumorg/llm-key/blob/${tag}/CHANGELOG.md)\n` : ''}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.stdout.write(notes(process.argv[2], (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'))); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
