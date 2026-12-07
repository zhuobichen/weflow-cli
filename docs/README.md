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
| 理解为什么这么设计 | [DECISIONS](./DECISIONS.md) · [POSITIONING](./POSITIONING.md) |
| 给它加一个功能 | [EXTENDING](./EXTENDING.md) |
| 跑测试、了解环境纪律 | [TESTING](./TESTING.md) |
| 发布一个版本 | [RELEASING](./RELEASING.md) · [NPM-PUBLISH](./NPM-PUBLISH.md) |
| **给别人接入 / 升级** | [DOWNSTREAM](./DOWNSTREAM.md) · [EMBEDDING](./EMBEDDING.md) · [UPGRADING](./UPGRADING.md) |
| 安全与隐私边界 | [SECURITY](../SECURITY.md) |

## 说明

- 多数文档目前为简体中文；平台与部分专题有英文版（见各篇链接）。
- `DECISIONS` / `AGENT_EXPERIMENTS` / `PROJECT_STATE` 等是追加型档案，篇幅较长，按需查阅，不必通读。
- 路线类文档有重叠，都是**维护者向**，入门不必看：`plan.md`（当前路线）/ `IMPLEMENTATION_PLAN.md`（近期可执行计划）/
  `ROADMAP.md`（改进草案）/ `NEXT_ACTIONS.md`（阶段行动建议）；`DEEPSEEK_V4_FLASH施工文档.md` / `JEV应用施工文档.md`
  是历史施工稿。它们被多处交叉引用，合并需谨慎（先改引用再动文件）。
- 回到项目门面：[README](../README.md) · [English](../README.en.md)。
