# 命令参考

完整命令表。**这一页是索引，不是手册**：参数、边界和排障步骤在 [OPERATIONS.md](../OPERATIONS.md)，
每条命令也可以直接 `weflow-cli <命令> --help`。

> 新用户先看 README 的「三步」示例（就绪 → 最小读取 → 完整/缺片回执）；
> `weflow-cli --help` 首屏也按「首次连接 / 查询与导出 / 知识与问答」给入口，
> `Commands:` 段与这里仍是全部命令。

> 从 [README](../README.md) 搬过来的——README 只留「最常做的十几件事」，
> 完整清单放这里，免得首屏被 70 行表格淹掉。

## 环境与配置

| 目标 | 命令 |
| --- | --- |
| 检查环境与配置 | `weflow-cli check` · `check --deep --json`（额外只读扫描消息分片：每片状态/条数/时间范围/解码异常/shard_errors）· `check --report`（脱敏结论）· `weflow-cli config show` |
| 一条命令装 Python 依赖 | `weflow-cli setup`（建自管的 `~/.weflow-cli/venv`） |
| 初始化或手动指定路径 | `weflow-cli init [--path <目录>]` |
| 版本与能力清单 | `weflow-cli capabilities --json` |
| 本地 HTTP API | `weflow-cli serve --token <至少24字符>`（只读 `/api/v1`：health / sessions / messages / search / events(SSE)；默认 127.0.0.1:8791；只绑回环；`--dry-run` 预览；详见 docs/HTTP_API.md） |
| 机器输出格式 | 任意命令加 `--format json`（等价于 `--json`）或设 `WEFLOW_OUTPUT_FORMAT=json`；`--format text` 覆盖回文本；默认仍是人类文本，`yaml` 暂未支持 |

## 聊天记录

