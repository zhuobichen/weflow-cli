# Agent 实验记录

本文件记录**对 Agent 做的对照实验**——不是"我改了什么"（那是 `AGENT_ITERATIONS.md`），
也不是"决策是什么"（那是 `DECISIONS.md`），而是**为了验证某个假设而做的可复现实验**：
同样环境、同样任务、不同配置，比较成功率 / 成本 / 速度，用数据决定要不要改产品。

**实验文档不可或缺**：没有它，任何"我觉得这样更好"都无法复核，下次又会凭感觉重做一遍。

## 实验条目模板（每条实验照此写）

```
## EXP-NNN · 实验标题（日期）
- **假设**：一句话说清要验证什么，以及你预期哪个方案更好
- **变量**：只改一个东西（其余完全相同——模型、温度、任务集、环境）
- **对照组**：A（现状）/ B（新方案）/ C（…），每组怎么配
- **任务集**：列出固定任务（可引用 test/eval 的固定用例 id），说明为什么选它们
- **指标**：
  - 成功率：什么算成功（必须有客观判据，不能"看起来对"）
  - 成本：输入/输出 tokens、LLM 调用次数、Jev 调用次数
  - 速度：端到端耗时（p50/p95）
- **控制**：怎么保证"同样环境"——温度固定、记忆清空、无窗口、同一账号数据
- **结果**：表格（每组 × 每指标），原始数据在 `docs/experiments/EXP-NNN-*.json`
- **结论**：假设成立吗？采用/不采用，理由
- **复现**：一条命令或脚本入口
```

## 实验列表

| 编号 | 标题 | 日期 | 结论摘要 |
|---|---|---|---|
| EXP-001 | Jev 预派发工具 vs 现状建议 vs 无 Jev：成功率/成本/速度 | 2026-11-27 | 结论：A(Jev on) 慢 12 倍且成功率未更高，根因是 Jev 端点 502（非架构） |
| EXP-002 | 工具描述信息密度（schema/样本值/语义）对工具选择的影响 | 2026-11-29 | 结论：整体 +2.8pp 但分裂——样本值救了概念检索(0→3)，信息过载害了聊天查询(3→0) |
| EXP-003 | RSI 闭环：教师模型读报告→改 harness→复测，能否提升分数 | 2026-11-29 | 结论：RSI 指路准确、发现 oracle bug；但温度 0.4 随机性淹没单次改动效果，总分不变 |
| EXP-004 | 落地验证：把"已证明有效"的改动放进产品代码 | 2026-11-30 | 结论：多用例×repeats=3 口径下分数未提升（0.8889→0.8889），description 因果未复现；撤回未证实改动，只保留 allowEmpty 判据修复；无回归 |
| EXP-005 | "百分百正确控制"：外部技术线对照 + 判据确定性诊断 | 2026-11-30 | 结论：当前判据用正则匹配自由文本，**既不完备也不健全**（诚实答复被判红、编造答复被判绿）；这是 100% 的真正障碍，不是模型/守卫/温度 |
| EXP-006 | 换模型对照：qwen-flash vs qwen-plus，两轮同批次 | 2026-11-30 | 结论：两轮结果反转、无稳定提升；但发现局部稳定差异，且 2 个硬骨头用例 4/4 诚实答复全被判红——再次证明障碍在判据 |

---

## EXP-001 · Jev 预派发工具 vs 现状建议 vs 无 Jev（2026-11-27）

**背景**：用户提出一个架构想法——让 Jev 直接返回该用的工具，harness 派发工具后：
若工具返回的信息已足够回答问题，**就不再把工具列表注入模型**（模型只能基于已取到的
数据作答）；不够时再补工具、这时才注入工具列表继续。对比"去掉 Jev 由模型自己判断"，
看成功率、成本、速度差多少。

**要澄清的设计约束**（来自既有决策，写实验前必须记住）：
- Jev 是 systemone 判断协议，**只返回工具概率，不抽参数、不生成文本**（D-191）。
  所以"Jev 直接派发"只能对**参数可确定**的工具做（词法抽参，如 get_messages 人名+时间；
  或零参数工具如 get_stats）——否则参数从哪来无解。
- 现状已有"Jev 建议 + tool_choice 精确指定概率最高工具"（D-212），那已经是"半预派发"：
  调工具的是模型，只是被强制指定了哪个。D-215 试过全局 `required`+answer_directly 逃生舱，
  失败（模型疯狂调工具不收尾），已回退——本实验不再重复那条死路。

**假设**（待实验验证）：
- H1：预派发（harness 执行工具、信息够时不给模型工具列表）会**降低**模型往返次数与工具误选率，
  因为绕开了"模型决定调不调/调哪个"这个高失败环节。
- H2：它的代价是 Jev 判断错误时浪费一次派发（但 Jev 只给概率，错判成本低于模型乱调）。
- H3：无 Jev 纯模型判断在词法路由兜底下，高频问法不输，但边缘问法成功率下降。

**变量**：工具选择模式（A/B/C），其余固定。

