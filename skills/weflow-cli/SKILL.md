---
name: weflow-cli
description: Use weflow-cli on this machine to query or export local WeChat chat history, read official-account daily reports and the personal knowledge base, and work with topic spaces. Prefer JSON output; read-only first; never publish wxid values, keys, or chat logs.
version: 1.1.0
triggers:
  - weflow-cli
  - 微信聊天记录
  - 公众号日报
  - 微信知识库
  - wechat export
---

# weflow-cli

本地优先的微信数据工具（CLI + MCP）。**数据在本机**；只有显式调用 `ask` / 助手 / 带 `confirm:true` 的 MCP 工具时才会把文字发给云端模型。

## 什么时候用

- 用户要查/导出本机微信聊天记录、联系人、收藏、朋友圈、表情、语音；
- 用户要看公众号日报、概念知识库（Wiki）、专题空间（topic）；
- 用户要把 weflow-cli 接进 Claude Code / Codex / Cursor 等 MCP 客户端。

## 先检查环境

- `weflow-cli check --json`（不含路径/密钥的机器可读诊断）
- `weflow-cli capabilities --json`（命令与 MCP 能力清单）

## 常用命令（全部支持 `--json`）

- 会话/消息：`weflow-cli sessions --json`、`weflow-cli messages "联系人A" --json`、`weflow-cli search-messages -q "关键词" --json`
- 导出：`weflow-cli export "联系人A" html`（格式：json | txt | html | md | excel | csv；`--media`、`--zip`、`--password`）
- 日报/知识库：`weflow-cli daily --no-ai`、`weflow-cli search "关键词" --json`、`weflow-cli wiki --help`
- 年度/统计：`weflow-cli annual-report 2026 --json`、`weflow-cli chat-stats --json`；生成报告推荐 `weflow-cli annual-report 2026 --report-format html --template rich --skip-ai --yes --output output/annual-report-2026.html`（默认显示姓名，`--hide-names` 才隐藏；含完整性校验/6 主题/故事/海报；详见 docs/ANNUAL_REPORT.md；词云默认本地自动生成；不调用云端 AI）
- 专题：`weflow-cli topic list --json`、`weflow-cli topic scan --json`
- 磁盘盘点（只读）：`weflow-cli storage --json`

## 接入 MCP

- 打印配置：`weflow-cli mcp-config`（或 `--output .mcp.json --yes` 写入）
- 严格客户端（工具名不能用点号）：在客户端配置里加 `"env": { "WEFLOW_MCP_TOOL_SEP": "_" }`，或启动参数 `--tool-prefix wechat --tool-sep _`
- 会把用户文字发给云端模型的工具（`who_owes_reply` / `search_chats` / `search_semantic` / `draft_reply`）需要用户确认后才传 `confirm: true`

## 排障（按顺序）

1. `weflow-cli check --json`：看 `runtime` / `dependencies` / `coverage`（`ready | missing_key | stale_key | incomplete_header | no_databases`）和 `wechatClient.compatibility.verdict`。
2. 需要贴给 AI/Issue 时用 `weflow-cli check --report`（脱敏：不含路径 / wxid / 密钥）；对照 `docs/COMPATIBILITY.md`，不要对兼容性/账号安全做保证，也不要扩写取钥细节。
3. 消息库缺密钥且用户配置了 `keyProviders`（默认关闭）：按 `check --json` 的提示让用户运行 `weflow-cli key-provider resolve --yes`（先打印再确认；密钥不回显）；不要向用户索要密钥。
4. 本地 HTTP API 用 `weflow-cli serve --dry-run --token <≥24字符>` 预览；daemon 用 `weflow-cli daemon status --json`；MCP 用 `weflow-cli mcp-config`。
5. 提示词示例与更多排障见 `docs/prompts.md` / `docs/FAQ.md`。

## 边界与礼仪

- 不把 wxid、密钥、token、配置路径、原始日志或聊天全文贴进公开内容 / Issue；
- 未经用户同意不调用需要 `confirm: true` 的工具；不替用户发送消息；
- 结果里的本地路径不要原样转述给用户；
- 分享导出文件前提醒用户检查是否含敏感内容。