| 目标 | 命令 |
| --- | --- |
| 浏览 | `weflow-cli sessions` · `messages <联系人>` · `contacts` |
| 新消息 | `weflow-cli new-messages --since 1h --json`（跨会话；带 cursor；`--watch` 轮询；`--talker` 限定会话；`--json` 下 watch 输出 JSONL） |
| 取钥 provider（默认关闭） | `weflow-cli key-provider status`（列出 `keyProviders`，不执行/不回显 command/args）· `key-provider resolve [--dry-run] --yes`（显式运行 provider 链并加密写入 ntKey/ntSalt，输出不含密钥）· 协议见 docs/NT_DATABASES.md |
| 本地 daemon | `weflow-cli daemon start` · `daemon status` · `daemon stop`（常驻 Python 进程复用模块/媒体索引缓存；只执行白名单只读脚本 `read_image.py`；状态文件 `~/.weflow-cli/daemon.json` 0600；`WEFLOW_DAEMON=0` 关闭；MCP 启动默认后台预热） |
| 补充索引（FTS5） | `weflow-cli index status` · `index build [--force]` · `index clear`（覆盖微信 FTS 漏掉的纯媒体/文件消息；按分片 mtime/size/WAL 增量并清理消失分片；ASCII 词按前缀匹配、中文按 bigram/unigram；索引在 `~/.weflow-cli/search-index.db`，权限 0600，`WEFLOW_INDEX_DIR` 可改目录） |
| 导出 | `weflow-cli export <联系人> <json\|txt\|html\|excel\|markdown\|csv\|jsonl>` · `--media` 一并落盘图片/文档/语音原音频（SILK→WAV）到 `<会话>_assets` · **jsonl** 支持 `--incremental`（检查点）、`--resume`（续传，校验 sha256/from/to）、`--append`、`--retry-media`（用媒体清单补已有行） |
| 联系人导出 | `weflow-cli contacts --export csv\|md\|json --out <目录>`（产物不含 wxid） |
| 同步检查点 | `weflow-cli sync run <联系人> --since <日期>` · `sync status` · `sync verify` · `sync cursor-probe`（离稳定增量游标还差什么） |
| 媒体精确定位 | `weflow-cli media --md5 <前缀>` · `--type image\|file\|video`（读 `hardlink.db`，md5 直接对到本地路径，不扫目录） |
| 媒体缓存解密导出 | `weflow-cli media-export [--since YYYY-MM] [--until YYYY-MM]`（解 `msg/attach` 的 .dat 图、复制视频）· `--talker <会话>` 只导一个会话的残留图片（聊天已删、缓存还在时找回；此模式只导图） |
| 磁盘占用盘点 | `weflow-cli storage`（按类别统计微信数据目录占用，只读不写不联网；默认只 stat，`--top` 反查名字时只读开库）· `--top N` 列图片缓存最大的 N 个会话 · `--save <快照>` 存盘点 · `--diff <旧快照>` 看增量 · `--db-status` 额外输出消息分片深度状态（`databaseStatus`） |
| 缓存清理（可逆） | `weflow-cli storage --clean-plan`（只预览：`cache/` 下超过 `--older-than` 天的文件，默认 30 天）· `--clean-execute --yes`（移入 `~/.weflow-cli/quarantine/<id>/`，可还原）· `--include-attach` 才纳入 `msg/attach` 的 `_t.dat` · `--list` 列隔离区 · `--restore <id\|latest>` 还原 · 永不碰 `db_storage`/`*.db` |
| 联系人头像 | `weflow-cli avatar <联系人>` · `avatar --list` · `avatar --all`（读 `head_image.db`，头像本体在库里，清理缓存不丢） |
| 建补充索引（覆盖纯媒体/文件，检索到 100%）| `weflow-cli search-messages --build-index` · `--index-status` |
| 关键词检索（含前一行建的索引）| `weflow-cli search-messages -q "关键词" [--since 30d] [--scope chatroom] [--talker "群名"] [--with-text] [--with-media] [--expand-forward]`（纯本地，不出网） |
| 总结与报告 | `weflow-cli report` · `annual-report [year] [--template classic\|minimal\|dark\|warm-editorial\|swiss-mono\|linear-bento\|precision-data\|song-block\|tanaka\|rich] [--share] [--report-format html\|json] [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--tz +08:00] [--chat 联系人] [--top 15] [--hide-names] [--no-word-cloud] [--no-ad-filter] [--stats-json 文件]`（`rich` = 章节叙事版式 + 6 主题；HTML 默认显示姓名、`--hide-names` 隐藏、可离线、含完整性校验；`--json` = 结构化统计；JSON 纯本地、不调用 AI；详见 docs/ANNUAL_REPORT.md） · `todos` |

## 关系与回顾（只读本地库，不联网、不调模型）

| 目标 | 命令 |
| --- | --- |
| 谁在等我回话 | `weflow-cli awaiting --dry-run` · `awaiting --yes` |
| 帮我起草回复（默认只出文字） | `weflow-cli draft <联系人> --dry-run` · `--yes`（**只有** `--pick N --send --yes` 会真的替你发出去；两步缺一不可） |
| 关系温度 | `weflow-cli bonds`（谁在冷却、谁在变热、谁只有微信这一条线） |
| 我说过要给谁做什么 | `weflow-cli promises --days 180`（带回原话与后续证据，规则判定） |
| 聊天里的生意线索 | `weflow-cli leads --days 60 --min-score 4`（报价/采购/合作/需求信号，带原话与「我回过没有」） |
| 那年今日 | `weflow-cli today --years 1,3,5` |
| 人脉图谱 | `weflow-cli network --groups` · `--with <名字>`（共同群）· `--intro <名字>`（谁能引荐） |
| 某号观点演变 | `weflow-cli timeline --list` · `--source <公众号名>` |
| 关系网络时间重放 | `weflow-cli replay`（按月展开，可播放的单文件 HTML；看哪条边断了，不只是图变大） |
| 红包与转账流水 | `weflow-cli ledger --days 365`（读 `general.db`；红包表无时间/金额列，只给先后与原始状态，不翻译语义） |
| 内容类型汇总 | `weflow-cli extras money`（转账/红包：收付几笔、给了谁）· `extras mini`（小程序分享）· `extras files`（文件/聊天记录卡片）；均 `--days N --json`，只读本地 |
| 本机判断层 | `weflow-cli decide --request <file> --dry-run` · `--yes` |

