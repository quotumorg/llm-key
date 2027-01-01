# changelog

## 1.0.1

- 1.0.0 was a tag on github only and never reached npm. this is the same version with the windows lines below, so everything new since 0.6.2 is listed here.
- windows: the terminal asks before it reads or changes a file that holds keys, also when the path is written with backslashes. in 1.0.0 it did not.
- windows: the questions before a delete, a copy or a write outside the folder know the powershell names too, such as `Remove-Item` and `Copy-Item`.
- `llm-key relay` starts your own claude code. when its plan limit is used up, the same session goes on with deepseek, and your first message after the reset goes back to claude. both moments are also written inside claude code, under the message.
- `llm-key code` opens Veredus, a terminal of our own, built on pi: drop a photo in, `ctrl+y` lists code to copy, a number answers a question, `/swarm` asks all three models, `/fresh` starts a clean talk with what matters of this one, a question before a push, a hard reset or a delete outside the folder.
- keys are hidden in the terminal: the model, the screen and the saved talk get a name like `HIDDEN_api_key_0a1b2c`, the real key goes back in only in the command or file that needs it, and a command that would take it out of your computer always asks.
- `/private` covers names, user name, mail, ip and wallet addresses on the screen, also in what stays in the shell after you leave. `/private some words` covers these too, `/private -some words` shows them again. the model still sees everything.
- `/snap` draws the last answer or review as a picture to post: in the clipboard and in your pictures folder, with the same things covered as in `/private`, also when that is off.
- `llm-key review` walks a change function by function, then checks each hint against the code before it is shown. `/review` in the terminal does the same.
- the same mistake named at two lines is one finding, with both lines.
- `/effort` works in the terminal and in claude code: low, medium, high or max set how long deepseek thinks. a session starts at low. before, the level set in claude code never reached the model. in codex it is `-c 'model_reasoning_effort="high"'`.
- a session that comes from claude gets deepseek's whole window, so a long one can move over at once. pictures reach deepseek in claude code and codex, up to four a call.
- no key yet: `relay`, `code`, `claude` and `codex` let you sign in at the first start. enter opens the page, the key stays in `~/.llm-key`.
- muse glimmer 1.5 30b takes the place of inkling 2 mini, which quotum no longer serves. it reads pictures too.
- `llm-key code --url http://localhost:8000/v1` works with any openai-compatible server, no sign-in. `--model`, `--key-env`, `--window`, `--out` and `--pictures` say what the server does not.
- the list of models comes from the gateway once a day, so a model that changes needs no new version of llm-key.
- the reference for every flag and older command moved to [docs/commands.md](docs/commands.md).

## 0.6.2

- a seat key works again in `claude`, `codex` and `mcp`: they called it cut off.
- `llm-key`, `--default`, `--subagent`, `status`, `spend`, `routine` and claude code's small model now default to `officina-deepseek-v4-1-flash-1214-uncensored` instead of qwen.
- every model in the list and every default is uncensored. `--model officina-qwen4-35b-a3b` still works and means the same model.
- models that quotum does not serve right now are out of the list. the swarm asks deepseek, qwen and inkling.
- `claude` always uses quotum for its session, also when your shell or claude settings name another provider.
- `swarm`, `test`, `status` and `spend` use the key that `login` saved. with two different saved keys the one in use is named.
- `swarm` with a free key asks one model after another, so none fails with free-busy.
- `--dry-run` shows what llm-key adds and hides everything else in your files. no key of another provider is printed.
- opencode 2 gets the key: it did not see one saved after its first start, and kept the old one after a new login. the key is now in `~/.local/share/opencode/quotum.key` and `opencode.json` points at it. if you started opencode 2 before, run `opencode auth logout quotum` once.
- a quotum entry in the format of opencode 2 (`providers`) is updated in place.
- comments, layout and your own model settings in opencode config stay. hermes, aider and continue files the editor cannot read are left alone, with the lines to add.
- a failed write names the file and the reason, puts the old file back and ends with exit code 1.
- an answer that was cut off reaches claude code and codex as an error. when they ask again by themselves, a paid answer is not paid twice.
- `status` and `spend` read the token headers and the balance of an account key.
- claude code and codex compact in time with inkling, whose window is smaller.
- windows: works without HOME.
- the swarm receipt names a dissent only when one answer really differs: words from the question no longer count, and yes or no splits the answers. otherwise it says `none found`.
- the receipt says `word overlap`, because it compares words, not meaning.
- bold, italic and heading marks in swarm answers are shown as text on a terminal. pipes and `--json` keep the answer as sent.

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
