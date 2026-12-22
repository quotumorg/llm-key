# changelog

## 0.6.1

- fix the key prompt: every key pasted or piped into it was refused as not a key. `QUOTUM_API_KEY`, saved keys and `llm-key login` were not affected.

## 0.6.0

- add `llm-key mcp`, an mcp server over stdio with `ask` and `swarm` tools, so claude code, codex and cursor can ask open models for a second opinion with the same key.

## 0.5.0

- add claude code and codex session launchers with local anthropic messages and openai responses adapters, temporary tokens and one-token preflight checks.
- add cursor setup guidance, foreground serve and doctor checks for keys, urls, quota and installed clients.
- reuse saved quotum keys for client commands and suggest installed clients after the plain run.
- translate text, images, function and custom tools, streaming events and usage without new dependencies.
- free keys send one call at a time through the adapter, so parallel tool calls wait instead of failing with free-busy.
- doctor names busy free models, a key with a call running and the time the daily free tokens renew.
- claude code gets a 128k window and codex compacts at 120k, so long sessions fit the model.
- login says what to do in the browser and how long the code works.
- images become a text note and a call carries at most 64 tools, own tools first, since the gateway refuses image parts for these models and more tools.

## 0.4.4

- requests send user-agent llm-key/<version>, so the gateway can count llm-key traffic on its own.

## 0.4.3

- README: the free key line lists the daily caps per model, qwen 5M, deepseek 10M, gemma 300k.

## 0.4.2

- swarm asks deepseek v4.1 flash 1214, qwen 4 35b a3b and gemma 4 31b by default; inkling 2 mini moves after them while paused.
- README: live receipt from the default three, the swarm section names them, the discount line names deepseek.

## 0.4.1

- pending swarm rows shimmer, landed rows flash, the receipt overlap line shimmers once.
- swarm waits up to 180 s per model.
- one github star line after the first tty swarm or login per machine; never with `NO_COLOR`, `CI` or pipes.
- add README.zh-CN.md.
- the default model is now qwen 4 35b a3b (`officina-qwen4-35b-a3b`) for `--default` and `--subagent`; `--uncensored` keeps deepseek v4.1 flash 1214.

## 0.4.0

- add a terminal banner and live swarm rows with a `swarmed` summary on stderr; off without a tty, with `NO_COLOR` or `TERM=dumb`.
- add the swarm receipt card: word overlap, consensus, dissent, fastest and tokens out.
- add a palette that reads on dark, light and 16-colour terminals, checked with leonardo.
- `login` keeps polling through rate limits, server errors and network drops instead of failing.

## 0.3.0

- add `login` for free keys with browser approval, `--open` and `--no-save`.

## 0.2.0

- add `free` with live sign-in guidance and opt-in browser opening.
- add `key set` with one test request, selected tools, backups and dry run.

- add `status` with one quota line, an injected daily bell clock and `--no-call`.
- add `--cap <usd>` for swarm and test, exact quota deltas and catalog officina fallback.
- add `routine` with hermes cron creation, telegram delivery and dry run.

- add `swarm` with parallel answers, usage, per-model failures and json output.
- add `preflight` for the three hermes plugin commands, with dry run and missing-binary guidance.
- add `spend` to read modern and legacy quota headers from one minimal chat request.
- add `--uncensored` presets and generate the catalog uncensored boolean.

- add `--subagent` for opencode fast and hermes delegation, with backups and dry run.
- generate public model ids and display names from `MODELS.json` for both providers.
- print a subagent tip after a normal write.
- add `test` with repeated `--model` selection, one chat call per model and stable failure codes.
- add opt-in `--aider` and `--continue` config edits with backups and dry run.
- add `--cline` paste guidance without writing cline storage.
- add `telegram` setup steps and offline `--write <profile>` with private env files and printed systemd units.