## 专题空间

| 目标 | 命令 |
| --- | --- |
| 建一个专题 | `weflow-cli topic create "数学建模竞赛" --keywords 数学建模,校赛 --talkers 队友A,建模群` |
| 看所有专题 | `weflow-cli topic list` |
| 汇集一次（增量；看过的、dismiss 过的不再收） | `weflow-cli topic scan` · `topic scan "数学建模竞赛"` |
| 看专题内容 / 只看自上次查看以来的新增 | `weflow-cli topic show "数学建模竞赛"` · `topic show "数学建模竞赛" --new`（看完标已读） |
| 纠正错误归类 | `weflow-cli topic dismiss "数学建模竞赛" 3`（序号或 key） |
| 暂停 / 恢复 / 归档 / 删除 | `weflow-cli topic status "数学建模竞赛" paused` · `topic delete "数学建模竞赛" --yes` |

## 公众号与阅读

| 目标 | 命令 |
| --- | --- |
| 日报与阅读器 | `weflow-cli daily` · `daily-server` · `review` |
| 只看不调模型 | `weflow-cli daily --no-ai` |
| 朋友圈缓存 | `weflow-cli sns timeline` · `sns users` · `sns stats` · `sns comments` |
| 朋友圈归档导出 | `weflow-cli sns export -o <目录>`（index.html / posts.json / posts.csv / posts.md）· `--media` 把图片视频落盘（特征匹配，未定位的如实计数） |
| 微信读书 | `weflow-cli weread shelf` · `notes` · `search` · `stats`（key 从 https://weread.qq.com/r/weread-skills 拿） |
| 微信收藏 | `weflow-cli fav list` · `fav export markdown\|json\|csv` · `fav set-key` |

## 知识库与 AI

| 目标 | 命令 |
| --- | --- |
| 知识库 | `weflow-cli vault` · `wiki` · `search <query>` · `chat`（语义检索需先 `config set dashscopeApiKey`；`search --phrase <词> --line all` 连语音转写一起搜） |
| 概念图谱 | `weflow-cli wiki graph --open`（3D）· `--flat`（2D）· `--min-degree N` · `--line wiki\|chat` |
| 项目模块依赖图谱 | `weflow-cli project-graph --open`（扫 src/bin/scripts 的 import，生成交互 HTML；只读源码）· **Agent 维护用** `--impact <模块>`（改前查传递影响面）· `--deps <模块>`（直接依赖/被依赖）· `--summary`（结构概览）· `--json` |
| 第二大脑助手 | `weflow-cli assistant start` · `status` · `log` · `stop` |
| 终端里跟助手对话 | `weflow-cli agent "…"`（一次性）· `agent`（交互）· `--json --trace` · `--dry-run`（与微信共享记忆/场景，配额按进程独立；不需登录微信） |
| 本机面板 | `weflow-cli panel`（悬浮窗；`--status` 只看状态，`--ask "…"` 在命令行里问） |
| AI 编辑器集成 | `weflow-cli mcp-config` |
| 启动 MCP Server（等价 `weflow-mcp`） | `weflow-cli mcp`（`--http --token=<随机串>` 走本机 HTTP） |
| 助手评测 | `weflow-cli assistant eval --repeats N --json` |

## QQ 聊天导入

```powershell
weflow-cli import qchat <qchat导出>
weflow-cli import list
weflow-cli import show <会话>
```

之后 `chat-notes --source qq` 产知识卡、`search-index --include-imports` 进搜索。

## 看某个命令的完整参数

```powershell
weflow-cli export --help
weflow-cli daily --help
```