# weflow-cli 当前路线

> 本文件是维护路线，不是历史实现计划。当前事实以 `docs/PROJECT_STATE.md` 和代码为准。

> **路线类文档分工**（避免混淆）：本文件 = 当前路线与交接步骤；
> [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) = 近期可执行计划；
> [docs/ROADMAP.md](docs/ROADMAP.md) = 改进方向草案；
> [docs/archive/NEXT_ACTIONS.md](docs/archive/NEXT_ACTIONS.md) = 某阶段的行动建议（历史）。
> `docs/archive/DEEPSEEK_V4_FLASH施工文档.md` / `docs/archive/JEV应用施工文档.md` 是**历史施工稿**，仅作记录。

## 已完成基线

- CLI、源码构建、npm 入口和 stdio MCP Server 已建立。
- Windows 微信 4.x NT 数据查询、会话/联系人/消息读取和多格式导出可用。
- 自定义数据目录采用显式路径、跨磁盘搜索、深度结构搜索的分阶段发现。
- 日报支持来源筛选、来源类别优先、昨天缺失产物补齐和 `--no-ai`。
- 阅读器、收藏同步、Vault、WeRead、报告、待办和可选助手已接入。
- HTML 媒体匹配已优先使用稳定消息身份，无法可靠匹配时不猜测其他资源。
- 密钥、路径、助手白名单和云端 AI 的隐私边界已写入公开文档。

## 下一步优先级

1. 收集不同微信 4.x 版本的脱敏验证结果，保持初始化和分片数据库读取稳定。
2. 继续覆盖真实格式的图片、表情、卡片导出，但必须使用合成夹具或脱敏样本。
3. 保持日报来源配置、无 AI 模式和阅读器日期切换行为一致。
4. 加强 MCP 输入路径、助手路由和发送确认的回归测试。
5. 评估外部项目合作时，仅提供只读、最小化、可审计的接口。

## 每次改动的交接步骤

1. 阅读 `AGENTS.md`、`docs/PROJECT_STATE.md` 和 `docs/DECISIONS.md`。
2. 对照 `bin/weflow-cli.ts`、相关 service/script 和现有测试确认行为。
3. 修改代码后更新对应文档；安全、兼容性或数据流取舍追加决策记录。
4. 运行 `npm run build`、`npm test`、相关 Python 测试和 `git diff --check`。
5. 检查 diff 不含数据库、密钥、token、账号标识、聊天内容或本机私密路径。

## 暂不承诺

- 不承诺兼容所有微信版本、所有数据库变体或所有媒体格式。
- 不实现个人微信账号的远程静默操控、普通群聊自动入群或非官方协议绕过。
- 不把 AI 摘要、证据线索或图片识别结果当成法律结论或原始证据。
