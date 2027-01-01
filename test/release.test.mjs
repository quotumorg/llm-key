import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { notes } from '../scripts/release.mjs';
import { VERSION } from '../lib/main.mjs';

const root = new URL('../', import.meta.url), read = (f) => fs.readFileSync(new URL(f, root), 'utf8');

test('this version can be released: one number everywhere, notes with links that work outside the repo', () => {
  const text = notes(`v${VERSION}`, read);
  assert.match(text, new RegExp(`npx llm-key@${VERSION.replaceAll('.', '\\.')}\\n`));
  assert.doesNotMatch(text, /\]\((?!https:|#)/);
  assert.match(text, /^- /m);
});

test('a tag that differs from the code stops the release and says where', () => {
  assert.throws(() => notes('v99.0.0', read), /package\.json says .*server\.json says .*lib\/main\.mjs says .*CHANGELOG\.md says/);
  assert.throws(() => notes('1.0', read), /looks like v1\.0\.0/);
  assert.throws(() => notes(`v${VERSION}`, (f) => (f === 'CHANGELOG.md' ? `# changelog\n\n## ${VERSION}\n\n## 0.1.0\n\n- first` : read(f))), /has no lines/);
});

test('every action in the workflows is pinned to a commit', () => {
  for (const f of fs.readdirSync(new URL('.github/workflows/', root))) for (const [, what] of read(`.github/workflows/${f}`).matchAll(/uses: (\S+)/g)) assert.match(what, /^\.\/|@[0-9a-f]{40}$/, `${f}: ${what}`);
});
