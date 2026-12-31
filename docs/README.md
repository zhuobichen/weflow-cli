# weflow-cli 文档导航

不知道从哪看起？按**你想做的事**找下面对应的篇目。标 🧭 的是用户指南，标 🔧 的是维护者/深入参考——
入门只需要看 🧭。

## 🧭 我想上手 / 排障

| 我想… | 看哪篇 |
| --- | --- |
| 第一次用，不知道从哪开始 | [FAQ](./FAQ.md) → [OPERATIONS](../OPERATIONS.md) |
| 安装、取密钥、读库、日常操作 | [OPERATIONS](../OPERATIONS.md)（操作与排障手册） |
| 换一台电脑部署 | [SETUP](./SETUP.md) |
| 查某个命令怎么用 | [COMMANDS](./COMMANDS.md)（全部命令清单） |
| 在 macOS 上用 | [MACOS](./MACOS.md) |
| 在 Linux 上用 | [LINUX](./LINUX.md) · [English](./LINUX.en.md) |

## 🧭 我想用某个功能

| 我想… | 看哪篇 |
| --- | --- |
| 导出聊天记录 / 检索一句话 | [COMMANDS](./COMMANDS.md) · [OPERATIONS](../OPERATIONS.md) |
| 归档朋友圈、取图片/视频 | [SNS_GUIDE](./SNS_GUIDE.md) |
| 用 AI 助手（记忆/面板/场景/技能） | [AGENT](./AGENT.md) |
| 接进 Claude Code 等 MCP 客户端 | [MCP](./MCP.md) |
| 了解数据缓存与清理 | [CACHE](./CACHE.md) |
| 了解导出数据的字段契约 | [DATA_CONTRACT](./DATA_CONTRACT.md) · [SYNC_CONTRACT](./SYNC_CONTRACT.md) |

## 🔧 我想深入 / 贡献

| 我想… | 看哪篇 |
| --- | --- |
| 看懂架构与模块边界 | [ARCHITECTURE](../ARCHITECTURE.md) |
| 知道当前能做什么、不能做什么 | [PROJECT_STATE](./PROJECT_STATE.md) |
| 理解为什么这么设计 | [DECISIONS](./DECISIONS.md)（索引 + 活跃卷；历史卷 [D-001–D-100](./decisions/D-001-100.md) · [D-101–D-200](./decisions/D-101-200.md)）· [POSITIONING](./POSITIONING.md) |
| 给它加一个功能 | [EXTENDING](./EXTENDING.md) |
| 跑测试、了解环境纪律 | [TESTING](./TESTING.md) |
| 发布一个版本 | [RELEASING](./RELEASING.md) · [NPM-PUBLISH](./NPM-PUBLISH.md) |
| **给别人接入 / 升级** | [DOWNSTREAM](./DOWNSTREAM.md) · [EMBEDDING](./EMBEDDING.md) · [UPGRADING](./UPGRADING.md) |
| 安全与隐私边界 | [SECURITY](../SECURITY.md) |

## 说明

- 多数文档目前为简体中文；平台与部分专题有英文版（见各篇链接）。
- `PROJECT_STATE` 只保留“当前态”快照（≤350 行）；`DECISIONS` 按百位分卷（主文件留核心原则索引 + D-201 起活跃卷）；
  `CHANGELOG` 根目录只留 1.30.0 及以后；`OPERATIONS` 根页只做导航，分卷在 [docs/ops/](./ops/)；`AGENT_EXPERIMENTS` 只留结论速查表，过程在归档。
  归档历史见 [docs/archive/](./archive/)（含旧 CHANGELOG、`NEXT_ACTIONS.md`、JEV/DeepSeek 历史施工稿、Agent 实验过程）。
- 路线类文档都是**维护者向**，入门不必看：`plan.md`（当前路线）/ `IMPLEMENTATION_PLAN.md`（近期可执行计划）/
  `ROADMAP.md`（改进草案）；历史行动建议与施工稿已移入 [docs/archive/](./archive/)，旧链接已更新。
- **npm 发布包**只带用户文档、README 引用的图片与运行期资产（`scripts/`、`resources/`、`dist/`、`skills/`、`docs/llms.txt` 等）；
  标 🔧 的维护者长文（DECISIONS、TESTING、RELEASING、ROADMAP、ARCHIVE 等）与 `docs/decisions/` 仅仓库提供，链接在 GitHub 上有效（WP3 瘦身）。
- 回到项目门面：[README](../README.md) · [English](../README.en.md)。
