# commands

every command and its flags. the short version is in [README.md](../README.md).

## relay

`llm-key relay [--model <id>] [--small-model <id>] [-- <claude args>]` runs your own claude code and hands the session over when its plan limit is used up. it follows one session in this terminal, so claude's other commands run without it. a picture or a very long text cannot move back by itself: deepseek answers that message, the next one goes to claude. when claude names no reset time, go back with `claude --resume <session>`, relay prints the line.

## code

`llm-key code ["task"]` opens Veredus, our own terminal agent, built on pi. `-c` goes on with the last session, `-p "question"` answers once, `--model <name>` picks the first model, `--effort <level>` how long it thinks. it asks before risky commands, `--no-ask` turns that off.

`--url <address>` works with any openai-compatible server in the place of quotum, one at home or another provider: no sign-in, and quotum hears nothing of it.

```sh
npx llm-key code --url http://localhost:8000/v1
npx llm-key code --url https://models.example/v1 --model big-one --key-env MY_KEY
```

`--model` can be left out when the server has one model. `--key-env <NAME>` names the variable that holds the key, the commands the agent runs do not see it. `--window <n>` and `--out <n>` are the context window and the longest answer in tokens, else it is what the server says, or 65536 and 8192. `--pictures` when the model reads pictures. `--setup` only prepares the terminal, for an image that is built once. without a person at the terminal: `-p "task" --no-ask`.

every start of llm-key that needs the list of models asks the gateway for it, at most once a day and without your key. the answer is kept in `~/.llm-key/models.json`.

## effort

how long deepseek thinks before it answers. every session starts at `low`, quick and right for most work. `medium` is for a bug that hides, `high` for a plan or a change in many places, `max` is the most it can do. a higher level takes longer and uses more tokens. free tokens go up to `medium`, credit or a plan opens `high` and `max`. glimmer goes up to `high`, qwen has one level.

- `llm-key code` · `/effort`, `/effort high` or `shift+tab`. the level stays until you leave. for another start level change `defaultThinkingLevel` in `~/.llm-key/code/settings.json`
- `llm-key claude` and `llm-key relay` · claude code's own `/effort`. it keeps the level for deepseek only, your own models keep theirs
- `llm-key codex` · `npx llm-key codex -- -c 'model_reasoning_effort="high"'`

## review

`llm-key review` reads the change since the last commit, new files too. `llm-key review <branch>` compares with a branch, `-` reads a diff from stdin. files named like key files, such as `.env`, `*.pem` or `credentials`, are left out; a key written inside another file is sent. deepseek reads and checks. `--models a,b,c` names the readers instead; deepseek checks if it is one of them, else the first. `--json` prints an array. exit codes: 0 · nothing stands, 1 · a finding stands, 2 · no answer.

## claude code and codex

```sh
npx llm-key claude
npx llm-key codex
```

install the client first: `npm i -g @anthropic-ai/claude-code` or `npm i -g @openai/codex`. on windows run both in wsl, or with a native `claude.exe` or `codex.exe` on your path.

the key comes from `QUOTUM_API_KEY`, the quotum key saved in opencode auth, the hermes env file, or a hidden prompt on a terminal, in that order. a pipe without a saved key exits with `no key · run: npx llm-key login`. `swarm`, `test`, `status` and `spend` find the key in the same order. the plain run and `key set` ask for a key when `QUOTUM_API_KEY` is not set, and enter keeps the saved one.

both commands send one test request with at most one output token, start a local adapter, and run the client for this session. a free `qf_` key runs one call at a time, so the adapter queues the client's parallel calls instead of failing them. claude code uses the anthropic messages api; codex uses the openai responses api. the adapter translates both to quotum chat completions. the client gets a temporary local token. your own claude code and codex settings stay unchanged. the adapter closes when the client exits or on ctrl-c.

the main model defaults to `officina-deepseek-v4-1-flash-1214-uncensored`. claude code's small model uses the same one. choose catalog ids with `--model <id>` and, for claude code, `--small-model <id>`.

claude code gets a 128k context window through `CLAUDE_CODE_MAX_CONTEXT_TOKENS` unless you set your own, and codex compacts its history at 120k tokens. long sessions compact early, so each call stays fast and uses less of the daily quota.