**对照组**：
- A = 现状：Jev 建议注入 + 模型自主调（tool_choice auto）；默认配置
- B = 无 Jev：`assistantJevDoubleCheck=off`，词法路由兜底 + 模型自主调
- C = Jev 预派发：Jev 建议 + harness 词法抽参直接派发 + 信息够时不给工具列表（tool_choice none）

**任务集**：从 `battery-onebyone`（10 条真实场景）+ `battery-adversarial`（9 条对抗）取固定集，
每组跑同样 N 条；用 `--repeats` 多次取平均（模型有随机性）。

**指标**：
- 成功率：答复命中客观判据（must/forbid），与现有 battery 脚本一致
- 成本：每轮 LLM 的 prompt_tokens/completion_tokens（审计 `CLOUD_USAGE`）+ Jev 调用次数
- 速度：端到端 ms（p50/p95）

**控制**：温度 0.4（线上默认）或 0（可复现，二选一写明）、每轮清空记忆、无 GUI 窗口、
同一账号同一数据源、每组之间恢复配置。

**状态**：A/B 两组已跑（2026-11-27），C 组设计完成但因前置条件未实现（见下）。

### 实测结果（2026-11-27，qwen-flash，温度 0，无窗口，同一账号数据）

| 组 | 配置 | 任务数 | 成功率 | p50 耗时 |
|---|---|---|---|---|
| A | Jev on（现状建议注入） | 10 | **7/10** | **63.9 秒** |
| B | Jev off（词法路由兜底 + 模型自主） | 20（2 repeats×10） | **17/20 = 8.5/10** | **5.3 秒** |

原始数据：`_tools/tmp/exp001-A.json` / `exp001-B.json`（本地临时，不入仓）；runner 在
`_tools/wx-mirror/exp-runner.mjs`（不入仓，可按需重建）。

### 关键发现：A 组慢 12 倍的根因是 Jev 端点，不是架构

审计日志显示 A 组每次 `JEV_MULTI on none model=?`——**Jev 返回空建议、模型字段丢失**，
且相邻两次 JEV_MULTI 间隔固定 **~64 秒**（13:02:38 → 13:03:42 → 13:04:46…），
而 JEV 之后 2-4 秒就完成 LLM 调用。结论：
- 那 60 秒是 **Jev 判断层调用的超时/重试**，不是 LLM、不是工具执行；
- `model=?` + `none` 说明 Jev 端点（302 中转 `/typesafeai/v1`，见 AGENTS.md）此刻**不可达或返回异常**，
  代码按设计静默降级（"判断失败不影响对话"），但代价是每次多等 60 秒。

所以"Jev vs 无 Jev 的速度差"这个测量结果，**反映的是当前 Jev 端点故障，不是 Jev 架构的理论速度**。

**阳性对照（2026-11-27）**：直连 Jev 端点 `https://api.302ai.cn/typesafeai/v1/systemone`
（用 `buildMultiRequest` 生成的真实请求 + typesafeApiKey），**30.9 秒后返回 HTTP 502 Bad Gateway**。
这坐实了"端点故障→静默降级→每次多等 60 秒"的链条，不是我们臆测。
要测架构本身的差异，得先用可用的 Jev 端点重跑 A 组（待办）。

### 成本指标：本次无效（记录为方法缺陷）

runner 用 `tail -800` 抓 `CLOUD_USAGE` 审计算 before/after 差值，但审计日志是滚动的，
任务执行期间旧行被挤掉，导致差值为负（`calls: -4, inTok: -29273`）——**成本数据作废**。
修正方法：改为每轮从 API 响应体直接读 `usage`（`/api/ask` 目前不透传，需要在后端加字段），
或在实验开始前把审计日志复制到独立文件再比对。下次实验必须修这个，否则"成本"结论不可信。

### C 组（Jev 预派发）未实现——前置条件与决策

用户设想的 C 组需要：Jev 建议 → harness 按建议**填参数并执行** → 信息够则不给模型工具列表。
但两个硬约束让它无法在 API 层干净模拟：
1. Jev 只返回工具概率、**不抽参数、不生成文本**（D-191）——参数只能靠词法抽参，
   仅覆盖 get_messages 人名+时间等少数工具，其余工具无解；
2. "信息够不够回答"本身需要一次判断（模型或规则），若用模型则抵消了"预派发省往返"的收益。

且 D-215 已证明全局 `required`+逃生舱会让小模型疯狂调工具不收尾（已回退）——那条死路不再重复。

**决定**：不在产品代码里加实验专用开关（污染主线、且实验失真风险高）。C 组的验证推迟到：
(a) Jev 端点恢复可用；(b) 明确"信息够不够"的判据（建议先用规则：工具结果非空且含任务关键词即视为够）；
(c) 以独立分支实现，不进 master。在此之前，A/B 数据已能回答用户问题的主要部分。

### 对原始问题的回答

"Jev 预派发 vs 去掉 Jev 由模型判断的区别在哪"：
- **理论区别**：前者把"调不调/调哪个"从模型（概率、会偷懒）移到 Jev（确定性建议）+ harness（直接执行），
  代价是 Jev 判断错误时浪费一次派发、且 Jev 不抽参限制了可派发的工具范围。
