# Skill 头部格式与外部分发样本（2027-01 基线）

> 归档自 2027 年度执行包（2026-12-31，基线 `76dffbf`）的 Skill 校验结果。内置加载器与外部校验器对 frontmatter 的要求不同，**不要用外部样本直接覆盖内置文件**。

## 两套头部，一份正文

| | 内置 `skills/weflow-cli/SKILL.md` | 外部分发样本 `examples/skill-external/weflow-cli/SKILL.md` |
| --- | --- | --- |
| 顶层字段 | `name`、`description`、`version`、`triggers` | `name`、`description`、`metadata.version` |
| 谁读它 | 本仓库内置助手加载器：读 `triggers` 做匹配、读 `version` 显示版本（`test/assistant-skills.test.ts` 等钉住） | 按 [agentskills 规范](https://agentskills.io/specification) 解析的外部宿主 |
| `agentskills validate`（skills-ref 0.1.1） | **不通过**：`Unexpected fields in frontmatter: triggers, version`（部分客户端允许扩展字段，不能据此推断原文件在那些宿主全部不可用） | **通过** |
| Markdown 正文 | 原文 | 与内置文件**逐字一致**（4,665 字符） |

**迁移选择**：内置文件不动（改它会破坏内置触发词与版本读取；`skills/weflow-cli/SKILL.md` 同时被 `docs/llms.txt`、安装脚本与分发清单引用）。需要给外部宿主分发时用样本，或把触发场景写进 `description`、版本放进 `metadata.version`。两份头部的正文一致性、字段约束与 `metadata.version == 内置 version` 由 `test/skill_format_test.py` 守卫；样本目录的 `LICENSE`（MIT）与仓库根一致。

## 怎么复核

- 离线：`python -m pytest -q test/skill_format_test.py`（内置最小校验器，带正/反对照：外部样本通过、内置文件恰好报 `triggers, version` 两个意外字段）。
- 真实外部校验（需要联网装 [skills-ref 0.1.1](https://pypi.org/project/skills-ref/0.1.1/)）：`agentskills validate examples/skill-external/weflow-cli` 应通过；`agentskills validate skills/weflow-cli` 应报 `Unexpected fields in frontmatter: triggers, version` —— 这是预期，不是回归。
- 内置解析器对 `triggers` 的读取见 `test/assistant-skills.test.ts`（"triggers 列表读得到"、"triggers 也要参与匹配"）；内置助手加载器读的是 `skills/`，不读 `examples/`。

## 边界

- 本仓库没有把 `triggers`/`version` 迁出内置文件的计划；两套头部并存是兼容策略，不是"过渡到覆盖"。
- 外部样本的 `description` 已包含中英文触发场景（微信聊天记录 / 公众号日报 / 知识库 / 专题 / WeChat export）与"不用于发送消息"的边界，方便宿主在初始列表省略技能描述时仍能匹配（Codex CLI 0.176.0 起默认省略，见 2027 执行包）。首页仍需保留包含 `weflow-cli` 名称的显式任务示例（README 已满足）。
- 正文里的安全边界（MCP `readOnlyHint` 不代表不联网、出网路径清单、`--yes` 不是全局确认）对两种头部都适用，不要只裁剪其中一份的正文。
- 本文件是 2027-01 的归档；后续若外部规范或内置加载器变化，先改测试再改这里与样本。
