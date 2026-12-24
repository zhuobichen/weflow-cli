# Agent Prompt Examples

Copy these to an agent that can run commands on this machine (via the CLI or the MCP server).
They assume `weflow-cli` is installed and configured (`weflow-cli check --json` is green).
All examples stay local unless a step explicitly asks for a `confirm: true` cloud tool; never
paste wxid values, keys, tokens, or absolute paths into public issues/screenshots.

## 1. Daily brief

```text
用 weflow-cli 看最新一天的公众号日报（wechat.get_daily / weflow-cli daily --no-ai），按主题分组挑 3-5 条最值得看的，记下来源和链接；只依据返回内容。
```

## 2. Find where something was said

```text
用 weflow-cli 搜一下过去 30 天里哪里提到过「关键词」（wechat.search_messages / weflow-cli search-messages -q "关键词" --since 30d --json），按时间列出会话显示名、时间和原话片段；没搜到就说明覆盖率，别下「没发生过」的结论。
```

## 3. New messages since last check

```text
用 weflow-cli 取最近 1 小时的新消息（wechat.get_new_messages / weflow-cli new-messages --since 1h --json），把返回的 cursor 记下来；下次把 cursor 原样传回继续，不要漏同秒消息。只列显示名，不要输出 wxid。
```

## 4. Storage cleanup (reversible)

```text
先运行 weflow-cli storage --clean-plan --json 看看 cache/ 下超过 30 天的文件有多少、占多少空间；把清单给我确认后再决定要不要 --clean-execute --yes；不要碰 db_storage 和消息库。以后可以用 --list/--restore 还原。
```

## 5. Annual report

```text
用 wechat.annual_report（或 weflow-cli annual-report 2026 --json）生成本地年度统计，核对 integrity 与 skipped_shards，按活跃天数、最长连续、夜猫比例、高峰时段、类型、常用表情、最常聊的私聊/群、回复时长讲一段总结；纯本地、不要调用 AI，也可以再生成 HTML（--report-format html --template rich，或 minimal/dark/warm-editorial 等主题）。默认显示真实姓名（分享/截图前可用 --hide-names）；词云默认本地自动生成（--no-word-cloud 关闭），不要调用云端 AI；详见 docs/ANNUAL_REPORT.md。
```

## 6. Evidence package

```text
把这周指定会话的聊天按时间范围做一个证据包（weflow-cli evidence --help 查看参数），先 --dry-run 预览会写哪些文件，确认后再执行；不要包含无关会话，不要输出密钥或本机绝对路径。
```

## 7. Check / troubleshooting

```text
安装或读不到数据时，先跑 weflow-cli check --json 看 runtime/dependencies/coverage（ready/missing_key/stale_key/incomplete_header/no_databases），需要贴给 AI 时用 weflow-cli check --report（已脱敏：不含路径/wxid/密钥）。如果消息库缺密钥且用户配置了 keyProviders，再按提示运行 weflow-cli key-provider resolve --yes（先打印再确认）。
```

## 8. Share a report safely

```text
生成导出/年报/证据包后，先提醒我检查是否含敏感内容；分享前不要把 wxid、密钥、token、配置路径或无关聊天内容贴进公开内容。
```
