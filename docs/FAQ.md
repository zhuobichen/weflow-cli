# 常见问题

从 [README](../README.md) 搬过来的——README 只留能在一屏内看完的部分，
搜索意图强的问答放这里。

## 怎么把微信聊天记录导出成 HTML / Excel？

```bash
weflow-cli export "联系人A" html      # 也支持 markdown / json / txt / excel
```

导出落在 `~/.weflow-cli/output/`，不写回微信目录；HTML 会内嵌本地缓存的图片与表情。
Markdown 导出会把图片落盘到 `<会话>_assets/`，json/txt/excel 加 `--media` 也能带图。

**匹配只做一遍**：Markdown 导出写下清单，之后 JSON/TXT/Excel 导出（或 `--media`）会自动带上
同样的图片与文档路径。文档本体（微信里的 Word/Excel/PDF/PPT 等）按原名与扩展名拷进
`<会话>_assets/files/`，正文里按原名链接过去。

## 微信 4.x 的本地数据库能读吗？

能。4.x 用的是 SQLCipher，密钥由客户端在登录时派生：

```bash
weflow-cli init        # Windows：自动发现与提取
weflow-cli sessions    # 能列出会话就说明真的读到了
```

Linux 上多一步一次登录授权（`weflow-cli capture-passphrase`），macOS 目前请用
`weflow-cli fav set-key --passphrase <64位hex>` 再 `init`。
**数据库一律只读打开**，不会在微信的库旁留下文件。

## 公众号文章能做成带 AI 摘要的日报吗？

```bash
weflow-cli daily --date YYYY-MM-DD    # 抓取 → 分类 → 摘要 → HTML 阅读器
weflow-cli daily --no-ai              # 只要抓取与本地索引，不调模型
```

只有「AI」「学术」两类会被送去生成摘要，其余只打标签。日报结尾会写这一期花了多少。

可以挂在 `systemd` / 计划任务上每天自动生成并邮件推送（`--email`，收件人用 `--mail-to` 或配置项 `dailyMailTo`）。

> **前提**：公众号推送**只在微信客户端运行时**才会写进本地库。客户端没开的那几小时是**永久缺失**的，
> 事后补不回来。所以定时任务要么保证那个时间微信是登着的，要么接受某些天没有文章。

## 会不会把我的聊天记录上传？

不会自动上传。本地处理是默认；只有你显式启用的功能会联网：公众号抓取、微信读书同步、
你配置的云端 AI、以及可选的 Bot 通道。数据库本身从不作为整体上传。

## 需要 root / 管理员权限吗？

读库、查询、导出、日报都不需要。只有 Linux 上「捕获口令」那一步会请求一次 `sudo`
（attach 到微信进程），可以用 `--no-sudo` 禁掉。

## 不知道从哪开始？

```bash
weflow-cli check           # 环境体检：依赖、目录、能读几个库
weflow-cli check --report  # 脱敏结论，可直接贴给别人看
```

## 它和 Moect / WeFlow 有什么区别？

| | weflow-cli | Moect | WeFlow |
| --- | --- | --- | --- |
| 形态 | 命令行 + MCP | 桌面 GUI | 桌面 GUI |
| 公众号日报 / 知识库 / MCP | ✅ | ❌ | ❌ |

想要双击就能用的图形界面，选它们；想让聊天记录变成能被脚本和 AI 调用的数据，选这里。
详见 README 的[对比表](../README.md#与同类工具怎么选)。

## 装不上 / 读不到数据时先跑什么？

1. `weflow-cli check --json`：看 `runtime` / `dependencies` / `coverage`（每库 `ready | missing_key | stale_key | incomplete_header | no_databases`）与 `wechatClient.compatibility.verdict`。
   需要按消息分片看可读性/条数/时间范围/解码异常时，加 `--deep`（`databaseStatus`，含 `shard_errors`）；也可以 `weflow-cli storage --db-status --json` 在磁盘盘点里附带同一份结果。只读，可能较慢。
2. 要把问题贴给 AI / Issue：用 `weflow-cli check --report`（已脱敏：不含路径、wxid、密钥）。
3. 对照 [docs/COMPATIBILITY.md](COMPATIBILITY.md) 看你的平台 × 微信版本是否有已验证记录；新版本可能改库结构，`newer-than-verified` 是警告不是承诺。
4. 消息库缺密钥且你配置了 `keyProviders`（默认关闭）：按 `check --json` 的 note 运行 `weflow-cli key-provider resolve --yes`（会先打印再确认；密钥不回显）；否则按 macOS/Linux/Windows 各自的取钥入口（见 [docs/SETUP.md](SETUP.md)）。

## 年度报告怎么生成、能不能直接分享？

推荐 `weflow-cli annual-report 2026 --report-format html --template rich --skip-ai --yes --output output/annual-report-2026.html`（纯本地；`--template rich` 带 6 套主题、隐私开关、故事/海报）。年度报告默认显示真实姓名（`--hide-names` 可隐藏）；**报告 HTML 含本地数据**，分享前请使用海报/截图并自行检查，不要把富交互报告当作匿名副本。字段口径、统计校验（`integrity`）、语音/文件/收藏/朋友圈扩展状态见 [docs/ANNUAL_REPORT.md](ANNUAL_REPORT.md)。
5. 本地 HTTP API / daemon 相关问题：`weflow-cli serve --dry-run --token <≥24字符>`、`weflow-cli daemon status --json`；MCP 配置问题用 `weflow-cli mcp-config`。
6. 给 Agent 的提示词示例见 [docs/prompts.md](prompts.md)。
