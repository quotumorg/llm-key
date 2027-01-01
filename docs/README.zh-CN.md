# llm-key

[English](../README.md) · [全部命令](commands.md)

claude code 的额度用完时接力继续干活，平时还有一个自己的终端。

![claude code 额度用完，deepseek 在同一个会话里找到并修好 bug，然后 claude 回来补上测试](relay.gif)

动图里 claude 一侧和额度用完是脚本模拟的，deepseek 是真的，等待时间剪掉了。

## 接力（relay）

用 `relay` 启动你自己的 claude code。额度用完、要等几个小时的时候，同一个会话改用 deepseek 接着做；额度恢复后，你发的第一条消息会回到 claude。这段时间里，对话内容会发给 quotum。

```
npx llm-key relay
```

第一次启动会问 key：按回车，用 google、discord、github、邮箱或钱包登录，然后自动继续。

## 自己的终端

不用等额度，直接在终端里用 deepseek、qwen 或 glimmer。它叫 Veredus（罗马驿站的马，跑累了就换下一匹），基于 [pi](https://pi.dev) 做的。

```
npx llm-key code
```

拖一张截图进去，它能看懂；`/review` 会一段一段看改动，再对照代码核实每条提示；`/swarm` 把同一个问题问三个模型；`/effort high` 或 `shift+tab` 让 deepseek 多想一会儿；`/fresh` 带着重点开始一段新对话。`/private` 在屏幕上遮住姓名、邮箱和地址；`/snap` 把上一个回答画成一张可以直接发的图片（暂时只支持拉丁、希腊和西里尔字母）。需要 node 22.19+，第一次运行会下载约 125 MB。

<img src="snap.png" width="570" alt="deepseek 对一个文件的评审：src/transfer.js 里六条编号的问题，另有一条对照代码后不成立">

deepseek 的一次真实评审：八行新代码，把钱从一个账户转到另一个账户。

## 免费 key

`relay` 和 `code` 第一次启动时会让你登录，key 存在 `~/.llm-key`。给 opencode 和 hermes 用：

```
npx llm-key login
```

命令会给出一个链接和一个代码：登录、确认代码，key 会写进这两个工具的配置。每天的免费额度见 https://app.quotum.org/free 。

其它命令、参数和旧功能（swarm、doctor、hermes/opencode/aider/cursor 接入等）见 [docs/commands.md](commands.md)。

## 许可证

MIT
