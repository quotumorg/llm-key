# stuck?

run `npx llm-key doctor` first. it checks your key, your base urls and one request, and prints one `fix ·` line for each problem it finds.

## the base url

the quotum api speaks the openai chat format at one base url:

```
https://api.quotum.org/v1
```

- `404 route` · the base url is missing `/v1`, has it twice (`/v1/v1`), or has a path after it. paste the line above as it is.
- openai sdks and cursor want the url with `/v1`. the client adds `/chat/completions` itself.
- claude code speaks the anthropic format, so it cannot use this url directly. run `npx llm-key claude` instead, see below.

## the key

- `401 invalid key` · the key was cut off when you copied it. free keys start with `qf_`. copy it again whole, with no space or line break at the end.
- `invalid-key` or `expired-key` on a key that worked · a key from `llm-key login` works until the time it printed, a key from the website stops when you sign in there again. run `npx llm-key login` on each machine, or paste the new key into each tool.
- `api key not found` in your own code · the variable is set in one shell and the code runs in another. export it where the code runs:

```sh
export OPENAI_API_KEY="$QUOTUM_API_KEY"
export OPENAI_BASE_URL="https://api.quotum.org/v1"
```

## the free quota

- the free quota is daily, not a one-time trial. it renews every day at 00:00 utc, from 01.01 on at 20:00 utc.
- `free-daily-cap` · you used today's free tokens for that model. try another model, wait for the renewal, or top up. `npx llm-key doctor` prints the time left until the reset.
- `free-join-discord` · join the quotum discord at https://quotum.org/discord, then run `npx llm-key login` again.

## 429 in the first session

- `free-queue-full` or `officina-busy` · the free models are busy right now. your key is fine. wait a minute and retry, or pick another model with `--model`.
- `free-busy` · a free key runs one call at a time and another call is still running. wait for it to end. `llm-key claude` and `llm-key codex` queue their calls for you.
- agents that send very long prompts wait longest. a fresh session with a shorter context answers sooner.

## claude code

```sh
npx llm-key claude
```

it starts claude code on deepseek v4.1 flash 1214 for this session only. your own claude code login and settings stay as they are. a provider set there or in your shell, such as another base url, bedrock or vertex, is not used in this session.

- claude code asks "use this api key?" and the answer defaults to no · this happens when `ANTHROPIC_API_KEY` is set in your shell. it also overrides your claude subscription. `llm-key claude` removes it for its own session, so you are not asked.
- to use it in another anthropic client, run `npx llm-key serve` and use the base url and token it prints.
- an mcp tool is never used · a call carries at most 64 tools, claude code's own first. turn off mcp servers you do not need in this session.
- the model says it cannot see your screenshot · deepseek and glimmer read pictures, up to four a call. qwen reads text only, so a picture reaches it as a short note: paste the text or describe it.

## codex

```sh
npx llm-key codex
```

it starts codex on the same model for this session only. your own codex config is not edited.

## cursor

`npx llm-key cursor` prints the four settings. in cursor settings, under models:

1. openai api key · paste your key whole.
2. override openai base url · `https://api.quotum.org/v1`
3. add the model id that `llm-key cursor` prints.
4. quit cursor fully and open it again. a window reload is not enough.

cursor calls the base url from its own servers, so a `127.0.0.1` url or a local adapter does not work there.

## top-ups

a top-up shows in your balance after the payment confirms. `npx llm-key status` prints the balance of a `qk_` key and the free tokens left on a `qf_` key.

## mcp tools say no key

the mcp server reads the key once when your client starts it. run `npx llm-key login` in a terminal, then restart claude code, codex or cursor.

## still stuck

open an issue at https://github.com/quotumorg/llm-key/issues with the output of `npx llm-key doctor`. it never prints your key.
