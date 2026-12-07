# 升级指南（给下游）

> 一句话：**1.x 内升级不会改坏你**——已有的 JSON 字段只增不改；要改会先标 `deprecated` 并保留一个 minor。
> 下面按"从哪个版本升上来"给检查清单和影响表。

## 通用步骤

```bash
npm i -g weflow-cli@latest     # 或项目内：npm i weflow-cli@latest
weflow-cli check --json        # 体检：配置/密钥/数据通道是否还就绪
```

升级后**通常不需要重跑 `init`**：配置键只增不减，旧配置会被读。只有这两种情况要重来：

- 微信客户端大版本变了（4.1 → 4.2 这类），密钥方案可能变 → `weflow-cli init`
- 换账号 / 换数据目录 → `weflow-cli init --account <wxid>`

## 从 1.21.15 升上来（`wechat-bridge` 钉的版本）

跨了 7 个 minor，但**没有破坏性变更**。逐版看哪些和你有关系：

| 版本 | 变更 | 对你有没有影响 |
| --- | --- | --- |
| 1.23.1 | 修好 npm 用户的 MCP 接入（`mcp-config` 生成的配置、`<包目录>` 路径） | 用 MCP 的建议升；配置文件会被重写成正确路径 |
| 1.24.0 | 新增 `export --contract weflow-v1`（`weflow-message/v1`） | **可选**：不传还是老的数组/对象，老代码不用改 |
| 1.27.0 | `capabilities --json` 新增 `platform` 段；macOS 支持 | 只加字段，读现有字段的代码不受影响 |
| 1.27.2 | `dbKeyMap` 改为**合并写入**（多账号时不再互相覆盖） | 多账号环境建议升 |
| 1.28.0 | 新增 `sns media` / `sns comments`；`sns capture-key` 可用共享口令派生；`sns timeline` 增加 `media`/`nickname` 等字段 | 只加命令与字段；`media_count` 语义从"ContentObject 个数"改成"媒体条目数"（一条 9 图动态从 1 变 9）——**如果你读过这个字段，需要对一下** |

**你需要改代码吗**：如果只用了 `export` → 不用。如果用了 `sns stats` 的 `myPosts`，
1.28.0 之前带目录后缀的 wxid 会恒为 0，升级后变正常（是修复，不是破坏）。

## 从更早的 1.x 升上来

1.21 之前的老版本到 1.28 的差异超出了本文档要覆盖的范围，按上面那张表**倒序**看即可：
每个 minor 的变更都写在 `CHANGELOG.md`，搜 "BREAKING" 找不到就是没有破坏性变更。

## 判断"我能不能升"的三个问题

1. **Node 版本够吗**：`node -v` ≥ 22.13.0（`engines` 里写死）
2. **我用的是 CLI 还是 MCP**：两者都只读同一份本地数据，升级后跑一次 `check --json` 即可
3. **我读过哪个字段**：对着上表的"新增字段"一节看，只**加**的字段不会让你出错

## 遇到问题

```bash
weflow-cli check --report     # 脱敏诊断，可直接贴进 issue
```

issue 地址：https://github.com/zhuobichen/weflow-cli/issues
