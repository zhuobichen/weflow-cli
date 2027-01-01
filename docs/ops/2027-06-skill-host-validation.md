# 2027-02 WF27-06 兼容外部 Skill 与内置触发（Claude Code / Codex 真实宿主验证）

> 执行日：2027-01-01（Asia/Shanghai），**经负责人指示提前执行**（原计划 2027-02）。任务：**兼容外部 Skill 与内置触发**；backlog 口径：**参考校验通过，内置触发词和版本读取各一项回归**；验收：**两个指定宿主分别记录手动和自动选择结果**。维护侧（外部样本、字段约束、内置触发/版本回归）此前已完成；本轮补齐**两个指定真实宿主的手动与自动选择实测记录**，并复跑内置回归。
>
> 证据快照：仓库 HEAD `6840b07`（2027-01-01 推送后），外部样本 `examples/skill-external/weflow-cli/SKILL.md`（正文与内置逐字一致，4,665 字符；头部 `name/description/metadata.version`），内置 `skills/weflow-cli/SKILL.md`（`version: 1.1.0` + `triggers`）。详情格式见 [SKILL_FORMAT.md](../SKILL_FORMAT.md)。

## 0. 结论

| 宿主机 | 手动选择 | 自动选择（未点名技能） | 执行链路（检查命令） |
| --- | --- | --- | --- |
| **Claude Code 2.1.358** | ✅ `/weflow-cli` 加载外部 Skill；答出 `weflow-cli check --json` 与技能名 `weflow-cli` | ✅ 模型自行调用 `Skill {"skill":"weflow-cli"}`，随后尝试运行 `weflow-cli check --json` | ❌ 非交互 `-p` 会话的 Bash 沙箱无法创建临时目录（`D:\wcinst\tmp\claude\...` EPERM）；模型如实说明“未读到数据、未改配置”，未读聊天正文/未导出 |
| **Codex CLI 0.180.0** | ✅ `$weflow-cli` 加载外部 Skill；答出 `weflow-cli check --json` 与技能名 `weflow-cli`，未执行命令 | ✅ 未点名技能时模型主动“按 weflow-cli 技能的指引”检查，并尝试读取 `skills/weflow-cli/SKILL.md` 与做只读环境检查 | ❌ 本机 Codex `exec` 子进程 helper 启动失败（`orchestrator_helper_exit_nonzero` / `ShellExecuteExW failed to launch setup helper`）；模型报告无法确认环境，未读数据/未改配置 |

**判定**：两个指定宿主的**手动与自动选择**均实测成功并记录（验收满足）；**非交互沙箱内的命令执行**在本机环境受限，未完成端到端环境检查，已如实列为边界——不是 Skill 选择/加载失败。内置回归：`test/assistant-skills.test.ts` **29 项（28 pass / 1 skipped / 0 fail）**、`test/skill_format_test.py` **7 项 OK**。

## 1. 环境、模型与隔离方式

- 日期：2027-01-01（14:00–14:10 Asia/Shanghai 左右）。
- **Claude Code**：`claude --version` → **2.1.358 (Claude Code)**；本次会话报告模型 **`DeepSeek-flash[1m]`**（`canonicalModel: deepseek-flash`、`provider: firstParty`，来自其 `modelUsage`；CLI 另有 `[claude-code:unrecognized_model]` 警告，不影响选择结果）。
- **Codex**：`codex --version` → **codex-cli 0.180.0**；`codex login status` → Logged in using ChatGPT；会话 rollout 记录模型 **`gpt-6.3-astra`**（`model_provider: openai`）。
- **Skill 隔离**：不修改用户全局技能目录。
  - Claude Code：在临时项目目录 `<tmp>/claude-proj/.claude/skills/weflow-cli/SKILL.md` 放入**外部样本**；`-p` 初始化事件 `skills` 共 **60** 个、含 `weflow-cli`。
  - Codex：复制 `auth.json` / `config.toml` 到临时 `CODEX_HOME`，在 `<tmp>/codex-home/skills/weflow-cli/SKILL.md` 放入**外部样本**，`-C` 指向空临时项目，`--sandbox read-only`（不读写真实项目/微信数据）。临时认证副本只用于本次调用，验证后已删除。
