#!/usr/bin/env node
import { run } from '../lib/main.mjs';

process.exitCode = await run(process.argv.slice(2));