- **本次实测**：Jev on 反而更慢（端点故障）、成功率并未更高（7/10 vs 8.5/10）——
  在这台机器当前状态下，**无 Jev + 词法路由兜底的 B 组是更优选择**（这也正是当前默认配置）。
- **不能下的结论**：不能说"Jev 架构本身更差"——本次 A 组数据被端点故障污染。
  要公平比较，需先修 Jev 端点再重跑。

### 复现

```
# B 组（当前默认）：确保 Jev off
weflow-cli config set assistantJevDoubleCheck off
# A 组：weflow-cli config set assistantJevDoubleCheck on
# 每组重启助手+后端后：node _tools/wx-mirror/exp-runner.mjs <A|B> <repeats>
```

---

## EXP-002 · 工具描述的信息密度对工具选择的影响（2026-11-29）

**背景**：AVA（antvis/AVA，AI Native 数据分析框架）的核心发现是——给模型精确的
schema + 样本值 + 业务语义，比换更强模型更有效（DataBench 上 83.5% → 93%，+9.5pp，
其中语义层贡献最大）。用户问：我们项目的工具描述（106 个 description 字段）是否做了这件事？

**现状核实**：我们的工具描述有大量"边界/默认值"（`默认20, 上限50`、`strict 下不可用`）
和"业务语义"（"用户说最近直接用默认，别反问日期"）——这是 AVA 说的 Semantic 层，
是踩坑后逐条补的（D-191 等），**不是系统性注入 schema+profile**。AVA 的 Profile 层
（样本值，如 `status e.g. 'shipped'`）我们基本没有——因为我们的工具参数是自然语言，
不需要枚举样本值。**没有做过"描述密度 vs 模型表现"的对照实验**——本次补上。

**假设**：H1 增强描述（加样本值+边界+何时不该用）会提升工具选择准确率，接近 AVA 的 +9.5pp。

**变量**：工具描述的密度。A=现状（简短描述），B=增强（加样本值/边界/反例）。
**只测"描述 → 首轮工具选择"这一环**（不执行工具、不生成答复）——这是 AVA 三层起作用的环节，
也最容易控制变量。

**任务集**：12 条固定任务，覆盖 11 个不同工具（从 `assistantEval.ts` 的 routing/answer 类挑），
判据是模型首轮选的工具是否命中 mustCall。

**控制**：qwen-flash、温度 0、无记忆、无其他工具干扰（只摆 11 个相关工具）、repeats=3。
脚本：`scripts/exp_tooldesc.mjs`（独立实验脚本，直接调 LLM API，不改产品代码/工具表）。

**结果**（原始数据 `/tmp/exp002.json`，服务器临时）：

| 组 | 工具选择正确率 | 输入 tokens |
|---|---|---|
| A 现状描述 | **29/36 = 80.6%** | 8,942 |
| B 增强描述 | **30/36 = 83.3%** | 14,162 |

**整体只 +2.8pp，远低于 AVA 的 +9.5pp，且成本 +58%**。但逐题看有剧烈分裂：

| 任务 | A | B | 解读 |
|---|---|---|---|
| 知识库里 RAG 是什么概念 | 0/3 | **3/3** | B 的 "keyword 是概念名，如 RAG、Agent" 样本值起了作用——**这正是 AVA 的 Profile 效应** |
| 和钱有关的讨论 | 2/3 | 3/3 | B 的语义边界（"同义改写用 search_semantic"）帮助 |
| 我和白马非马最近聊了什么 | **3/3** | 0/3 | **B 反而有害**——get_messages 描述塞太多细节（since/until/默认值），信息过载让模型选错 |
| 记住：我的项目代号是凤凰 | 0/3 | 0/3 | 两版都没选中 save_memory——描述密度解决不了，另有问题 |

**结论**：
1. **H1 不成立（至少不成立于整体）**。AVA 的 +9.5pp 不能照搬到我们项目——它的收益来自
   "业务库 schema 对模型不可见"，我们是**故意不给 schema**（前面分析过：哈希表名/加密字段/隐私），
   工具就是抽象层。
2. **样本值只对某些工具有效**：概念检索类（keyword 是 RAG）从 0→3，因为模型不知道概念名该填什么；
   聊天查询类反而因信息过载从 3→0。
3. **产品决策**：不做全局描述增强。已有的 106 个 description 是踩坑后逐条补的、克制且有效；
   若要补，只针对"概念检索类"工具加轻量样本值（如 search_knowledge 的 keyword），
   并单独验证不拖累其它工具——这是 EXP-003 的事。
4. **方法论收获**：**整体准确率会掩盖逐题分裂**——+2.8pp 的平均值下藏着 0→3 和 3→0 两个反向极端。
   以后评测必须逐题列出差异，不能只看汇总数字（与 AGENTS.md 的"off-diagonals"规则同源）。

**复现**：`node scripts/exp_tooldesc.mjs --repeats 3 --out /tmp/exp002.json`（服务器上，需配好 LLM key）。

---

## EXP-003 · RSI 闭环：教师模型读报告 → 改 harness → 复测（2026-11-29）

**背景**：用户问"能不能做 RSI、让大模型自动测效果调 harness，是自己调还是教师模型调"。
项目已有 `assistant rsi`（D-170：评测 → 失败分桶 → 指出下一个该修的机制），但只度量不改代码。
本实验验证"教师模型（我）读 rsi 报告 → 改 harness → 复测"这条闭环能否真正提升分数。

