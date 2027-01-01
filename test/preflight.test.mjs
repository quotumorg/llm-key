import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli, tmpHome, WINDOWS } from './helpers.mjs';

const commands = 'hermes plugins install quotumorg/rh-preflight --no-enable\nhermes plugins enable rh-preflight\nhermes plugins list\n';

for (const mode of ['dry', 'missing', 'run', 'failure']) test(`preflight ${mode} uses only the specified commands`, { skip: WINDOWS && /run|failure/.test(mode) && 'the stand-in is a shell script' }, async () => {
  const home = tmpHome();
  const binary = path.join(home, 'hermes');
  const log = path.join(home, 'calls');
  if (mode !== 'missing') fs.writeFileSync(binary, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALL_LOG"\n' + (mode === 'failure' ? 'exit 7\n' : ''), { mode: 0o755 });
  const r = await cli(['preflight', ...(mode === 'dry' ? ['--dry-run'] : [])], { home, env: { PATH: home, CALL_LOG: log, QUOTUM_API_KEY: undefined } });
  assert.equal(r.code, mode === 'missing' ? 2 : mode === 'failure' ? 1 : 0, r.stderr);
  if (mode === 'dry' || mode === 'missing') {
    assert.equal(r.stdout, commands);
    assert.ok(!fs.existsSync(log));
  } else assert.equal(fs.readFileSync(log, 'utf8'), mode === 'failure' ? 'plugins install quotumorg/rh-preflight --no-enable\n' : commands.replaceAll('hermes ', ''));
});
