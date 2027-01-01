import { spawn } from 'node:child_process';
import { ERRORS, HERMES_MISSING } from './errors.mjs';

export async function preflight({ env, dry, out, err }) {
  const commands = [
    ['plugins', 'install', 'quotumorg/rh-preflight', '--no-enable'],
    ['plugins', 'enable', 'rh-preflight'],
    ['plugins', 'list'],
  ];
  const print = () => commands.forEach((args) => out(`hermes ${args.join(' ')}`));
  if (dry) { print(); return 0; }
  for (const args of commands) {
    const result = await new Promise((resolve) => {
      const child = spawn('hermes', args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (chunk) => out(chunk.toString().trimEnd()));
      child.stderr.on('data', (chunk) => err(chunk.toString().trimEnd()));
      child.on('error', (error) => resolve({ error }));
      child.on('close', (code) => resolve({ code }));
    });
    if (result.error?.code === 'ENOENT') { err(HERMES_MISSING); print(); return 2; }
    if (result.error || result.code !== 0) { err(`preflight · ${ERRORS.hermesFailed}`); return 1; }
  }
  return 0;
}
