#!/usr/bin/env node
import { run } from '../lib/main.mjs';

if (process.argv[2] === 'login') process.once('SIGINT', () => process.exit(130));
process.exitCode = await run(process.argv.slice(2));
