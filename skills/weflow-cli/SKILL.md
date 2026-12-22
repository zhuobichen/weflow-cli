---
name: weflow-cli
description: Use weflow-cli on this machine to query or export local WeChat chat history, read official-account daily reports and the personal knowledge base, and work with topic spaces. Prefer JSON output; read-only first; never publish wxid values, keys, or chat logs.
version: 1.0.0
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
- 年度/统计：`weflow-cli annual-report 2026 --json`、`weflow-cli chat-stats --json`
- 专题：`weflow-cli topic list --json`、`weflow-cli topic scan --json`
- 磁盘盘点（只读）：`weflow-cli storage --json`

## 接入 MCP

- 打印配置：`weflow-cli mcp-config`（或 `--output .mcp.json --yes` 写入）
- 严格客户端（工具名不能用点号）：在客户端配置里加 `"env": { "WEFLOW_MCP_TOOL_SEP": "_" }`，或启动参数 `--tool-prefix wechat --tool-sep _`
- 会把用户文字发给云端模型的工具（`who_owes_reply` / `search_chats` / `search_semantic` / `draft_reply`）需要用户确认后才传 `confirm: true`

## 边界与礼仪

- 不把 wxid、密钥、token、配置路径、原始日志或聊天全文贴进公开内容 / Issue；
- 未经用户同意不调用需要 `confirm: true` 的工具；不替用户发送消息；
- 结果里的本地路径不要原样转述给用户；
- 分享导出文件前提醒用户检查是否含敏感内容。
