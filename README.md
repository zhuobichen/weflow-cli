<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.svg">
    <img src="./docs/assets/hero.svg" width="312" alt="weflow-cli">
  </picture>
  <h3>把公众号整理成一份日报，把微信里说过的话找回来。</h3>
  <p>在自己的电脑上读文章、做笔记、搜索聊天、导出记录。也能把这些能力接给 Agent。</p>
  <p><a href="#三分钟上手"><b>安装</b></a>　·　<a href="#能力一览">能力一览</a>　·　<a href="#把这段发给-agent两步接入">Agent / MCP</a>　·　<a href="#翻开这一年">年度报告</a>　·　<a href="#试读一份日报">试读日报</a>　·　<a href="./docs/README.md">文档</a>　·　<a href="./README.en.md">English</a></p>
</div>

## 把这段发给 Agent（两步接入）

把下面这段发给能在本机运行命令的 Agent（Claude Code / Codex / Cursor 等）：

```text
1. 检查本机 weflow-cli 是否已安装，缺少时运行 npm install -g weflow-cli 和 weflow-cli setup。
   运行 weflow-cli check --json，未就绪就告诉我下一步，先别读聊天。
2. 就绪后运行 weflow-cli mcp-config，按输出接入 MCP。先只列出可用工具，
   不读取聊天正文，不导出文件，不把本机标识、路径或配置发到外部。
```

内置助手有 43 个助手工具。MCP 接口共 47 个工具，两者有重叠。接入前请确认客户端会把哪些工具结果交给模型。

[Agent 指南](./docs/AGENT.md) · [SKILL.md](./skills/weflow-cli/SKILL.md) · [LLM 索引](./docs/llms.txt) · [Registry 清单](./server.json)

## 三分钟上手

处理自己的数据时，需要 **Node.js 22.13+、Python 3.10+** 和已登录本人微信的电脑。先看 [Windows、macOS、Linux 的实测范围](./docs/COMPATIBILITY.md)。

```bash
npm install -g weflow-cli
weflow-cli setup
weflow-cli check --json
```

`setup` 安装运行依赖。`check` 返回的 `success` 表示检查执行成功。请核对 `configuration.initialized`、`dependencies` 和 `nextSteps`，未就绪时按 [安装指南](./docs/SETUP.md) 排查。

**找一句原话**　先将「联系人A」替换成你要核对的会话，只读 5 条。第二条命令会在最近 30 天的可见会话中查找关键词。

```bash
weflow-cli messages "联系人A" -n 5 --json
weflow-cli search-messages -q "在船上" --since 30d
```

> 看结果时，先看覆盖范围。消息回执中的 `meta.coverage` 为 `partial` 或 `unverified` 时，不能凭空白结果断言「从没说过」。即使是 `complete`，也只针对本次查询范围，翻页还要看 `meta.pagination.mayHaveMore`。

## 能力一览

| 你想做什么 | 从这里开始 |
| --- | --- |
| 留下一份能在浏览器翻看的聊天记录 | `weflow-cli export "联系人A" html` |
| 从微信收藏里找文章 | `weflow-cli fav list -t article -k "关键词"` |
| 查看已建知识库中概念之间的联系 | `weflow-cli wiki graph --open` |
| 用自然语言提问，核对回答引用的原话 | [问答与证据](./docs/ASK_EVIDENCE_MAP.md) · [提示词示例](./docs/prompts.md) |
| 读公众号日报、划线和记笔记 | `weflow-cli daily --date YYYY-MM-DD --no-ai` · `weflow-cli daily-server --date YYYY-MM-DD --open` |
| 把查询结果交给脚本或其他应用 | [全部命令](./docs/COMMANDS.md) · [JSON 契约](./docs/DATA_CONTRACT.md) · [HTTP API](./docs/HTTP_API.md) |

## 翻开这一年

哪几个月聊得最多？哪一天最热闹？把一年的消息按时间展开，看看聊天、回复和阅读习惯怎样变化。

![年度报告「见字如面」封面。示例数据为 12 个有消息的日子和 162 条消息。](./docs/images/annual-letter.png)

```bash
weflow-cli annual-report 2026 --hide-names --skip-ai
```

默认的交互年报可以切换 **六套插画版式**。[下载示例 HTML](https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html) 后可在浏览器翻阅，也可以查看 [统计口径和模板选项](./docs/ANNUAL_REPORT.md)。