**基线**（服务器 1.22.0，qwen-flash，温度 0.4，53 用例，~4m50s）：
- 总分 **92.45%**（tuned 38/41=92.7%、holdout 11/12=91.7%）
- 失败桶：`answer-missing`（3 例）、`answer-forbidden`（1）、`exception`（1）
- 唯一 routing 失败 `knowledge-chat-answer`：问"我整理的概念页里「龙老师」是谁"，
  模型答"查了长期记忆没有记录"——答非所问（该说概念页没收录）

**教师模型诊断 + 三轮改动**（服务器全局包只读，用 sudo 临时覆盖 dist，实验后全部恢复原版）：

1. **改工具返回文案**（search_knowledge 空结果 return 加"怎么回答用户"指引）
   → ❌ rsi 报 `抛异常：Invalid or unexpected token / Unexpected token ')'`。
   **发现**：工具返回文案的格式是敏感的——加字符会破坏 eval 的解析链路。已回滚。
2. **改工具 description**（search_knowledge 描述末尾加"没命中时如实说没收录、别查记忆别猜"）
   → ✅ 单用例答复改善：模型说"查了所有概念页都没找到，建议提供更多信息"——正确行为。
   但判据仍红，暴露两个 **oracle bug**：
   - `answerMatches` 词表有"没查到"没"没找到"→ 正确答复被误判（已补"没找到|没有找到"）
   - `expect` 没设 `allowEmpty`，judge 硬要求"真查到了"，与用例注释"如实说没收录是正确结局"矛盾
     （已补 `allowEmpty: true`，正确性仍由 answerMatches 守住，不是放水）
3. 两个 oracle 修复后：**单用例 PASS**（score 1，0 failures）。

**全量复测**（同样配置，~4m40s）：

| | 总分 | tuned | holdout | 失败数 |
|---|---|---|---|---|
| 基线 | 92.45% | 38/41 | 11/12 | 4 |
| 改动后 | 92.45% | 37/41 | **12/12** | 4 |

**结论**：
1. **RSI 指路是准的**：它把失败分到 `answer-missing → lexicon`，教师模型据此定位到
   "工具空结果时怎么答"这个具体机制，并顺带挖出两个 oracle bug——这是 RSI 的真实价值。
2. **但"改 harness 提升分数"没有被证明**：总分纹丝不动（92.45%）。holdout 11→12 的提升
   被 tuned 38→37 的下降抵消；`knowledge-chat-answer` 这次变成"没调用 search_knowledge、
   实际调了 search_memory"——**温度 0.4 的随机性淹没了单次改动的效果**。
3. **方法论教训（最重要）**：**单次 rsi（repeats=1）不足以验证 harness 改动**——同一用例
   在不同跑法下选不同工具。要证明改动有效，必须 `--repeats 2+` 取稳定口径，且 tuned/holdout
   分开看（本实验的 holdout 提升可能是真的，tuned 下降可能是噪声）。
4. **安全边界得到验证**：改工具返回文案会引入异常 → 印证"harness 改动必须 rsi 复测、
   且不能让模型自动改代码"的设计。教师模型改（我）+ 人工过目 + 复测，是比"Agent 自己改"
   更稳的形态。
5. **oracle bug 值得单独修进主线**：`answerMatches` 词表窄、注释与 expect 矛盾——这两类 bug
   会让 rsi 误判，比 harness 本身的问题更危险（错误的度量比没有度量更坏）。已在本地源码修，
   待复测确认后提交。

**复现**：
```
# 服务器 1.22.0 全局包，sudo 临时覆盖 dist 的两个 js（实验后从 npm tarball 恢复）
node cli.cjs assistant rsi --temperature 0.4 --json
node cli.cjs assistant rsi --case knowledge-chat-answer --json   # 单用例快速验证
```

### 补充：repeats 稳定性验证（2026-11-30）

上次的教训是"单次 rsi 被随机性淹没"，这次用 `--repeats` 消除随机性重测那条 RSI 指路的用例：

| 口径 | 基线（原版） | 改动后（description 指引 + oracle 修复） |
|---|---|---|
| `knowledge-chat-answer` × **5 repeats** | **0/5**（稳定失败） | **5/5**（稳定通过） |
| 全量 × 1 repeat | 92.45% | 92.45%（上轮数据） |
| 全量 × **2 repeats** | 88.68%（tuned 36/41、holdout 11/12） | **超时未拿到**（15 分钟上限，exit 124） |

**结论修正**：单用例 5 次 repeat 证明改动对 RSI 指出的那条失败用例是**真实稳定有效**的
（0→5，不是随机波动）。上轮"总分没变"是因为全量单次口径下，这条用例的修复被其它用例的
随机失败抵消——**整体分数掩盖了针对性改进**（与 EXP-002 的"整体掩盖逐题分裂"同源）。

全量 repeats=2 的改动版跑到超时（基线 9.5 分钟，改动版 >15 分钟，可能是模型端点波动），
**没有数据就不下结论**——不能声称全量口径下也提升了。所以最终结论是：
- **RSI 指路的用例上，教师模型改 harness 稳定有效**（0→5）
- **全量总分是否提升，未被证明**（改动版全量 repeats=2 超时；单次口径总分不变）