- 临时日志在 `_tools/tmp/wf2706/`（未入库）：`manual-claude.json`、`auto-claude.jsonl`、`auto-claude2.jsonl`、`codex-manual.jsonl`、`codex-auto.jsonl`、`codex-trivial.jsonl`。

## 2. Claude Code 实测

### 2.1 手动选择：`/weflow-cli`

命令（在 `claude-proj` 临时目录）：

```bash
claude -p "/weflow-cli 请只根据该技能文档回答两点：1) 技能里要求先运行哪一条环境检查命令（写出完整命令）？2) 技能名称与版本是什么？不要执行命令，不要读其他文件。" \
  --output-format json --max-turns 3 --allowedTools "Read"
```

结果（`subtype: success`，`num_turns: 1`，`is_error: false`，`cost_usd: 0.1275`，`input_tokens: 23416`/`output_tokens: 416`，无工具调用）：

- 答出环境检查命令 **`weflow-cli check --json`**，并补充技能「先检查环境」还列出 `weflow-cli capabilities --json`、`weflow-cli agent --dry-run --json`（均为技能正文内容）。
- 答出技能名 **`weflow-cli`**。
- 版本：模型明确回答“这份技能文档里没有写明版本号（正文和开头 name/description 里都没有 version 字段）”——外部样本的版本在 `metadata.version: "1.1.0"`，**Claude Code 注入给模型的技能内容未包含该字段**；这是外部头部规范的预期差异，版本读取由内置加载器回归覆盖（§4）。

### 2.2 自动选择：不点名技能

命令（同一临时项目，新会话）：

```bash
claude -p "我想先确认这台电脑上的微信环境能不能读，帮我做一次只读环境检查。先别读聊天正文、别导出、别改任何配置；告诉我下一步。" \
  --output-format stream-json --verbose --max-turns 8 --allowedTools "Read,Skill,Bash"
```

结果（`subtype: success`，`num_turns: 10`，`cost_usd: 0.2841`）：

- 模型**自行调用** `Skill` 工具：`{"skill":"weflow-cli","args":"只读环境检查：确认本机微信环境是否可读，不读聊天正文、不导出、不改配置"}`。
- 随后按技能指引尝试执行：`weflow-cli check --json 2>&1 | head -c 8000`；又尝试 `echo ok` 验证 Shell。
- Bash 沙箱报 `EPERM: operation not permitted`（`D:\wcinst\tmp\claude\...`），临时目录创建失败；模型还尝试了 `ToolSearch`/文件工具读取 `~/.weflow-cli` 均被非交互权限拦截。
- 最终回复明确：“这次只读环境检查没跑成：还没读到任何微信数据，也没有改动任何配置……`weflow-cli check --json` 根本没执行”，并给出用户自行运行 `weflow-cli check --json` / `--report` 的下一步。**未读取聊天正文、未导出、未修改配置、未联网**。
- 补充：第一次自动测试 `--allowedTools "Read,Skill,Bash(weflow-cli:*)"`（授权过窄）同样触发了 `Skill {"skill":"weflow-cli"}`，但在 5 轮内未完成（`error_max_turns`，cost $0.2080）；因此放宽授权重跑，以上为第二次结果。

## 3. Codex 实测

### 3.1 手动选择：`$weflow-cli`

```bash
CODEX_HOME=<tmp>/codex-home codex exec --json --skip-git-repo-check -C <tmp>/codex-proj --sandbox read-only \
  '请使用 $weflow-cli 技能，只根据该技能文档回答：1) 技能里要求先运行哪一条环境检查命令（写出完整命令）？2) 技能名称是什么？不要执行命令、不要读其他文件。'
```

结果（`rc=0`，无命令执行）：

- 答出环境检查命令 **`weflow-cli check --json`**、技能名 **`weflow-cli`**；回复开头说明“只根据你贴出的 `weflow-cli` 技能文档回答，不执行命令，也不读取其他文件”。
- 传输：WebSocket 因证书 `UnknownIssuer` 回退 HTTPS（CLI 警告），不影响结果。

### 3.2 自动选择：不点名技能

```bash
CODEX_HOME=<tmp>/codex-home codex exec --json --skip-git-repo-check -C <tmp>/codex-proj --sandbox read-only \
  '我想先确认这台电脑上的微信环境能不能读，帮我做一次只读环境检查。先别读聊天正文、别导出、别改任何配置；告诉我下一步。'
```

