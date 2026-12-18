# llm-key

[English](README.md)

在终端里同时问三个开源模型，拿到一张对比小票。

```
npx llm-key swarm "热狗算三明治吗？"
```

![llm-key swarm：三个模型实时作答，最后打印 swarm 小票](docs/demo.gif)

## 它做什么

- `llm-key swarm "问题"`：并行询问三个公开目录里的模型（默认第一个是 DeepSeek V4.1 Flash 1214），逐行实时显示进度，结束时打印小票：答案重合度、多数意见、异议、最快的模型和输出 token 数。
- `llm-key`：把 quotum 的 key 写进 opencode 和 hermes 的配置，写之前先发一次测试请求，请求失败就什么都不写。原文件会备份为 `.bak`。
- `llm-key login`：浏览器里确认一个代码，即可领取免费 key，key 不会被打印出来。
- `llm-key free`：显示免费 key 的领取页面 https://app.quotum.org/free 。

## 选项

- `--models a,b,c` 指定模型，`--max-tokens N` 调整每个模型的输出上限（默认 512）。
- `--json` 输出 JSON 数组，不带颜色和动画，适合脚本。
- `--dry-run` 只预览配置改动，不写文件。
- `NO_COLOR` 或 `TERM=dumb` 关闭颜色和实时行；管道输出始终是纯文本。

## 免费额度

免费 key 每天有 token 配额，每天 20:00 UTC 重置。详细说明见 [英文 README](README.md)。

## 许可证

MIT