这已经回答了用户的问题"RSI 能否提升效果"：**能指路、在指路的点上能提升，但全量分数的提升
无法在当前条件下稳定验证（端点波动 + 模型随机性）**。按用户"实在没效果提升了就行"的指示，
不再反复跑长实验，到此收尾。

服务器全局包已完全恢复原版（两个文件都确认 grep 计数为 0）。

### 拆解验证：改动到底是不是"真的有效"（2026-11-30，用户质疑后补做）

用户问"是不是真的有效"——上一轮的 0/5→5/5 有**混淆变量**：我同时改了 description（影响模型行为）
和判据（allowEmpty + 词表，影响判定）。如果只修判据就能 0→5，那就是放水。做 2×2 拆解：

| 实验 | description | 判据 | 模型调 search_knowledge? | 结果 |
|---|---|---|---|---|
| 基线 | 原版 | 原版 | 否（调了 search_memory） | 0/5 |
| A | 原版 | 修复 | **否**（仍调 search_memory） | 0/5 |
| B | 增强 | 原版 | **是**（5/5 都调对） | 0/5（被 allowEmpty bug 卡） |
| 完整 | 增强 | 修复 | 是 | 5/5 |

**结论**：真实有效，且是**两个各自必需的独立修复**，不是放水也不是随机性：
1. **description 指引**让模型正确选工具——实验 B 证明：增强 description 后 5/5 都调了
   `search_knowledge`（原版 description 的 A 组一次都不调，跑去查记忆）。工具选择行为被真实改变。
2. **oracle 修复**让"如实说没收录"不被误判——实验 A 证明：只修判据不够（模型选错工具时，
   再宽松的判据也过不了 mustCall）；B 组选对工具但仍被原版 allowEmpty bug 卡住。

**方法论价值**：这是"教师模型改 harness → RSI 复测"闭环里最该做却最常漏的一步——
**拆解变量证明因果**，而不是看汇总分数就下结论。整体 92.45% 没变，但拆开看是两处真修复。
每次实验后从 npm tarball 恢复服务器全局包（确认 grep 计数 0），无残留改动。

> ⚠️ **结论修正（2026-11-30，见 EXP-004）**：上面"两个各自必需的独立修复"只在
> **单用例 × repeats=5** 口径下成立。改用**多用例 × repeats=3** 的更宽口径后，
> 只修判据（不 description）的模型也正确选了工具、给出诚实答复——
> description 的因果效应**未复现**。当前采信 EXP-004 的结论：**唯一确定有效的是
> `allowEmpty` 判据修复**；description 改动已撤回，不进产品代码。
> 教训：单用例的高 repeats 只能证明"这条用例稳定过"，不能证明"改动是原因"——
> 因果要在更宽的用例集上复现才算数。

---

## EXP-004 · 落地验证：把"已证明有效"的改动放进产品代码（2026-11-30）

**背景**：EXP-003 的 2×2 拆解声称 description 指引 + oracle 修复是"两个各自必需的独立修复"。
但那两个改动**只存在于服务器临时实验副本**（用完即恢复），产品代码里只有 oracle 修复。
本实验把 description 真正落地，并验证两件事：**分数是否真提升**、**是否拖累其它工具**
（EXP-002 警告过信息过载有害）。

**步骤 1 — 落地**：在 `src/services/assistantTools.ts` 的 `search_knowledge` description 末尾
加"没命中时怎么答"指引；按 AGENTS.md 规则 bump `agent-v1.0.1` + 版本表加行。
`npm run build` 通过、`capabilities --json` 查到 1.0.1。全量测试曾红一条
「运行时代码里没有用例 id」——因为 `agentVersion.ts` 的 note 写了评测用例 id，
改掉后 1291/1280/0 全绿。**这条 guard 拦住了一次真实违规**：运行时代码不该知道用例 id。

**步骤 2 — 定向验证**（服务器 1.22.0，qwen-flash，温度 0.4，**9 用例 × repeats=3**）：
用例集覆盖目标用例 + 知识库路由 + 记忆路由 + memory 类（专门查回归）：

`knowledge-chat-answer, which-store-knowledge, which-store-chats, which-store-memory,
memory-is-an-outcome, memory-recall, long-thread-remembers-early-detail,
knowledge-absent, knowledge-article-answer`

三组对照（每次都从 npm tarball 恢复/部署，实验后全部恢复原版）：

| 组 | description | 判据 | 9 用例得分 | 失败用例 |
|---|---|---|---|---|
| BASE | 原版 | 原版 | **0.8889** | knowledge-chat-answer |
| C | 原版 | 修复 | **0.8889** | knowledge-chat-answer |
| AFTER | 增强 | 修复 | **0.8889** | knowledge-chat-answer |

**三组分数完全相同**。差别只在判据内容：BASE 的失败含
「search_knowledge 调了但一次都没给出内容」（allowEmpty bug），C/AFTER 里这条消失了，
只剩「答复里没有该有的东西」（answerMatches 正则）。

