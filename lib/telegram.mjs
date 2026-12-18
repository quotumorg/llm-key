import fs from 'node:fs';
import path from 'node:path';
import { ERRORS } from './errors.mjs';
import { editConfig } from './hermes.mjs';

export const TELEGRAM_VARS = ['QUOTUM_API_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_ALLOWED_USERS'];

export function telegramInstructions() {
  return `1. create your own bot with BotFather and keep its token in TELEGRAM_BOT_TOKEN.
2. set TELEGRAM_ALLOWED_USERS to your own telegram user id.
3. set QUOTUM_API_KEY to your quotum key in the profile .env, alongside the telegram variables.
4. run: HERMES_HOME="$HOME/.hermes/profiles/<profile>" hermes gateway run
use llm-key telegram --write <profile> to create the profile from those env vars and print a systemd unit.`;
}

export function planTelegram({ env, profile, base, model, models }) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(profile)) throw new Error(ERRORS.invalidProfile);
  if (TELEGRAM_VARS.some((v) => !env[v])) throw new Error(ERRORS.missingInput);
  if ([env.HOME, ...TELEGRAM_VARS.map((v) => env[v])].some((v) => /[\r\n]/.test(v))) throw new Error(ERRORS.multilineInput);
  const dir = path.join(env.HOME, '.hermes', 'profiles', profile);
  try { fs.lstatSync(dir); throw new Error(ERRORS.profileExists); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const config = editConfig(null, { base, model, envVar: 'QUOTUM_API_KEY', setDefault: true, models }).text;
  const quote = (value) => '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const dotenv = TELEGRAM_VARS.map((v) => `${v}=${quote(env[v])}\n`).join('');
  const unit = `[Unit]
Description=hermes telegram gateway

[Service]
Type=simple
Environment="HERMES_HOME=${dir.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"
Environment="PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin"
ExecStart=/usr/bin/env hermes gateway run
Restart=on-failure

[Install]
WantedBy=default.target`;
  return {
    changes: [
      { path: path.join(dir, 'config.yaml'), before: null, after: config },
      { path: path.join(dir, '.env'), before: null, after: dotenv, mode: 0o600, secret: true },
    ],
    notes: [unit],
  };
}
