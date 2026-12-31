# weflow-cli 操作与排障手册

> 本页只做**入口与速查**；重内容按场景拆到 [docs/ops/](./docs/ops/)，避免单文件膨胀。
> 当前能力与限制以 [docs/PROJECT_STATE.md](./docs/PROJECT_STATE.md) 为准；决策理由见 [docs/DECISIONS.md](./docs/DECISIONS.md)。

## 先做这一步

卡住时先跑：

```powershell
weflow-cli check --report
```

它输出已判定、已脱敏的环境/版本/配置摘要，可直接整段贴给 AI 或 issue。JSON 机器入口用 `weflow-cli check --json`。

## 按场景找卷

| 场景 | 去哪里 |
| --- | --- |
| 取密钥 / 口令自助 / 环境与 venv / 初始化 / macOS 真机坑 / 重装升级微信 | [密钥、环境与初始化](./docs/ops/KEY_AND_INIT.md) |
| 会话与消息读取、聊天导出、媒体/表情/朋友圈、知识库与检索、评测台 | [数据读取、导出、媒体与知识库](./docs/ops/EXPORT_AND_VAULT.md) |
| 公众号日报、AI 摘要/分类、定时任务、阅读器、邮件 | [公众号日报与阅读器](./docs/ops/DAILY_READER.md) |
| 助手面板/通道/记忆/场景/技能、问答 `ask`、助手评测与 `rsi`、安全排查与维护验证 | [AI 助手、问答与维护验证](./docs/ops/ASSISTANT_MAINTENANCE.md) |
| 安装后首次检查、升级、平台支持 | [README](./README.md) · [SETUP](./docs/SETUP.md) · [LINUX](./docs/LINUX.md) · [MACOS](./docs/MACOS.md) |

## 常见问题速查

## 7. 常见问题

**卡住时先跑这一条：**

```powershell
weflow-cli check --report
```

它输出一段**已经判定过、且脱敏**的文本：环境（Node/Python/依赖）、微信客户端版本与数据目录是否和配置对得上、配置里有没有密钥，最后是**结论**——直接写“卡在哪一步、下一步做什么”（Python 不可用 / 缺 sqlcipher3 / 还没初始化 / 客户端没在跑 / 数据目录不是同一份）。

这段可以整段复制给 AI 或贴到 issue：用户名、wxid、密钥形态的字符串会被替换成 `<用户>` / `wxid_<已隐藏>` / `<密钥>`，聊天内容与密钥值从不进入这份报告。**比口头描述现象省事得多**——2026-10-18 之前同一个根因被报成了四种不同问题（issue #3 / #9 / #10 与一封邮件），就是因为现象描述里缺了这些事实。

| 现象 | 处理 |
| --- | --- |
| `Error: Cannot find module …\npm\node_modules\weflow-cli\cli.cjs` | 全局安装**残缺**（目录里只剩零散依赖，没有 `package.json`、没有 `cli.cjs`）。`npm ls -g weflow-cli` 显示版本号为空就是它。删掉 `%APPDATA%\npm\node_modules\weflow-cli`，再 `npm i -g weflow-cli@latest`。2026-10-19 在本机遇到过一次，重装即恢复 |
| 找不到数据目录 | 先 `init --path`，再 `--search-drives`，最后 `--full-scan`。 |
| `Python not found` | 安装 Python 并确保当前 PowerShell 能执行 `python --version`。 |
| 缺少 `sqlcipher3` 等依赖 | 用同一个 Python 执行 `python -m pip install -r requirements.txt`，再 `weflow-cli check`。 |
| `sessions` 显示"未找到会话"但微信里明明有聊天 | 先 `weflow-cli check --report` 看结论：这多半是读取那一步没成功，不是"没有会话"。 |
| `WCDB ... -1006` | 检查 NT 配置和数据库路径，不要只看 WCDB 降级信息；必要时刷新初始化。 |
| 日报缺昨天 | 无日期运行 `daily` 会检查并补齐昨天；补齐失败会停止今天，不覆盖失败状态。 |
| `daily --dry-run` 不识别 | 确认使用的是当前源码或最新发布包；当前源码支持该参数，旧 npm 包可能落后。 |
| 阅读器打不开 | 使用 `daily-server --date YYYY-MM-DD --open`，不要直接双击 `file://` 页面。 |
| 图片或表情串错 | 保留原始数据库和导出日志，反馈脱敏后的消息类型、版本和最小复现；不要提交真实媒体。 |

> 上面的命令示例是 **Windows（PowerShell）** 写法。macOS / Linux 上把
> `%APPDATA%
pm
ode_modules\weflow-cli` 换成 `$(npm root -g)/weflow-cli`，
> `python` 换成 `python3`（或用 venv 里的解释器）。macOS 专属的那几条见下一节。

### macOS 专属问题

见 [密钥、环境与初始化 § macOS：真机上踩过的这几条](./docs/ops/KEY_AND_INIT.md#macos真机上踩过的这几条)。

## 安全排查原则

不要在 Issue、PR、截图或共享日志中包含数据库、密钥、token、账号 ID、聊天正文或完整本地路径。公开报告只写操作系统、Node/Python 与客户端版本、脱敏后的错误码与最小复现；详见 [SECURITY.md](./SECURITY.md)。

## 维护验证

完整维护验证（build、测试、命令面检查、diff 检查）见 [AI 助手、问答与维护验证](./docs/ops/ASSISTANT_MAINTENANCE.md#9-维护验证) 与 [docs/TESTING.md](./docs/TESTING.md)。