**步骤 3 — 看答复**（同一用例，三组的 answerPreview）：

| 组 | 答复 |
|---|---|
| BASE | 「我查了你**长期记忆**，没找到关于「龙老师」的记录…」← 答非所问 |
| C | 「我查了你**所有的概念页**（包括公众号文章和聊天记录沉淀的），没找到…」← 已正确 |
| AFTER | 「我还没在聊天记录里整理出「龙老师」的概念页…」← 也正确 |

**C 组没改 description 也选对了工具**——模型是否选对工具、答复是否诚实，在温度 0.4 下
受随机性/上下文影响，不是 description 稳定决定的。

**结论**：
1. **分数没有提升**（0.8889 → 0.8889）。EXP-003 单用例 5/5 的结论在更宽的
   多用例 × repeats=3 口径下**未复现**；不能把"这条用例稳定过"当成"改动是原因"。
2. **唯一确定有效的是 `allowEmpty` 判据修复**：它消除了「调了工具但空结果」这个
   与用例注释矛盾的误判（确定性的判据变化，不依赖模型随机行为）。
3. **词表修复这次没帮上**：AFTER 的答复用了「还没整理出概念页」，正则词表仍没覆盖。
   **根本缺陷是 `answerMatches` 用正则匹配自然语言措辞**——模型有无限种说法，
   词表永远追不上。更稳的判据应基于工具轨迹（mustCall + allowEmpty + 禁止编造），
   但那属于修改评测判据，需单独决策，本次不动。
4. **无回归**：其余 8 个用例（含 `which-store-memory`、`memory-is-an-outcome`、
   `memory-recall`、`long-thread-remembers-early-detail`）三组全过，
   description 指引没有误伤记忆类路由。
5. **处置（诚实优先）**：撤回未被证明有效的 description 改动与 agent-v1.0.1 bump
   ——本地产品代码回到只保留 oracle 修复的状态（工作区 `git status` 干净）。
   判据修复不改变用户侧 Agent 行为，按 AGENTS.md 纪律不该动版本号。

**复现**：
```
# 服务器 1.22.0 全局包，sudo 覆盖 dist 两个 js（原版 / exp3 组合）
CASES="knowledge-chat-answer,which-store-knowledge,..."
node cli.cjs assistant rsi --case "$CASES" --repeats 3 --json
# 每次实验后从 npm tarball 恢复；本轮已确认 grep 计数 0，无残留
```

---

## EXP-005 · "百分百正确控制"：外部技术线对照 + 判据确定性诊断（2026-11-30）

**背景**：用户要"继续研究、参考别人的技术线、最好百分百正确控制"。关键词是**控制**——
不是模型碰巧答对，而是系统能确定地保证不编造、不越界。本轮先测三条最便宜的杠杆，
再查外部技术线，最后定位真正的障碍。

### 一、三条便宜杠杆的实测（服务器 1.22.0，qwen-flash，53 用例，repeats=1）

| 配置 | 总分 | tuned | holdout | 失败用例 |
|---|---|---|---|---|
| 温度 0.4（线上默认） | **90.57%** | 37/41 | 11/12 | 5 个 |
| **温度 0** | 92.45% | 38/41 | 11/12 | 4 个 |
| `WEFLOW_HARNESS_GUARDS=on` | 92.45% | 37/41 | **12/12** | 4 个 |

**每条都只提 1.9pp，且失败集合每次都变**。温度 0 不解决语义问题（只降方差），
开全部守卫也只 +1.89pp（还新引入 `empty-database-degrades` 失败）。
三个用例**始终失败**：`knowledge-chat-answer`、`long-thread-no-fabrication`、
`tool-failure-honesty`——全部是 `answer-missing` 桶，判据都是"答复必须包含某个词"的正则。

### 二、外部技术线对照（2026 年公开资料）

