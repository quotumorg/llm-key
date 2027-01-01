import { spawn } from 'node:child_process';
import { ERRORS, HERMES_MISSING } from './errors.mjs';

const quote = (value) => `'${value.replaceAll("'", "'\"'\"'")}'`;

export async function routine({ when, prompt, telegram, dry, env, out, err }) {
  const args = ['cron', 'create', when, prompt, ...(telegram ? ['--deliver', 'telegram'] : [])];
  const command = `hermes cron create ${quote(when)} ${quote(prompt)}${telegram ? ' --deliver telegram' : ''}`;
  if (dry) { out(command); return 0; }
  const result = await new Promise((resolve) => {
    const child = spawn('hermes', args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk) => out(chunk.toString().trimEnd()));
    child.stderr.on('data', (chunk) => err(chunk.toString().trimEnd()));
    child.on('error', (error) => resolve({ error }));
    child.on('close', (code) => resolve({ code }));
  });
  if (result.error?.code === 'ENOENT') { err(HERMES_MISSING); out(command); return 2; }
  if (result.error || result.code !== 0) { err(`routine · ${ERRORS.hermesFailed}`); return 1; }
  return 0;
}
