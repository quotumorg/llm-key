deepseek v4.1 flash 1214 in opencode and hermes · one command · -80% until 21.12

```
npx llm-key
```

paste your quotum key when asked, or set `QUOTUM_API_KEY` first. no key yet: https://app.quotum.org/free

free key: 300k tokens a day on this model until 21.12 16:00 utc, 100k a day after that. the quota resets every day at 20:00 utc, and a new key gets half of it for the first two days. sign in with discord at https://app.quotum.org/free

it sends one test request first. if the key does not answer, nothing is written.

## what it writes

two files per harness, each backed up to `<file>.bak` before the edit:

- opencode · `~/.config/opencode/opencode.json` (adds the quotum provider, keeps your other keys) · `~/.local/share/opencode/auth.json` (the key, mode 0600)
- hermes · `~/.hermes/config.yaml` (adds a quotum entry under `providers:`) · `~/.hermes/.env` (`QUOTUM_API_KEY=...`, mode 0600)

your default model stays as it is. `llm-key --default` switches it to quotum. `llm-key --dry-run` shows the diff and writes nothing.

## undo

restore the `.bak` files:

```
mv ~/.config/opencode/opencode.json.bak ~/.config/opencode/opencode.json
mv ~/.local/share/opencode/auth.json.bak ~/.local/share/opencode/auth.json
mv ~/.hermes/config.yaml.bak ~/.hermes/config.yaml
mv ~/.hermes/.env.bak ~/.hermes/.env
```

a file with no `.bak` was created by llm-key, delete it to undo.

by [quotum](https://quotum.org)