which client: on the harness-hub leaderboard (terminal-bench 2.1 and deep-swe, stock weights, not the builds served here) qwen4 35b a3b scores highest in claude code (0.62, codex 0.57), and deepseek v4.1 flash scores 0.69 to 0.72 in claude code, codex and opencode alike. 1214 is not on the board yet: https://huggingface.co/buckets/harness-hub/harness-leaderboard

pass client arguments after `--`:

```sh
npx llm-key claude --model officina-qwen4-35b-a3b-uncensored -- --help
npx llm-key codex -- --help
```

## cursor

`llm-key cursor` prints the openai key, base url and model settings to enter in cursor, then reminds you to quit cursor fully and reopen it. it prints no key, writes no files and sends no request. cursor connects from its own servers, so it needs the public quotum base url; a local adapter does not work there.

## doctor

`llm-key doctor` checks the key shape, base urls in the environment and supported config files, a conflicting `ANTHROPIC_API_KEY`, one minimal gateway request, and whether claude code and codex are installed. each result starts with `ok ·` or `fix ·`. quota errors show the time until the reset the gateway reports; busy models ask you to retry. nothing is written and the key is never printed. exit codes: 0 · all ok, 1 · a fix is needed, 2 · no key.

## serve

`llm-key serve [--port N]` runs the adapter in the foreground for other anthropic messages or openai responses clients. it listens only on loopback and prints both base urls and a temporary local token. use that token as `x-api-key` or a bearer token. the quotum key is sent only to the configured gateway. the default port is chosen automatically; ctrl-c stops the adapter.

the adapter supports text, function tools, codex custom tools, streaming and an approximate anthropic token count. a photo from the client reaches deepseek and other models that see pictures, up to 4 a call; a model without vision gets a short text note instead. a call carries at most 64 tools, the client's own tools first, then mcp tools. server tools such as web search are dropped. reasoning blocks and the effort a client names are dropped. codex requests must be self-contained with `store: false`; previous response ids are not stored or resolved. `LLM_KEY_BASE` changes the upstream gateway base url.

## mcp

```sh
claude mcp add -s user llm-key -- npx -y llm-key mcp
codex mcp add llm-key -- npx -y llm-key mcp
```

`llm-key mcp` gives claude code, codex, cursor or any mcp client two tools for a second opinion while your own model keeps working. `ask` sends one question to one model, by default deepseek v4.1 flash 1214 uncensored. `swarm` sends it to deepseek, qwen and glimmer and returns every answer. the models see only the question the agent writes, not your files or the chat.

the server speaks mcp over stdio and uses the same saved key as the other commands. it never prompts: without a key each tool call answers `no key · run npx llm-key login`. a free `qf_` key asks one model at a time. `--model <id>` changes the default model for `ask`. nothing is written.

cursor and other clients that read an `mcpServers` json:

```json
{ "mcpServers": { "llm-key": { "command": "npx", "args": ["-y", "llm-key", "mcp"] } } }
```

codex waits 60 seconds for a tool call by default. for long answers add `tool_timeout_sec = 300` under `[mcp_servers.llm-key]` in your codex config.

## free

`llm-key free` prints https://app.quotum.org/free and the ways to sign in, so you can copy a free `qf_` key. add `--open` to open the page in your browser on macos or linux. no key or test request is needed.

## login

`llm-key login` prints a code and a link. open the link, sign in and approve the code, and the waiting terminal saves a free key for opencode and hermes. add `--open` to open the link or `--no-save` to skip writing files. the key is never printed. it works until the time the last line shows, then run `llm-key login` again.

## key set

`llm-key key set` takes `QUOTUM_API_KEY` or a hidden pasted key, checks its shape and sends the same single test request as the plain run. a failed request writes nothing. the key is never printed.

the default tools are opencode and hermes. select only the tools you want with `--opencode`, `--hermes`, `--aider` and `--continue`, or use `--all` for all four. existing writers and their key handling apply: aider prints shell guidance, and continue references its secret. existing files get `.bak` backups. add `--dry-run` to preview without writing.

## what it writes

two files per harness. an existing file is saved next to it before the edit, as `<file>.bak` on the first run and `<file>.bak.<unix time>` on later ones. the run prints the names:

- opencode · `~/.config/opencode/opencode.json` (adds the quotum provider, which reads the key from the next file, keeps your other keys) · `~/.local/share/opencode/quotum.key` (the key, mode 0600)
- hermes · `~/.hermes/config.yaml` (adds a quotum entry under `providers:`) · `~/.hermes/.env` (`QUOTUM_API_KEY=...`, mode 0600). on windows the folder is `%LOCALAPPDATA%\hermes`

a config that already has quotum in the format of opencode 2, under `providers`, keeps that format. llm-key before 0.6.2 saved the key in `auth.json`: that entry is taken out. opencode 2 copies `auth.json` on its first start and prefers that copy, so if you started it before, run `opencode auth logout quotum` once.

your default model stays as it is. `llm-key --default` switches it to quotum. `llm-key --dry-run` shows the changed lines and writes nothing. other keys in `.env` and in an old `auth.json` are never printed, secrets in a changed config line show as `<hidden>`.

## --subagent

`llm-key --subagent` also sets routine delegated work to deepseek v4.1 flash 1214 uncensored.

opencode · adds `agent.fast` in `opencode.json`. your other agents stay, and a `fast` agent of your own keeps its other settings:

```json
{
  "agent": {
    "fast": {
      "mode": "subagent",
      "model": "quotum/officina-deepseek-v4-1-flash-1214-uncensored",
      "description": "routine delegated work: search, edits, tests, summaries"
    }
  }
}
```

hermes · sets `delegation.provider` and `delegation.model` in `~/.hermes/config.yaml`, keeps other keys:

```yaml
delegation:
  provider: quotum
  model: officina-deepseek-v4-1-flash-1214-uncensored
```

each existing config gets a `.bak` before the edit. restore it to undo. `llm-key --subagent --dry-run` shows both diffs and writes nothing. without `--subagent`, agents and delegation stay as they are.

## undo

after one run, copy the `.bak` files back:

```
cp ~/.config/opencode/opencode.json.bak ~/.config/opencode/opencode.json
cp ~/.hermes/config.yaml.bak ~/.hermes/config.yaml
cp ~/.hermes/.env.bak ~/.hermes/.env
```

a file with no `.bak` was created by llm-key, delete it to undo. `~/.local/share/opencode/quotum.key` too, after `opencode.json` is back. an `auth.json.bak` next to it goes back the same way.

after more runs or logins the `.bak` files are older than your own later edits. take our entries out by hand instead: `provider.quotum` or `providers.quotum` in `opencode.json`, then the file `quotum.key`, `providers.quotum` in `config.yaml`, `QUOTUM_API_KEY` in `.env`, and a `model`, `agent.fast`, `agents.fast` or `delegation` that names quotum.

## test

`llm-key test` sends one chat request per public model and prints one result per model. `llm-key test --model <id> --model <id>` selects models. each request asks "say ok" with at most 16 output tokens. the key comes from `QUOTUM_API_KEY`, the saved key or the hidden prompt. nothing is written. exit codes: 0 · all ok, 1 · any request failed, 2 · no usable key.

## --aider

`llm-key --aider` also adds the base url and the model to `~/.aider.conf.yml`. a file that already has its own model, base url or `openai-api-key` stays as it is, and the lines to set are printed. set the key in your shell before running aider:

```sh
export OPENAI_API_KEY="$QUOTUM_API_KEY"
```

no aider key file is written. unsupported yaml gets paste instructions.

## --continue

`llm-key --continue` also appends a quotum model to `~/.continue/config.yaml` unless that base url is already present. set `QUOTUM_API_KEY` in continue's secrets first. the config references `${{ secrets.QUOTUM_API_KEY }}`. unsupported yaml gets paste instructions.

## --cline

`llm-key --cline` prints the provider, base url, model id and env key guidance to paste into cline. used alone, it writes nothing and sends no request. cline stores settings in vscode storage. use `llm-key claude` for claude code's local anthropic adapter.

## telegram

`llm-key telegram` prints the steps for your own hermes agent bot: create a bot with botfather, set your allowed user id and put the bot token and quotum key in the profile env.

`llm-key telegram --write <profile>` creates `~/.hermes/profiles/<profile>/config.yaml` and `.env` from `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USERS` and `QUOTUM_API_KEY`. all three are required. the env file has mode 0600 and values are never printed. an existing profile is refused. add `--dry-run` to preview without writing. this command works offline and prints a systemd unit for you to install yourself.