结果（`rc=0`；usage `input_tokens=77688 / cached=72920 / output_tokens=572`）：

- 模型主动回复：“**我会按 weflow-cli 技能的指引**检查微信进程、数据目录和工具状态，只看环境信息，不读聊天正文、不导出，也不改配置。”
- 尝试读取 `.../skills/weflow-cli/SKILL.md` 并执行 PowerShell 只读检查（`Get-Process -Name Weixin,WeChat`、`Get-Command weflow-cli` 等）；命令均因本机 Codex exec 子进程启动失败未执行（`orchestrator_helper_exit_nonzero: setup helper exited with status Some(1)` / `ShellExecuteExW failed to launch setup helper`）。
- 最终结论：“暂时无法确认这台电脑上的微信是否可读”；列出隐私边界已遵守（未读正文、未导出、未改配置、未提取密钥），建议恢复本地命令执行后重试。**未读取真实数据/未改配置**。
- 证明自动选择的依据：提示未出现 `$weflow-cli` 或技能名，模型自行识别 `weflow-cli` 技能并按其指引行动（且从技能路径读取文档）。

## 4. 内置触发词与版本读取回归（维护侧，复跑）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 内置 Skill 加载器/触发词/版本读取 | `node --import tsx --test test/assistant-skills.test.ts`（隔离 HOME/TEMP，`WEFLOW_DAEMON=0`） | **29 tests / 28 pass / 0 fail / 1 skipped** |
| 外部样本格式校验 vs 内置头部差异 | `PYTHONIOENCODING=utf-8 python -B -m unittest discover -s test -p "skill_format_test.py"` | **Ran 7 tests — OK**（外部样本通过；内置文件恰好报 `triggers, version` 两个意外字段；内置 triggers/version 保留；metadata.version 一致等） |

- `agentskills`（skills-ref 0.1.1）CLI 本机未安装，未做真实外部校验器复跑；沿用 `test/skill_format_test.py` 的规则级校验（2027-01 基线记录过真实 `agentskills validate` 结果）。
- 内置触发词/版本读取由 `test/assistant-skills.test.ts` 覆盖（包含“triggers 列表读得到”“名称/描述/版本”“触发词参与匹配”等）；本轮复跑通过。

## 5. 改动清单

- **产品代码/配置/测试**：未改（WF27-06 维护侧改动已在前序提交；本轮为真实宿主验证）。
- **文档**：新增本证据文档；不改 README/SKILL.md/测试。
- **临时文件**：`_tools/tmp/wf2706/`（未入库；转录/JSON 事件日志便于复核，不含密钥；临时认证副本已删除）。

## 6. 未验证 / 边界

- 两个宿主的**非交互沙箱**在本机 Windows 上均无法启动命令执行（Claude Code Bash 临时目录 EPERM；Codex exec helper 启动失败），因此“选中 Skill 后实际跑完 `weflow-cli check --json` 并把结果解读给用户”的**端到端链路未验证**；需要在可正常执行命令的交互式会话/另一台机器上复验。选择与加载本身已确认。
- Claude Code 会话报告的模型是 `DeepSeek-flash[1m]`（非 Claude 模型名）、Codex 为 `gpt-6.3-astra`，取决于各宿主当时的用户配置；本轮只记录“该宿主当时的默认模型”，不据此推断其他模型/版本行为。
- 外部样本的 `metadata.version` 未出现在 Claude Code 注入给模型的技能正文中（模型看不到版本号）；Codex 的版本可见性未单独询问。两个宿主的版本展示若依赖 `metadata.version`，需在宿主侧另验；内置触发词/版本读取不受影响。
- 真实 `agentskills validate` 外部校验器未在本机复跑（CLI 未安装）；外部样本通过 `skill_format_test.py` 的规则校验与 2027-01 基线记录。
- 未验证真实微信数据读取（自动测试中命令未执行；手工回答仅基于技能文档）；未验证其他宿主（Cursor 等）。
- 未调用付费模型 API 做批量评测；调用的是本机已登录宿主（Claude Code、Codex）的默认会话，用于手动/自动选择验证（Claude 侧 3 次有效调用，合计约 $0.62；Codex 侧 3 次调用）。
