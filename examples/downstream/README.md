# examples/downstream

给"在 weflow-cli 之上再建东西"的人的最小骨架，配套 [`docs/EMBEDDING.md`](../../docs/EMBEDDING.md)。

| 文件 | 说明 |
| --- | --- |
| `read_messages.py` | 子进程调 `messages --json`，按退出码分支（0/1/2），失败读信封里的 `code` |
| `read_messages.mjs` | 同上，Node 版 |

跑法（先 `npm i -g weflow-cli` 并跑过 `weflow-cli init`）：

```bash
python examples/downstream/read_messages.py "联系人A" --limit 5
node examples/downstream/read_messages.mjs "联系人A" --limit 5
```

三个要点：**只要 `--json`**、**按退出码分支**、**失败读 `code` 而不是 `error` 文案**。
退出码语义（0 成功 / 1 运行时失败 / 2 没跑）见 [`docs/DOWNSTREAM.md`](../../docs/DOWNSTREAM.md) §4。
