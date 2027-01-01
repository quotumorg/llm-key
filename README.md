# llm-key

[![npm](https://img.shields.io/npm/v/llm-key)](https://www.npmjs.com/package/llm-key) [![node](https://img.shields.io/node/v/llm-key)](https://nodejs.org) [![license](https://img.shields.io/npm/l/llm-key)](LICENSE)

claude code hits its plan limit, the same session goes on with deepseek on a free key. and a terminal of our own for days without any plan.

![claude code reaches its plan limit, deepseek finds and fixes the bug in the same session, then claude is back and adds a test](docs/relay.gif)

claude's side and the limit are played by a script here, deepseek is the real one, the waits are cut.

[中文](docs/README.zh-CN.md) · [all commands](docs/commands.md)

## relay

claude code says the plan limit is used up in the middle of your task and names an hour. start it through `relay` and the hours you would wait are not lost: the same session goes on with deepseek, and your first message after the reset goes back to claude.

```
npx llm-key relay
```

the first start asks for a key: press enter, sign in with google, discord, github, email or a wallet, and it goes on by itself. then it starts your own claude code, claude's arguments go after `--`. with `npx llm-key relay -- --continue` it starts with your last session.

at the limit relay ends that claude process and opens the same session again on deepseek, through a local adapter. from then on the conversation, code included, goes to quotum, the service that runs deepseek here, until you are back on claude. on the way back claude is told in which hours another model worked, so it checks those changes first. a picture or a very long text cannot move by itself: deepseek answers that one, your next message goes to claude. your claude login is only used by claude code itself.

## code

no plan at all, or you want deepseek, qwen and glimmer side by side: Veredus, a terminal of our own, built on [pi](https://pi.dev). the name is the post horse of the romans: a fresh one takes over where the last one stops.

```
npx llm-key code
```

drop a photo in and it reads it. `ctrl+y` lists and copies code blocks. a number answers a question the agent asks. `/review` walks your change function by function and checks each hint against the code before you see it. it can still be wrong, so a fix starts with a test that shows the bug. `/swarm` asks all three models the same question. `/effort high` or `shift+tab` lets deepseek think longer. `/fresh` starts a clean talk with the goal, the decisions and the files already in it, instead of a long one that forgets. before a push, a hard reset or a delete that takes the whole folder or reaches outside it, it asks first and says what the command would do; it asks, it does not sandbox, so read what it wants to run.

a key the agent meets in a file or an output is hidden: the model, the screen and the saved talk get a name for it, and the real key goes back in only in the command or file that needs it. a command that would take a key out of your computer asks you every time. it does not see what a program does that reads `.env` by itself, and what you type after `!` is saved as you typed it. `/private` covers your name, user name, mail, ip and wallet addresses on the screen before you share it or take a picture. `/private big plan` covers these words too. only the screen: the model and the saved talk still have them, and a picture or a value that breaks over two rows is not fully covered.

`/snap` makes a picture of the last answer or review and puts it into your clipboard and your pictures folder. it is drawn from the text, so nothing else on your screen is in it, and what `/private` covers is covered in it every time. look at it before you post it: a name it does not know stays readable. latin, greek and cyrillic letters so far, set in jetbrains mono (ofl 1.1).

<img src="docs/snap.png" width="570" alt="a review of one file by deepseek: six numbered findings in src/transfer.js, and one more that did not hold against the code">

a real review by deepseek, eight new lines that move money from one account to another.

when one model's free tokens for the day are used up, the next one goes on in the same session. it needs node 22.19+; the first run sets pi up once, about 125 mb in `~/.llm-key`.

## a key

`relay` and `code` ask for it at the first start and keep it in `~/.llm-key`. for opencode and hermes:

```
npx llm-key login
```

prints a code and a link. sign in, approve the code, and the key is saved in both configs. how much is free a day: https://app.quotum.org/free

## one command line for all of it

put `npx` in front, or run `npm i -g llm-key` once.

| command | what it does |
|---|---|
| `llm-key` | saves your key and points opencode and hermes at quotum |
| `llm-key relay` | your own claude code. when its plan limit is used up, the same session goes on with deepseek |
| `llm-key code` | Veredus, our own terminal for deepseek, qwen and glimmer |
| `llm-key claude` / `codex` | the official claude code or codex client, on quotum models |
| `llm-key review` | checks a git change for bugs before you commit it |
| `llm-key swarm "question"` | asks three open models the same question and shows where they agree |
| `llm-key login` | a free key for opencode and hermes, approved in your browser |
| `llm-key doctor` | checks the key, the base url and one real request |
| `llm-key status` | one line for your shell prompt |

flags, writers for hermes and opencode, aider, cursor, cline, continue, the mcp server and the older commands: [docs/commands.md](docs/commands.md).

stuck: `npx llm-key doctor` or [docs/stuck.md](docs/stuck.md).

want to change something: [CONTRIBUTING.md](CONTRIBUTING.md).

by [quotum](https://quotum.org) · mit
