# contributing

small changes are welcome, and this page is the whole process.

## run it

```
git clone https://github.com/quotumorg/llm-key && cd llm-key
node bin/llm-key.mjs --help
node --test
```

node 22 or newer. nothing to install, the package has no dependencies. the tests need no network and no key.

`node bin/llm-key.mjs code` starts the terminal from your copy. `term/ext.ts` is what you see, `term/gate.ts` decides when it asks before a command, `term/day.json` and `term/night.json` are the colours.

## good first changes

- a client that takes a base url and is not in the list yet
- a message that left you guessing. say what you did and what you expected to read
- the readme in your language, next to `docs/README.zh-CN.md`
- a terminal or a system where something looks wrong. an issue with a screenshot and the output of `npx llm-key doctor` is enough

for something bigger open an issue first, so nobody builds it twice.

## what a pull request needs

- one change, and a test that fails without it
- no new dependency
- words like the others here: lowercase, short, plain
- `lib/models.mjs` is generated, leave it out

never put a key in an issue, a test or a screenshot. the tests use made-up ones.

everyone whose change is in a release is named in its notes.

a hole that could leak a key or run a command unasked does not belong in an issue: write to https://x.com/quotumorg first.