**分享前请检查画面。** `--hide-names` 控制姓名显示，原始 HTML 仍可含个人信息。建议只分享核对过的截图。

## 与同类工具怎么选

| 使用方式 | weflow-cli | 适合谁 |
| --- | --- | --- |
| 浏览器阅读 | 日报、导出网页、年度报告 | 喜欢直接翻阅的人 |
| 命令行与 JSON | 可组合的查询和导出命令 | 需要定期归档或处理数据的人 |
| MCP 接入 | ✅ 47 个工具 | 希望用自己的 Agent 查询的人 |

偏好双击启动的桌面应用，可以看看 [WeFlow](https://github.com/hicccc77/WeFlow) 和 [Moect](https://github.com/mofan6/Moect)。本项目与它们相互独立。已有项目集成可参考 [WeChatAgent](https://github.com/sourcepro5/WeChatAgent)、[she-love-me](https://github.com/863401402/she-love-me) 和 [wechat-bridge](https://github.com/zakir300408/wechat-bridge)。

## 边界与隐私

- 只在自己控制的设备上，处理本人账号中自己拥有或获明确授权的数据。请遵守当地法律和平台条款，留意第三方工具带来的账号风险。
- 本地优先，默认无内置遥测。公众号抓取、云端问答路由、模型和外部客户端可能传出请求、问题或相关内容。导出文件也请妥善保管。
- 可用 `readVisibility` 限制可见会话，默认关闭。MCP 和内置助手不提供发送工具。详见 [安全说明](./SECURITY.md)。

## 试读一份日报

![公众号日报阅读器实机截图。左边是文章和两处划线，右边是对应的原句与笔记。](./docs/images/daily-notes.png)

<sub>内置阅读页实机截图 · 文中公众号、文章、简报和笔记均为虚构示例。自定义阅读模板可能不同。</sub>

还记得那本书是在船上聊到的，却想不起书名？打开第一篇《给 AI 一本笔记，还是一座图书馆？》，选中「在船上」，点 **标记笔记**，写下你自己的线索。刷新页面，点右下角的笔记按钮，再读一次原句。

**只需 Python 3.10+ 和项目源码。** 不用登录微信、配置模型或安装 npm 包。

```bash
git clone --depth 1 https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
python examples/daily-reader.py
```

打开终端打印的本机地址。macOS 或 Linux 可将 `python` 换成 `python3`。按 Ctrl+C 结束后，演示目录和其中的笔记会被清理，浏览器可能仍保留阅读状态。

![日报列表实机截图。八篇示例文章分为五个主题，可以搜索来源、筛选未读和收藏。](./docs/images/daily-reader.png)

试着搜 **自然观察簿** 找到那棵银杏，或切到 **文学**，读一封秋天寄来的信。这里的收藏只属于日报，微信里的收藏用 `fav list` 查看。

**读自己的日报**　把两处 `YYYY-MM-DD` 换成同一个有文章的日期。先生成，再打开本地阅读器。

```bash
weflow-cli daily --date YYYY-MM-DD --no-ai
weflow-cli daily-server --date YYYY-MM-DD --open
```

`--no-ai` 关闭本次 AI 处理，获取文章或图片仍可能联网。示例中的简报是手写的。已有日报可以直接运行第二条命令。

## 文档

[文档总览](./docs/README.md) · [常见问题](./docs/FAQ.md) · [排障](./OPERATIONS.md) · [升级](./docs/UPGRADING.md) · [更新记录](./CHANGELOG.md) · [反馈问题](https://github.com/zhuobichen/weflow-cli/issues)

<details>
<summary>安装脚本、源码构建与集成开发</summary>

[macOS / Linux 安装脚本](./scripts/install.sh) 和 [Windows 安装脚本](./scripts/install.ps1) 均支持 `--dry-run` 预览。在源码根目录运行以下命令可构建和测试。

```bash
npm install
npm run build
npm test
python -m pytest test/
```

[架构](./ARCHITECTURE.md) · [集成指南](./docs/DOWNSTREAM.md) · [贡献指南](./CONTRIBUTING.md)

</details>

感谢 [SQLCipher](https://github.com/sqlcipher/sqlcipher)、[PyWxDump](https://github.com/xaoyaoo/PyWXDump)、[WeChatMsg](https://github.com/LC044/WeChatMsg)、[chatlog](https://github.com/sjzar/chatlog) 和每一位贡献者。

[MIT](./LICENSE) · 本项目与微信、腾讯无官方隶属关系。
