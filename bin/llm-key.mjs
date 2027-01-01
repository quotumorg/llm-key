#!/usr/bin/env node
import { run } from '../lib/main.mjs';

if (typeof fetch !== 'function') {
  process.stderr.write(`llm-key needs node 18 or later, this is ${process.version}\n`);
  process.exit(1);
}
if (process.argv[2] === 'login') process.once('SIGINT', () => process.exit(130));
process.exitCode = await run(process.argv.slice(2));
