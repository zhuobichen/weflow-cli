<div align="center">

<h1>𝗪𝗲𝗙𝗹𝗼𝘄 𝗖𝗟𝗜 <img src="./logo.png" width="280" valign="middle" alt="weflow-cli logo" /></h1>

**简体中文** · [English](./README.en.md)

</div>

**把微信变成你的本地第二大脑。** 聊天记录、公众号、收藏、知识库四件事，全部在本机完成——不登录你的账号，也不上传聊天内容。

**[三分钟上手](#三分钟上手)** · **[能力一览](#它替你做什么)** · **[文档](#文档)** · **[更新记录](./CHANGELOG.md)** · **[反馈问题](https://github.com/zhuobichen/weflow-cli/issues)** · **[与同类怎么选](#与同类工具怎么选)**

[![npm](https://img.shields.io/npm/v/weflow-cli?style=flat-square)](https://www.npmjs.com/package/weflow-cli)
[![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-339933?style=flat-square)](https://nodejs.org/)
[![WeChat](https://img.shields.io/badge/WeChat-4.1.15.56%20tested-07C160?style=flat-square&logo=wechat&logoColor=white)](./docs/PROJECT_STATE.md)
[![Local-first](https://img.shields.io/badge/local--first-zero%20telemetry-8A2BE2?style=flat-square)](./SECURITY.md)
[![License](https://img.shields.io/badge/License-MIT-f4b400?style=flat-square)](./LICENSE)

---

## 它替你做什么

微信只让你在客户端里翻。weflow-cli 把这些数据交回你手里，并且**回答微信自己答不上来的问题**。

| 你想做的事 | 命令 |
| --- | --- |
| 导出聊天记录（HTML / Markdown / JSON / TXT / Excel） | `weflow-cli export "联系人" html` |
| 查某人某段时间说了什么 | `weflow-cli messages "联系人" -n 20` |
| 找一句话在哪说的（可限时间/群聊） | `weflow-cli search-messages -q "关键词" --since 30d` |
| 谁在等我回话 | `weflow-cli awaiting --dry-run` |
| 我答应过谁什么，后来做了没有 | `weflow-cli promises --days 180` |
| 和谁的关系在变淡 | `weflow-cli bonds` |
| 那几年的今天我们在聊什么 | `weflow-cli today --years 1,3,5` |
| 我和他共同在哪些群、谁能引荐 | `weflow-cli network --with "联系人A"` · `--intro "联系人A"` |
| 某个号的观点怎么变的 | `weflow-cli timeline --source "某号"` |
| 公众号日报 + AI 摘要分类（可邮件推送） | `weflow-cli daily --date YYYY-MM-DD` |
| 本地日报阅读器 | `weflow-cli daily-server` |
| 微信收藏检索 | `weflow-cli fav list -t article -k 关键词` |
| 知识库语义检索 / RAG 问答 | `weflow-cli search "问题"` · `weflow-cli chat "问题"` |
| 概念图谱（3D / 2D，双击即开） | `weflow-cli wiki graph --open` · `--flat` |
| 用自然语言问，每条结论挂原话 | `weflow-cli ask "上个月我答应过谁什么"` |
| 接进 Claude Code 等 MCP 客户端 | `weflow-cli mcp-config` |

`ask` 是这些命令的问答外壳：路由 → 取证据 → 判定 → 组句 → 校验。**判不了就写「看不清」**，没实现的路由直接说没实现，不凑答案。默认档位只有你的问题会出网（用于选路由），判定与组句都在本机；`--profile offline` 连问题也不出去。

## 三分钟上手

需要 Node.js 22.13+、Python 3.10+，以及一台已登录微信的电脑。

```powershell
npm install -g weflow-cli
weflow-cli setup        # 建自管 venv 并装 Python 依赖
weflow-cli init         # 关掉微信后运行，按提示重新登录
weflow-cli check        # 体检：依赖、目录、能读几个库
```

`check` 能列出会话就说明真的读到了。想先看一眼再动手：

```powershell
weflow-cli check --report     # 脱敏结论，可直接贴给别人看
weflow-cli sessions
```

安装细节与常见拦截（PowerShell 执行策略、数据目录不在默认位置、Linux 多一步登录授权）见 **[操作与排障手册](./OPERATIONS.md)**；跨电脑部署见 **[部署指南](./docs/SETUP.md)**。

## 与同类工具怎么选

| | weflow-cli | [Moect](https://github.com/mofan6/Moect) | [WeFlow](https://weflow.top) |
| --- | --- | --- | --- |
| 形态 | 命令行 + MCP | 桌面 GUI | 桌面 GUI |
| 聊天记录导出 | ✅ HTML/MD/JSON/TXT/Excel | ✅ 七种格式 | ✅ 多种格式 |
| 公众号日报（抓取＋AI 摘要＋邮件） | ✅ | ❌ | ❌ |
| 个人知识库 / 语义检索 / 概念图谱 | ✅ | ❌ | ❌ |
| MCP / 给 AI 编辑器的工具接口 | ✅ 39 个工具 | ❌ | ❌ |
| 自然语言问答（结果挂证据） | ✅ | ❌ | ❌ |
| Windows | ✅ | ✅ | ✅ |
| Linux | ✅ 已验证 | ❌ | ✅ |
| macOS | ✅ 可用 | ✅ | ⚠️ 需 sudo（见下） |
| 图形界面 | ❌ | ✅ | ✅ |
| 许可证 | MIT | GPL-3.0 | 未标注 |

**一条线分清**：想要**双击就能用的图形界面**，选 Moect / WeFlow；想让聊天记录**变成能被脚本和 AI 调用的数据**，选 weflow-cli。我们不做 GUI，把力气花在了导出格式的可用性、公众号日报、知识库和 39 个工具接口上。

## 平台与验证状态

| 平台 | 已验证的微信版本 | 验证到哪一步 |
| --- | --- | --- |
| Windows 10/11 x64 | **4.1.15.56** | 读库、导出、日报、收藏、朋友圈、MCP 全部实跑 |
| Linux（Ubuntu 24.04） | **4.1.13.26** | `capture-passphrase` → 21 个库中 20 个通过校验 → 会话/消息/日报实跑 |
| macOS（Ventura 13.7.8） | **4.2.1** | 数据目录/账号/版本探测、V2 图片解密、**读库**（`dbkey --scan-macos --save` 拿到 20/21 个库的密钥，`sessions`/`messages` 读到真实数据）都已实跑 |

**没有验证过的**：其他 Linux 发行版（Debian/Fedora/Arch 未实测）、Windows ARM、Windows 上的微信 4.2+。这些环境不保证可用——先跑 `weflow-cli check`，它会报出卡在哪一步。

macOS 详见 [docs/MACOS.md](./docs/MACOS.md)，Linux 详见 [docs/LINUX.md](./docs/LINUX.md) 与 [English](./docs/LINUX.en.md)。

## 边界与隐私

- **本地优先**：默认在本机处理数据，不内置遥测。只有你显式启用的功能会联网——公众号抓取、微信读书同步、你配置的云端 AI、可选的 Bot 通道。**数据库本身从不作为整体上传。**
- **只读打开**：数据库一律只读，不会在微信的库旁留下文件。读库、查询、导出、日报都不需要管理员权限；只有 Linux 上「捕获口令」那一步会请求一次 `sudo`，可用 `--no-sudo` 禁掉。
- **合法使用**：仅限**你自己拥有并登录的微信账号**、在你自己控制的设备上、处理你本人拥有或明确获授权访问的数据。未经他人明确同意，不得用它监控配偶、员工或任何第三方，也不得部署到他人设备或远程静默运行。请同时留意微信服务条款、账号风控与当地法律——第三方工具可能触发账号限制。本项目不构成法律意见。

完整的安全边界（密钥加密、独立密钥缓存、可选明文缓存之间的差别）见 **[SECURITY.md](./SECURITY.md)**。

## 效果一览

**微信收藏检索**（读本地 `favorite.db`，支持类型过滤与关键词搜索）：

```text
$ weflow-cli fav list -n 3

收藏列表 (共 1042 条, 显示 3 条):
[2026/8/21 19:42:42] [文章] "豆包型人格"爆火，可千万别学
    来源: 中国研究生
```

**一次问答，四个环节都在本机**（`ask` 的判定与组句不出网）：

```text
$ weflow-cli ask "上个月我答应过谁什么"
```

它只做一件事：**把已经查得到的东西，整理成你能核对的一段话**。

## 文档

| 想知道什么 | 去哪看 |
| --- | --- |
| 全部命令清单 | [docs/COMMANDS.md](./docs/COMMANDS.md) |
| 常见问题（导出、4.x 能不能读、要不要 root） | [docs/FAQ.md](./docs/FAQ.md) |
| 安装、排障、日常操作 | [OPERATIONS.md](./OPERATIONS.md) |
| 跨电脑部署 | [docs/SETUP.md](./docs/SETUP.md) |
| AI 助手（记忆、工具、面板、场景、技能） | [docs/AGENT.md](./docs/AGENT.md) |
| MCP 集成（32 个工具、权限边界） | [docs/MCP.md](./docs/MCP.md) |
| 架构与模块边界 | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| 设计取舍（为什么这么做） | [docs/DECISIONS.md](./docs/DECISIONS.md) |
| 项目当前能力与限制 | [docs/PROJECT_STATE.md](./docs/PROJECT_STATE.md) |
| 安全与隐私 | [SECURITY.md](./SECURITY.md) |
| 怎么给它加功能 | [docs/EXTENDING.md](./docs/EXTENDING.md) |

AI 成本：日报只有「AI」「学术」两类会送模型生成摘要，其余只打标签；每期日报结尾会写明这一期花了多少（token 数与决策模型费用）。

## 从源码运行

```powershell
git clone https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
npm install
npm run build
npm run dev -- check
```

跑测试：`npm test`（TypeScript）与 `python -m pytest test/`（Python）。贡献前请读 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 致谢

感谢以下开源项目与社区的工作：[sqlcipher](https://github.com/sqlcipher/sqlcipher)、[pywxdump](https://github.com/xaoyaoo/PyWXDump)、[WeChatMsg](https://github.com/LC044/WeChatMsg)、[chatlog](https://github.com/sjzar/chatlog)，以及所有提交过 Issue 与 PR 的人。

> *今人不见古时月，今月曾经照古人*
>
> 夫天地者，万物之逆旅也；光阴者，百代之过客也。

## 许可证

[MIT](./LICENSE)。本项目与微信、腾讯及相关项目不存在官方隶属关系。