run the profile with:

```sh
HERMES_HOME="$HOME/.hermes/profiles/<profile>" hermes gateway run
```

optional config edits keep `.bak` backups and support `--dry-run`. the default run still configures only opencode and hermes.

## swarm

`llm-key swarm "question"` asks deepseek v4.1 flash 1214, qwen 4 35b a3b and muse glimmer 1.5 30b (all uncensored) in parallel, or one after another with a free `qf_` key, which runs one call at a time. `--models a,b,c` selects ids and `--max-tokens N` changes the default 512 output tokens per model. each answer shows the model name, elapsed milliseconds and input/output tokens from response usage. missing usage shows `?`. a failed model prints its reason while the others finish. `--json` prints an array with model, name, answer, ms and usage, or error. exit codes: 0 · at least one answer, 1 · no answers, 2 · invalid input or no usable key. nothing is written except the one-time star-hint marker below.

on a terminal each model gets a live row while the swarm runs, then the swarm receipt: how much the answers overlap, who dissents, who was fastest. rows, receipt and colour go to stderr, so piped answers and `--json` stay plain. `NO_COLOR` or `TERM=dumb` turns colour and rows off. after the first successful swarm or login on a terminal it prints one line asking for a github star and writes an empty `~/.config/llm-key/star-hint` so it never asks again; never with `NO_COLOR`, `CI` or a pipe.

## preflight

`llm-key preflight` runs `hermes plugins install quotumorg/rh-preflight --no-enable`, then `hermes plugins enable rh-preflight`, then `hermes plugins list`. it stops if a command fails. `--dry-run` prints only those commands. if hermes is missing from your path, it prints the commands and exits 2. plugin files and settings are managed by hermes.

## spend

`llm-key spend` makes one chat request with at most one output token and prints quota headers. it reads `x-quotum-quota` model, limit, left and reset fields, then the `x-ratelimit-*-tokens` headers, then the legacy usd limit, remaining and reset headers. this request can use quota. if the gateway sends no quota, it prints `quota · not reported by the gateway`. nothing is written.

## --uncensored

every model in the list is uncensored, so the defaults need no flag. for the config, swarm and test commands, `--uncensored` selects public catalog ids ending in `-uncensored` for config writes, `telegram --write`, `swarm` and `test`. swarm uses the first three matching models by default, and test checks all matches. explicit model selections must belong to the preset. new provider lists contain only matching ids; existing config entries and defaults stay in place unless their usual flags change them. config edits keep `.bak` backups and support `--dry-run`.

## status

`llm-key status` prints one line for a shell prompt, tmux or a statusline:

```text
quotum · $1.20 left · 84k free tokens · bell in 3h
```

it makes one request with at most one output token. money is the balance of a `qk_` key, read with one more request that uses no quota. free tokens are what the model has left today, read as in spend. missing or invalid headers show `quota n/a` in that slot. the bell is the next daily reset at 20:00 utc, calculated from your local clock, in hours or minutes under one hour. request failures still exit 0. no usable key exits 2. `llm-key status --no-call` prints only the bell, without a key or request. nothing is written.

## --cap

`llm-key swarm "question" --cap 1.20` and `llm-key test --cap 1.20` switch subsequent calls to free officina models when the reported remaining usd balance drops below the given threshold. amounts are nonnegative decimal usd with at most nine fractional digits. the first response establishes the balance, and each later response updates it using the quota header delta. the first call can use paid quota.

capped swarm sends calls in order so each response can change the next model. uncapped swarm stays parallel. fallback models come from the catalog's officina marker and respect `--uncensored`. it prints `cap reached · switched to <name>` once. missing or invalid money headers skip cap checking for the rest of the run with one warning. the api sends no money header today, so for now a cap is always skipped this way. `--json` keeps the result array on stdout and sends cap notices to stderr. this is a client check between calls; it cannot limit the cost of an active call. nothing is written.

## routine

`llm-key routine "every day at 09:00" "summarize my inbox"` runs `hermes cron create` with those two arguments. add `--telegram` to pass `--deliver telegram`. hermes manages the routine and its delivery settings. no quotum key is needed for this command.

`--dry-run` prints the quoted command and runs nothing. if hermes is missing from your path, it prints the command and exits 2. a failed hermes command exits 1. no config files are edited by llm-key.