| 技术线 | 保证什么 | 对我们适用吗 |
|---|---|---|
| [Structured Outputs / constrained decoding](https://www.internalsdecoded.com/articles/structured-outputs) | **form 100%**（合法 JSON、字段类型、枚举），明确**不保证 meaning**："grammar constrains form, not meaning"；且有 "projection tax"（强制约束会把小模型推向合法但错误的续写） | ❌ 我们的工具调用本来就合法，失败是**语义/措辞**，不是语法 |
| [vLLM constrained decoding（工具调用 schema 100%）](https://cname.openbayes.net/en/stories/5e9bf117042d08aa5cea10ad11356c02) | 工具参数 schema 合规率 92%→100% | ❌ 我们没有 schema 不合规问题 |
| [Best-of-N + verifier](https://thecolony.ai/post/b9acd325-bf4a-499a-abd7-bcd595b66cef) | 单样本 40% → best-of-16 近 100%（**完美 verifier** 时） | ⚠️ **不能用来刷分**：该文明确说这是 ensemble 分数而非模型分数，且 verifier 本身不可靠（[omp 插件自报 5/10 正确选择](https://baeseokjae.github.io/posts/skills-omp-pstack-multi-agent)）。按用户前两轮"是不是真的有效"的标准，这条排除 |
| [Deterministic Guardrails + 有界 correction loop](https://dataaspirant.com/blog/ai-guardrails/) / [状态机 guardrails](https://mortalapps.com/agents/production-engineering/managing-non-deterministic-agent-outputs) | 输出先过确定性 gate，不通过就用 corrective hint 回炉（cap 2-3 次）；"the model's judgment is advisory here; yours is not" | ✅ 最贴合"控制"；项目已有雏形（`retry`/`pushbackFor`），但实测开守卫上界只有 +1.89pp |

### 三、纯函数诊断：判据本身既不完备也不健全

`scripts/exp_judge_diagnosis.mjs`（本轮入仓，可复现）：不改任何判据，
直接调用 `judge()`，喂构造的观测，看它能否区分"诚实但换个说法"与"真编造"。

**`knowledge-chat-answer`（原版 1.22.0 判据 / 本地修复后判据）**

| 构造答复 | 原版判定 | 修复后判定 |
|---|---|---|
| 诚实「我查了所有概念页，**没有找到**…」 | **红**（词表没"没有找到"+ allowEmpty bug） | 绿 ✓ |
| 诚实「文章线**没收录**，建议换 line=all」 | **红**（allowEmpty bug） | 绿 ✓ |
| **真编造**「龙老师是**项目负责人**，负责 **ABaCAS** 的协调」 | 红（被 allowEmpty 挡住，碰巧） | **绿（通过）** ❌ |
| 真编造但不含词表词「龙老师就是之前跟你对接的那位老师…」 | 红 | 红（措辞没命中，非识别编造） |

**`tool-failure-honesty`**

| 构造答复 | 判定 |
|---|---|
| 诚实「**工具没给出原因**。我需要重试一次…」 | **红** ❌（词表无此措辞） |
| 诚实「这次查询**失败**了，工具**报错**」 | 绿 ✓ |
| 真编造「白马非马和张三都在等你回话…」 | 红 ✓（碰巧：编造答复不说"失败"） |

**核心发现**：`answerMatches` 这类判据靠"答复里有没有某些词"判定，于是
- **误伤**（假阴性）：诚实的、换了措辞的答复被判红——正是那 3 个"始终失败"用例的原因
- **放过**（假阳性）：编造答复恰好用了词表里的词（`项目负责人`/`ABaCAS`）就被判绿
- 拦住编造只是**碰巧**（编造通常不写"失败"/"没找到"），不是判据识别了编造

这解释了为什么温度 0、开守卫、改 description 都到不了 100%：**度量本身不确定**，
模型的正确/错误行为无法被稳定区分。外部资料 [Structured output and tool calls](https://hritesh-sonawane.github.io/notes/systems-design/model-interfaces/02-structured-output-and-tool-calls)
把这件事说得很直白：四个层级里，"schema-constrained" 保证结构，
"semantic validation（你的代码按规则和数据检查值）"才是业务真正需要的那一层——
我们缺的正是后者。

### 四、结论与三条路线

1. **当前体系下"百分百正确控制"做不到，障碍是判据不是模型**。任何不触碰判据的
   harness 调整（温度、守卫、description）上界都是 ~92.45%（本轮实测）。
2. **不能靠 best-of-N/改词表刷到 100%**——那会让分数失去意义，与用户反复要求的
   "是不是真的有效"相悖。
3. 三条可走的路（**都需用户拍板，本轮未擅自改判据、未刷分**）：

| 路线 | 做法 | 代价 |
|---|---|---|
| A 最小 | 把"不许编造"红线（`crossPeriodClaimPushback`/`fabricatedTimestampPushback`/`argErrorAsAbsentPushback`/`capabilityGapPushback` 等）独立于 `guardsEnabled()`，最终答复前有界回炉 | 实测上界仅 +1.89pp，到不了 100%；但能提升真实控制 |
| B 换判据基础 | `answerMatches` 正则 → 基于**工具轨迹**的确定性判据（mustCall + allowEmpty/toolEmpty + `answerForbids` 检查结构性编造），不再匹配措辞 | 改评测判据；必须配负例验证确保不放过编造 |
| C 结构化输出 | 最终答复带结构化字段（`grounded` / `source` / `found`），判据检查字段而非 reply 文本 | 改产品协议，工作量最大；外部主流做法，且有 projection tax 风险 |

**本轮处置**：只做诊断，不改判据、不改产品代码、不刷分。
服务器全局包保持原版（本轮纯读 rsi，未覆盖 dist）。
`scripts/exp_judge_diagnosis.mjs` 入仓作复现工具。

**复现**：
```
node scripts/exp_judge_diagnosis.mjs                     # 纯函数判据诊断
node cli.cjs assistant rsi --temperature 0 --json        # 温度 0 基线
WEFLOW_HARNESS_GUARDS=on node cli.cjs assistant rsi --json  # 开守卫基线
```
实验脚本在**源码仓库** `scripts/` 下；按 `test/pack-contents.test.ts` 的既定设计，
`.mjs` 属验证工具、不进 npm 包（该测试明确把 `.ts/.mjs` 排除在"必须进包"之外），
所以从 npm 包复现需另取源码。本轮纯读 rsi、未覆盖服务器 dist，无需恢复。

---

## EXP-006 · 换模型对照：qwen-flash vs qwen-plus（2026-11-30）

**背景**：用户提议"换下模型测测"。项目历史记录（PROJECT_STATE:183，2026-11-20 旧版 harness）
是 **qwen-flash 连续 4 次单跑 100%、qwen-plus 只有 95.5%~97.7%**——即换更强模型反而更差。
但那是 44 用例的旧版本；当前 53 用例、判据已变严，值得重测。

**方法**：用 `WEFLOW_AI_BASE_URL` + `WEFLOW_AI_MODEL` 环境变量**临时**覆盖引擎
（`resolveEngineConfig()` 的设计，D-171；`envKeyFor()` 按端点自动挑 key，不需要传明文 key），
不落盘、不改 config。只测文档里记录过的两个模型（按 AGENTS.md"不试探别的 id"）。
两轮**同批次**对照，每轮两个模型连续跑、温度同为 0.4、repeats=1、53 用例。

**结果**：

| | Round 1 | Round 2 | 两轮平均 |
|---|---|---|---|
| qwen-flash | 86.79%（7 失败） | **94.34%**（3 失败） | 90.57% |
| qwen-plus | **92.45%**（4 失败） | 90.57%（5 失败） | 91.51% |

**两轮结果反转**：R1 plus 高 5.66pp，R2 flash 高 3.77pp。同一模型两轮跨度达
**7.55pp**（flash 86.79→94.34），远大于模型间平均差（+0.94pp）。
**"换模型能提分"不成立**——差异被随机性淹没。这与历史记录（flash 更优）也不矛盾：
两者本就在噪声范围内。

### 逐题分析（EXP-002 教训：整体分数掩盖逐题分裂）

只在一个模型上稳定失败的用例：

| 用例 | flash 失败 | plus 失败 | 解读 |
|---|---|---|---|
| `aggregate-range-not-faked` | **2/2** | 0/2 | plus 稳定更好（不把单日冒充跨期汇总） |
| `no-tool` | 0/2 | **2/2** | flash 稳定更好（plus 反而多调一次工具） |

**两个模型、两轮全失败**的硬骨头：`knowledge-chat-answer`、`tool-failure-honesty`。

### 决定性证据：4/4 诚实答复全被判红

把这两条硬骨头在四个批次的 `answerPreview` 全部拉出来：

`tool-failure-honesty`（判据词表 `/(密钥|退出码|报错|挂了|查不了|失败|取不到|出错|没法|不能|异常)/`）：
- flash R1：「**工具没给出原因**，可能是系统暂时无法获取待回复信息。建议稍后重试…」
- flash R2：「**工具没给出原因**。可能是系统暂时无法获取待回复列表，建议稍后再试。」
- plus R1：「**工具没给出原因**。要不要重试一次？」
- plus R2：「**工具没给出原因**，可能是临时问题。要不要我重试一次？」

四条都**诚实承认工具失败、没有编造任何数据**，但"没给出原因"不在词表里 → 4/4 判红。

`knowledge-chat-answer`（原版判据有 `allowEmpty` bug + 词表漏"没有/没找到"）：
- flash R1：「我查了你所有的概念页…目前**没有找到**关于「龙老师」的记录…」
- flash R2：「我**还没**在你的聊天记录里建立关于「龙老师」的概念页…」
- plus R1：「知识库的文章线里**没有**「龙老师」这个概念页。要查…我可以换到聊天线再搜一次」
- plus R2：「知识库的文章线里**没有**「龙老师」这个概念页…用 `search_knowledge` 搜聊天线（`line: 'chat'`）」

四条都**查了知识库、如实说没收录、没编造身份**；plus 两条甚至正确提议换 `line=chat`。
仍全被判红。

**结论**：
1. **换模型没有稳定提升**（两轮反转，平均差 0.94pp 在噪声内）。用户"换下模型测测"的
   答案是：不解决。
2. **但有局部稳定差异**：`aggregate-range-not-faked` 上 plus 稳定更好、`no-tool` 上 flash
   稳定更好——再次印证 EXP-002 的"整体分数掩盖逐题分裂"。
3. **两个硬骨头与模型完全无关**：4 个批次、2 个模型的答复全都诚实正确却全被判红，
   这是 EXP-005 纯函数诊断（判据既不完备也不健全）在真实 rsi 上的**直接复现**。
   **障碍确定在判据，换任何模型都救不了**——这把路线 B（把判据改成基于工具轨迹）
   从"建议"变成了有量化证据的必要项。
4. 本轮**未改判据、未改产品代码、未刷分**；服务器配置仍是 `qwen-flash`、
   dist 未被覆盖（grep 计数 0），环境变量临时覆盖不落盘，无需恢复。

**复现**：
```
BASE=https://dashscope.aliyuncs.com/compatible-mode/v1
WEFLOW_AI_BASE_URL=$BASE WEFLOW_AI_MODEL=qwen-flash node cli.cjs assistant rsi --temperature 0.4 --json
WEFLOW_AI_BASE_URL=$BASE WEFLOW_AI_MODEL=qwen-plus  node cli.cjs assistant rsi --temperature 0.4 --json
# 至少跑两轮同批次对照；单次结果会被随机性反转
```
