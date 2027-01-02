# Technical Decisions

> Record decisions that affect long-term maintenance. Each entry explains the chosen direction and the reason, not every implementation detail.

> 编号说明：`D-009` 从未使用（D-008 直接跳到 D-010），保留为空号；
> 历史上曾有两条决策共用 `D-016`，其中「architecture visuals」一条改号为 `D-028`。
> `D-056`~`D-058` 原本写在**另一条分支** `feat/assistant-skills-scenes-tool-surface` 上（技能包/场景/工具面那三条），
> 而 `D-059`（悬浮球的眼睛跟随）写在 `feat/panel-eye-follow` 上。本分支当时为避免合并时撞号，直接从 `D-055` 跳到 `D-059`。
> 两条分支已在同一次合并里并入 `master`（2026-09-30），所以现在 `D-055`~`D-059` 五个号都在，没有空号。
> **证据分级（2026-10-11 起）**：新条目的每条结论请标 **【实测】/【推断】/【未知】**，被推翻的结论就地标注
> 而不是删掉 —— 这是借自一份实测的启动器逆向报告的做法（它靠这一栏把"两处自我更正"留在了原地，
> 那两处都是**先写错、后被自己的证据推翻**的）。旧条目没有回溯补标。

## 核心不可变原则索引（速查）

> 只列最常被引用的长期约束；完整条目在归档卷与本文件活跃卷中。

| 编号 | 原则 | 位置 |
| --- | --- | --- |
| D-001 | Local-first data handling | ./decisions/D-001-100.md |
| D-002 | Separate data access from higher-level agents | ./decisions/D-001-100.md |
| D-003 | Default-deny assistant access | ./decisions/D-001-100.md |
| D-004 | Reader stays loopback-only | ./decisions/D-001-100.md |
| D-006 | Documentation has separate roles | ./decisions/D-001-100.md |
| D-007 | Group routing stays upstream-gated and default-deny | ./decisions/D-001-100.md |
| D-019 | Require preview and confirmation for side effects | ./decisions/D-001-100.md |
| D-045 | The local panel is a token-gated loopback endpoint on the existing daemon, and the panel is only a client | ./decisions/D-001-100.md |
| D-048 | There is no in-process plugin loader; extension is in-repo, and the boundary for outside code is MCP | ./decisions/D-001-100.md |
| D-058 | The assistant reaches the MCP ceiling minus the exclusions - and two of the new capabilities carry a residual risk that is written down here rather than discovered later | ./decisions/D-001-100.md |
| D-130 | 验证过的微信版本有单一事实源，check 主动比对，发布必须记录 | ./decisions/D-101-200.md |
| D-137 | Third-party tools arrive as out-of-process MCP plugins, not as a loader | ./decisions/D-101-200.md |
| D-199 | 助手三级文件权限——L0 安全范围读写 / L1 自主解锁只读跨目录 / L2 白名单不动 | ./decisions/D-101-200.md |
| D-274 | 本地 HTTP 服务治理与助手编排层统一（WP6，2026-12-30） | 本文件 |

## 分卷归档

- [D-001–D-100 归档卷](./decisions/D-001-100.md)
- [D-101–D-200 归档卷](./decisions/D-101-200.md)
- 当前活跃卷：D-201 起，见下方（继续追加到本文件；超过约 100 条时再分卷）

## 活跃卷（D-201 起）

## D-201: 助手加通用文档读取 read_document——"力求什么都能看"

**Decision.** 新增 `read_document` 工具（工具数 34→35），按扩展名分派解析本地文件：
PDF（pdftotext）、Word（python-docx）、Excel（openpyxl）、PPT（python-pptx）、
HTML/XML（BeautifulSoup）、纯文本/代码。老格式 .doc/.xls/.ppt 如实报"不支持"。

**Reason.** 用户要求："不仅加 read_pdf 工具，read_word 也加上去，力求什么都能看。"
做成**一个工具按格式分派**而不是 read_pdf/read_word/read_excel 分散——模型只要认一个工具，
扩展格式只改分派表。

**权限**：走与 read_file 相同的三级边界（D-199）——L0 安全范围、L1 只读跨目录，
工作区外要先 escalate。不进 MCP 表（与 read_file 同类，L1 能力不外露）。

**为什么用 pythonBridge 脚本**：解析逻辑放 `scripts/read_document.py`（94 个 py 工作流之一），
与项目其它脚本一致——不在 TS 里塞 Python 库调用。脚本按 UTF-8 输出（Windows 控制台
默认 GBK 会让 emoji 抛 UnicodeEncodeError，已 reconfigure 修掉）。

**Alternatives rejected.** ①DeepSeek 原生 web_search 那套做文档：它不是文档解析。
②每个格式一个工具：工具表会膨胀到 40+，模型选择变差——一个 read_document 足够。

**验证**：`test/read_document_test.py` 6 个用例（文本/docx/xlsx/html去脚本/不存在/截断）全过；
全量 1281 测试 / 1270 通过 / 0 失败；tsc 无错。
## D-202: Jev 建议了工具就强制调用——不能零工具下结论

**Decision.** 在 ReAct 循环里加一条红线：Jev 建议了工具（`turnJevSuggested` 非空）、
但模型一轮工具都没调就给出答复时，**丢弃该答复，注入强约束回炉一次**，强制它先调工具。
只强制一次（防无限重跑）。与守卫总开关无关（那个默认关）——这是 Jev 建议自带的硬约束。

**Reason.** 用户原话："直接强制调用吧，如果有 Jev 建议，反正像我之前说的那样，
能做正确就OK，调多调少以后研究。"

反复实测的失败形态：问"白马非马最近给我发了什么文件"，Jev 建议 `get_messages=0.91`，
模型却零工具调用直接答"没有文件"（真实有 `figure (2).pdf`）。Jev 建议作为 system 消息
模型可以无视——用户选择不再纠结"调对调错"，而是先保证"必须调"。

**为什么不用守卫总开关**：D-195 把守卫默认关了（用户要"防御退到红线"）。
这条是真正的红线（Jev 都建议了还不查），不是泛化的防御，所以独立于那个开关。

**Alternatives rejected.** ①再加提示词"请先调工具"：已试过（D-200），模型仍无视。
②恢复泛化守卫：用户明确不要。③接受现状：用户不接受"编造没有的文件"。

**验证**：`test/assistant-jev-force.test.ts` 2 个用例（Jev建议+零工具→回炉、没建议→不干预）通过；
全量 1283 测试通过。
## D-203: read_document 支持按文件名定位微信文件——"这个 pdf"能读到实体

**Decision.** `read_document` 加 `name` 参数：只给文件名（如 `figure (2).pdf`）时，
脚本在微信文件目录 `<dbPath>/<wxid>/msg/` 下递归定位真实路径，再解析。
微信文件根（dbPath）加入 L0 允许范围——读自己收到的文件是天经地义，不该先提权。

**Reason.** 实测"你能看这个 pdf 吗"（省略句）：模型从聊天记录知道文件名 `figure (2).pdf`，
却猜了 `output/exports/白马非马/figure (2).pdf`（错路径）→ 读失败。真实文件在
`<dbPath>/<wxid>/msg/file/2026-11/figure (2).pdf`——模型猜不到这个目录结构。
用户要求"对应的文件最好都能看"。

**实现要点**：
- `read_document.py` 加 `--name` / `--wechat-dir` / `--locate-only`：精确匹配优先、
  再包含匹配；多个命中按修改时间取最新，候选列进结果；locate-only 只定位不读。
- TS 侧从 configService 读 dbPath+wxid 拼目录（真实路径不硬编码进代码，遵守 AGENTS.md）。
- 两步：先 locate-only 拿真实路径 → 过权限门 → 再 --path 解析。
- 工具描述明确告诉模型："拿到 `[文件] xxx.pdf` 的文件名后用 name 传，别自己猜路径"。

**Alternatives rejected.** ①让模型自己拼微信文件路径：它不知道 `<wxid>/msg/file/<年月>` 结构，
实测就猜错了。②把微信文件目录整个开放给 read_file 通配：不如按文件名精确定位安全。
③要求用户每次给完整路径：违背"这个 pdf"的自然表达。

**验证**：`test/read_document_test.py` 加 2 个 name 定位用例（命中/没找到），8 个全过。
## D-204: 老格式 .doc/.xls 也读通——96 个文档全量体检 0 失败

**Decision.** `read_document.py` 补上老格式：
- `.doc`：antiword 优先，失败 fallback 到 catdoc（WPS 生成的 .doc antiword 认不出，
  catdoc 能读）；服务端 `apt install antiword catdoc`
- `.xls`：xlrd 2.x（只支持 .xls；.xlsx 仍走 openpyxl）；服务端 `pip install xlrd`
- `.ppt`（老 PowerPoint）没有转换器，如实报不支持，不假装能读

**Reason.** 用户要求"啥文件都能看"。全量体检服务器微信文件目录 2120 个文件：
1990 个 `.dat`（微信加密缓存，不是文档）、34 个 `.1`，真文档 96 个。
补格式前：.doc 35 个全失败、.xls 1 个失败；补完后 96/96 全读通。

**依赖来源**：apt/pip 在服务器上装（antiword/catdoc/xlrd），不进 npm 包；
脚本对缺依赖如实报错（"antiword 没装…"），不静默失败。本地测试环境部分依赖缺失时 skip。

**Alternatives rejected.** ①LibreOffice 转格式：服务器没装、太重。②olefile 自己解 Word 二进制：
FIB+piece table 复杂，1 个 WPS 文件不值得。③放弃老格式：用户明确要"啥都能看"。

**验证**：全量体检 96/96 成功（.doc 35 / .docx 24 / .pdf 23 / .pptx 7 / .txt 4 / .md 2 / .xls 1）；
`test/read_document_test.py` 9 通过 1 跳过（本地无 xlrd）。

**注意**：依赖装在当前服务器上，换机器要重装（antiword catdoc xlrd）——与 judgeProvider=native
一样属于"服务器配置，不入库"。
## D-205: 工具说"未找到"却编具体事实 → 顶回去（红线）

**Decision.** 新增确定性判据 `fabricatedAfterNotFound`：本轮工具原文含明确否定信号
（未找到/未搜到/没找到/不存在/没有记录…），而答复却给出 `《标题》`、带小数点数字、
或"来源：xxx"——顶回去一次，要求按工具原文如实回答。**独立于守卫总开关**
（跟 D-202 Jev 强制回炉同一思路：这是红线，不是泛化防御）。

**Reason.** 用户实测发现严重幻觉、前后冲突，上下文不多（排除上下文幻觉）：
- 问"收藏库能看吗" → 答"有 12 条"（真实 1564 条）
- 问"随便读一篇给摘要" → read_favorite 工具返回「(收藏中未找到「大模型推理成本与性能的权衡」)」，
  模型却答"我已调用 read_favorite 读取了《大模型推理成本与性能的权衡》"，
  并编出整篇摘要（参数翻倍成本 2.5~3.8 倍、100B 覆盖 90% 需求…）
- 问"这篇多少字" → 撞上限，吐无关标题
- 问"我是指刚刚那篇" → 又答"收藏中没有这篇文章"，还附 3 个编造的标题+来源

前后自相矛盾，且伪造"我已调用工具读取了…"——这是**无视工具结果**，不是上下文问题。
提示词里早有"查不到就说查不到/不许伪造工具输出"（D-175 起），但压不住——确定性判据才可靠。

**判据边界**（`test/assistant-fabricated-not-found.test.ts` 5 用例）：
- 拦：未找到 + 《标题》/小数/来源
- 不拦：诚实说没找到；工具给了内容（哪怕答复有数字）；空工具结果

**Alternatives rejected.** ①靠提示词：已存在多年仍犯。②开守卫总开关：用户明确不要泛化防御。
③按引用核对（unattributed-fact）：那是 D-182 的另一条，对"整篇编造但格式正确"覆盖不足。

**验证**：5 个新用例通过；全量测试通过；tsc 无错。
**注意**：这条只在"工具明确否定"时触发——收藏库真有内容、模型答错数字的情况不归它管
（那是另一类问题，本次不扩张）。
## D-206: search_knowledge 概念页没命中时语义兜底——"知识库里没有"不能只按概念页判断

**Decision.** `search_knowledge` 在概念页文件名与正文都没命中时，调 `semantic_search.py search`
（dashscope 向量 + BM25 混合）在**文章原文**里兜底搜一遍。找到就返回文章标题/日期，诚实区分
"概念页里没有"与"语义索引里也没有"。**不新增工具**——保持工具表 35 个，避免模型选择困难。

**Reason.** 实测：命令行 `weflow-cli search "端侧超节点"` 能搜到整篇文章（"业界首提端侧超节点，
AI 效率暴涨 270%"），但助手用 `search_knowledge` 问"知识库里怎么讲端侧超节点"答"没找到"。
根因：`search_knowledge` 只匹配概念页文件名与正文，而"端侧超节点"只出现在**文章标题**里，
没被提炼成概念页。模型答"知识库没收录"是错的。

**试过但没用**：先加了一个独立 `search_articles` 工具走语义索引——但模型面对 8 个 search
工具选了名字最像的 `search_knowledge`，新工具根本没被调用。→ 撤销新工具（工具数回 35），
改成在 `search_knowledge` 内部兜底：**模型只认一个工具，不用知道有两套检索系统**。

**Alternatives rejected.** ①加提示词告诉模型"问文章用 search_articles"：它已经无视过 Jev 建议和
多条提示词（D-198/200/202），加提示词不解决选择问题。②把概念页和文章原文合并成一个索引：
改动大，且概念页是提炼后的知识、文章是原文，职责不同，保留分层。

**边界**：语义兜底要 dashscope key；没配 key 时跳过，保持原"没收录"文案（CI 夹具走这条）。
语义搜索会花 key 的钱——所以只在概念页确实没命中时才兜底，不做成每次都调。

**验证**：`test/assistant-tools-branches.test.ts` 的"找不到时说清范围"用例兼容两种文案；
全量测试通过；真机待验证（部署后用"端侧超节点"复测）。
## D-207: 工具返回把肯定结论放最前——否定词开头会盖过后面的结果

**Decision.** `search_knowledge` 的语义兜底返回，从"概念页里没有「X」，但文章原文里找到5篇"
改成"语义搜索在文章原文里找到5篇…（照标题日期如实回答，别说知识库没有）"。

**Reason.** 真机复测"知识库里怎么讲端侧超节点"：工具正确返回了 5 篇文章（第一篇就是
"端侧超节点…AI效率暴涨270%"），但模型答"知识库和收藏中均无此条目"——它只读了返回开头的
"概念页里没有"就下结论，忽略了后面的肯定结果。这与 D-196 的"被校验拦下"那句同类：
**否定词开头会盖过后面的内容，模型照着前半句复述**。

**教训**：工具返回给用户/模型的文本，**把要它采用的结论放在第一句**；否定、限定、免责声明
往后放。这不是措辞美化，是防止模型断章取义的结构问题。凡"X 没有，但 Y 有"句式，改成
"Y 有（附证据）" + 可选一句"X 里没有"。

**验证**：部署后用同一问句复测，要求答出"AI效率暴涨270%"而不是"知识库没有"。
## D-208: 知识库迁移与断链清理；Jev 补知识库判断项

**Decision.** 把本地完整知识库搬到服务器、用规范化映射批量修断链、给 Jev 判断层补知识库检索项。

**Reason.** 用户要求清理 wiki 断链、重建 RAG/wiki、无窗口做 Agent 测试。

**排查与做了什么**：
- 本地才是完整知识库（17,041 卡 / 47,944 概念页，2025-09~2026-09），服务器只有 300/40。
  搬本地全套（卡 + Wiki + Sources 2.4G）到服务器，合并后 17,820 卡 / 47,986 页。
- 断链 4451 条：**根因是概念页链接名与卡片名差一个空格**（双空格 `Chemistry  铜催化` vs
  单空格）。写 `scripts/fix_wiki_links.py` 用 `normalize_concept_name` 建规范形映射，
  只在"原名确实断链且规范形唯一命中"时替换——修了 7430 条链接/3736 页，断链 4451→233。
- Jev 的 9 个判断问题里**没有知识库检索**，导致问"知识库里怎么讲 X"时 Jev 全判低，
  "Jev建议→必调工具"红线不触发，模型裸答"没找到"。加 `search_knowledge` 判断项后，
  实测 `search_knowledge=0.73`，强制回炉调工具，答出真实概念页内容。

**教训**：
1. **搬数据要先找本地是否有完整副本**——差点在服务器上从零重编 1 万篇，本地早有全量。
2. **断链先看名字差异**：几千条断链往往是一个空格/下划线的事，用规范化映射批量修，
   别一篇篇改。修的时候只改"唯一命中"的，多义跳过（这次只跳过 4 条）。
3. **Jev 的判断面决定红线覆盖面**：红线只在 Jev 建议时触发；Jev 不认识的场景（知识库）
   就是盲区。加新工具/新能力时要同步检查 Jev 的判断问题列表。

**验证**：wiki lint 断链 4451→233；无窗口 API 实测"知识库里 Claude Code 是什么概念"
→ Jev 建议 search_knowledge(0.73) → 强制回炉调工具 → 答出真实内容（AI造假假新闻澄清）。
全量测试 1288/1277/0。
## D-209: Jev 强制回炉改为"每轮都顶"，不再只顶一次

**Decision.** 去掉 `jevForced` 的"只回炉一次"限制：Jev 建议了工具但本轮 zero tool_calls 时，
**每一轮都注入强约束**要求调工具；MAX_TOOL_ROUNDS=6 是防无限循环的上限——6 轮都不调就撞上限，
返回"诚实弃权"而非编造答复。

**Reason.** 复杂案例（10 轮连续对话）实测：模型第一次被顶回去后，第二轮仍不调工具，
却答"**已调用工具获取真实数据：**"并编造具体内容（8-bit量化降30%-60%显存、Llama-4 新闻等）。
原 `!jevForced` 只挡一次就放行，正是编造溜进来的口子。

同时强化回炉措辞：明确说"**不要说'已调用工具'——你其实一次都没调**"，
因为模型正是用这句话给用户"查过了"的错觉。

**Alternatives rejected.** ①恢复泛化守卫（guardsEnabled=on）：用户明确要"防御退到红线"，
这条就是红线，不挂在总开关下。②增大 MAX_TOOL_ROUNDS：不解决"顶一次就放行"的逻辑漏洞。

**验证**：`test/assistant-jev-force.test.ts` 新增"连续零工具 → 每轮都顶、撞上限"用例；
全量测试通过；真机复杂案例复测见下。
## D-210: "已调用工具"零调用也算编造——claimsQuery 补句式 + 红线

**Decision.** 把"已调用工具…获取真实数据"纳入 `claimsQuery`，并把 `claimed-query-without-tool`
提升为**独立于守卫总开关的红线**（只取这一条，不打开其它守卫）。

**Reason.** 复杂案例（10 轮真实场景）实测：模型被 D-209 顶回后，第二轮仍零工具，却答
"**已调用工具获取真实数据：**"并编造具体内容（8-bit量化降30%-60%显存、Llama-4 新闻等）。
老 `claimsQuery` 句式只认"我查过/根据工具结果"，漏掉"已调用工具"这种最直白的自述；
守卫总开关又默认关——两条合起来让编造溜过去。所以既要补句式，也要把这条提升为红线。

**试过但没用**：单纯加大 Jev 判断面（补 read_document/web_search/search_knowledge）——
Jev 有时判"不需查"（全低概率），红线不触发；所以还需要"声称查过却没查"这条与 Jev 无关的硬判据。

**补问也不能放过**：守卫顶回一次后，若第二轮答复仍是同一种编造
（零工具却声称查过 / 工具说未找到却编事实），不能采纳 `second.reply`——否则编造照样落地。
实测就是这里漏了：`second.outcome==='answered'` 直接覆盖原答复。现在补问后重跑判据，仍编造则给诚实弃权。
另外撞上限判断从 `!reply` 改成 `!answered`——Jev 回炉清空 reply 后模型又答了编造文字时，
reply 非空但循环其实已耗尽，原来的判断会把它当正常答复返回。

**验证**：`test/assistant-jev-force.test.ts` 覆盖连续零工具且最终答复不是编造；全量测试通过；
真机单题模式逐步通过（见 battery-real-world.mjs）。
## D-211: 回炉轮次用 tool_choice=required 结构性强制调工具

**Decision.** `callLLM` 增加 `toolChoice` 参数（默认 'auto'）。Jev 建议了工具、模型零调用被回炉时，
下一轮用 `tool_choice: 'required'`（API 层强制），不再只靠提示词/system 消息求模型调工具。
**只在该轮用**，绝不设默认。

**Reason.** 复杂案例实测：模型在 Jev 建议后仍零工具作答，答"工具没给出原因/查不到"——
提示词写了"必须调工具"、system 强约束也注入了，模型照样不调。这不是提示词问题。
业界做法（[Outlier 实测 63 个 agent 会话](https://outlier.host/learn/why-ai-agents-narrate-instead-of-acting)）：
模型 73% 的 turn 只叙述不行动，提示词无效；`tool_choice: "required"` 让行动率 **27%→89%**——
"The fix isn't a better prompt. It's making narration structurally impossible."

**重要警告**（同来源）：全局 required 会让模型"为调而调"，任务完成率反而下降（前4个 benchmark 全空补丁）。
所以只在"Jev建议+零工具"这个明确的回炉轮次用，精准打击。

**Alternatives rejected.** ①继续加提示词/system 强约束：已试多轮无效。②快路径直接派发工具（D-035 复用）：
改动更大，且与模型自主判断的职责冲突；先试 API 层强制这个更小的改动。

**验证**：`test/assistant-jev-force.test.ts` 断言回炉轮次 toolChoice='required'、首轮='auto'；
全量测试通过。真机复杂案例（10 轮真实场景，battery-onebyone.mjs）从 2/10 提升到 **9/10 PASS**——
之前"零工具却说查不到"的题现在都会调工具；第 10 题偶尔失败是 `required` 下模型填错工具参数
（直接调 get_messages 工具本身正常返回完整记录）——这是强制的已知代价，可接受。

**注意**：`required` 只在回炉轮次用，首轮仍是 'auto'（模型自主判断）——绝不设默认。
## D-212: 回炉时精确指定 Jev 概率最高的工具，不让模型在多工具里挑

**Decision.** 回炉轮次的 `tool_choice` 从 `'required'`（模型任选一个）改成
`{type:'function', function:{name: Jev概率最高工具}}`（精确指定）。Jev 判断结果里
`turnJevTop` 存概率最高的工具名。

**Reason.** 复杂案例第1题"我和白马非马最近聊了什么"10 次里 1 次失败——
模型在回炉轮选了 `search_chats(question="和白马非马聊过的大模型本地部署成本相关的内容")`，
它**自己加戏**把问题改写成成本主题，而 `search_chats` 要走判断层挑词、那条路不稳定 → 返回检索失败。
其余 9 次选 `get_messages(contact=白马非马)`（纯本地、稳定）都成功。
根因：`required` 只保证"调工具"，不保证"调对工具"。

**业界依据**：tool_choice 可命名单个 function 确保模型调那个确切的工具
（[vLLM 工具文档](https://www.thinkfacility.com/errors/vllm-auto-tool-choice-requires-enable-auto-tool-choice)）。

**Alternatives rejected.** ①硬编码"点名联系人→get_messages"正则：用户明确反对硬规则。
②加强提示词让模型选对：已试多轮无效。③放弃 required 回到 auto：会退回"零工具说查不到"。

**验证**：`test/assistant-jev-force.test.ts` 断言回炉轮次 toolChoice 是指定工具的 function 对象；
全量测试通过；真机第1题复测 10 次应全部走稳定工具。
## D-213: 当前时间移出第一条 system 消息，保住隐式缓存前缀

**Decision.** `nowLine()`（精确到分钟）从 `buildSystemPrompt()` 的第一条 system 消息里移出，
改为 messages 构造时追加的一条独立 system 消息（放在工作窗口之后）。

**Reason.** 成本实测：123 次调用平均输入 8031 tokens、107 次 >8k，但缓存命中率仅 **7%**。
根因是 DashScope 对 qwen-flash 的**隐式缓存按公共前缀命中**（[阿里云文档](https://www.alibabacloud.com/help/doc-detail/2862577.html)：
qwen-flash 自动开启、命中按 20% 计费），而 `[当前时间] HH:MM` 每分钟变化 →
第一条 system 消息就不是逐字相同的 → 整个前缀从第 2 个 token 块起全部失效。

**业界依据**：提升隐式缓存命中的办法就是"重复内容放提示词开头、差异内容放末尾"
（[阿里云上下文缓存](https://www.oceanbase.com/docs/common-oceanbase-cloud-1000000005772708)）。
第一条 system 是最大固定块（BASE_PROMPT + 能力清单 + 技能目录），保住它就保住了缓存大头。

**Alternatives rejected.** ①把时间精度降到"天"：相对时间（"上周三"）仍需要日期，但分钟粒度对
"16:53 那个文件"这类问题有用，不降。②关掉时间：模型会把相对时间当猜，D-174 已踩过。

**验证**：`test/assistant-service.test.ts` 断言时间仍在发送内容里、但不在第一条 system；
全量测试通过。生产缓存命中率待部署后审计观察（预期显著高于 7%）。
## D-214: tool_choice 精确指定工具前，先确认它在工具表里

**Decision.** 回炉轮次指定 `turnJevTop` 工具前，先检查它是否在 `availableToolDefs()`；
不在则退回 `'required'`（模型任选），绝不把一个不在工具表里的名字传给 `tool_choice`。

**Reason.** 对抗压测"读一下《不存在的一本书》的收藏正文"撞到 `LLM 400: The tool specified
in tool_choice does not match`——Jev 建议的工具这台机器没启用（被 MCP_EXCLUDED 或没配置），
但 D-212 仍精确指定了它，API 直接拒请求。这是 D-212 引入的回归，必须兜住。

**教训**：任何"精确指定"都要先验证被指定的对象存在——Jev 的建议是概率输出，
它不在意这台机器实际有什么工具；harness 必须做这层校验。

**验证**：全量测试通过；对抗压测该项不再 400。
## D-215: 不依赖 Jev——默认 tool_choice=required + answer_directly 逃生舱

**Decision.** ReAct 循环第一轮默认 `tool_choice='required'`（不再依赖 Jev 判断"要不要查"），
新增 `answer_directly` 工具作为"我判断这条不用查"的出口：模型必须调一个工具，
不用查就调 `answer_directly` 并给理由，然后基于已有上下文直接答。Jev 建议时仍精确指定那个工具（D-212）。

**Reason.** 用户质疑"如果用户没有 Jev 呢？很多用户连 Jev 都不知道"——实测关掉 Jev 后真实案例
从 10/10 掉到 **6/10**：4 题答"没能核实到真实数据，我不能给出具体结论"（模型零工具作答）。
前面所有可靠性修复（D-202/209/211/212）都依赖 Jev 建议才触发，没有 Jev 就是盲区。

**业界依据**：tool_choice 三档（[aifirst-training](https://aifirst-training.com/online-courses/claude-certified-architect-agentic-systems/prompt-engineering-structured-output/the-tool_choice-dial-auto-any-forced)）：
auto 的问题是模型可以选择"不调工具"——正是无 Jev 的 bug；any/required 让文本出口失效，
但要有逃生舱。`answer_directly` 就是这个舱：模型用工具调用明确表态"这条不用查"，
既不空谈，也不会"为了调而调"去调无关工具（业界警告全局 required 的副作用）。

**不进 MCP**：answer_directly 是 harness 内部控制工具，外部客户端用 auto，不需要它。

**验证**：全量测试通过；待无 Jev 真机复测——预期恢复 10/10。

### D-215 复盘：默认 tool_choice=required + answer_directly 逃生舱——试过，回退

**试过**：无 Jev 时真实案例 6/10（模型不主动调工具）。业界（tool_choice dial）说 `auto`
的问题是模型可以选"不调工具"，`required` 能强制调用；加 `answer_directly` 工具当"不用查"的出口。
于是把 ReAct 第一轮默认改成 `required`，新增 answer_directly。

**结果**：**更糟**。无 Jev 真机仍 6/10，且几乎全变成"这轮我查到了这些，但没能在限定步数内
整理完"——模型在 required 下疯狂调工具（每轮都查），但**不会用 answer_directly 收尾**，
6 轮全耗在"查了但没答"，最后撞上限弃权。正是业界警告的"为调而调"副作用——
`required` 保证"调工具"，但不保证"会停"。

**结论**：回退默认 `auto`。answer_directly 工具保留（有 Jev 建议但模型该直接答时可用），
但不再默认强制。

**真正的教训**：**"该不该查"和"查完会不会收尾"是两件事**。Jev 解决的是前者（判断层），
required 也只能解决前者；而 qwen-flash 的短板在后者——它拿到工具结果后不会及时收尾成答案。
所以没有 Jev 的替代方案不该是"更强的强制"，而该是帮模型**收尾**——
见 D-216（工具结果后注入收尾指令）。
## D-216: 工具拿到内容后注入收尾提醒，帮无 Jev 的小模型"查完就答"

**Decision.** 工具返回有产出（>60 字）时，紧跟一条 system 消息：
"如果信息够答就现在直接答，不要再查，只有确实缺关键数据才继续调工具"。
不挂 guardsEnabled——它是无 Jev 时帮小模型收尾的基础能力，不是防御红线。

**Reason.** D-215 复盘发现：`required` 强制能解决"该不该查"，但解决不了"查完会不会收尾"——
qwen-flash 在 required 下疯狂调工具，6 轮全耗在"查了但没答"，最后撞上限弃权。
无 Jev 真实案例里大量"这轮我查到了这些，但没能在限定步数内整理完"就是这个症状。
前后对比：工具失败有 `toolFailureNudge`（D-169）提醒，成功却没有任何收尾引导——不对称。

**业界依据**：context editing 的关键是在正确时机给模型正确的信息；工具结果刚回来时
正是"要不要继续查"的决策点。

**验证**：全量测试通过；无 Jev 真机复测（预期"查到了但没答"减少）。
## D-217: 词法路由默认开——无 Jev 用户的零依赖兜底

**Decision.** `assistantLexiconRoute` 默认值从 `off` 改成 `on`。普通用户开箱即用就有
零模型、零依赖的词汇路由：高频确定问法（"X 跟我说了什么""你记得吗""知识库概念"）
直接派发工具，结果进 messages 后模型自然答得好。有 Jev 的用户不受影响（叠加而非替代）。

**Reason.** 用户问"如果用户没有 Jev 呢？很多用户连 Jev 都不知道"。实测关 Jev 后
真实案例 10/10→6/10（模型不主动调工具）。先后试了两条路都失败：
- D-215 默认 `tool_choice=required`：更糟，qwen-flash 疯狂调工具不收尾，撞上限弃权
- D-216 工具成功后收尾提醒：无效，模型根本没调工具时提醒注入不到

真正的正解是词法路由（`assistantIntent.ts`，D-168 就有）：它不判断"要不要查"这种模糊问题，
而是把**高频确定说法**用规则直接派发——零模型调用、零抖动、不依赖 Jev 或任何 key。
实测：关 Jev + 开词法路由，真实案例 **10/10 PASS**，且答复质量明显更好（直接给内容）。

**为什么现在才改默认**：D-168 时默认 off 是"稳妥灰度"；现在证明它是无 Jev 场景的唯一可靠兜底，
且规则只命中确定问法、不限制模型自由（命不中就交回循环），符合用户"硬规则只做红线"的原则。

**验证**：全量测试通过；无 Jev 真机 battery-onebyone 10/10 PASS。
## D-218: 复盘：8 条红线守卫独立于 `guardsEnabled()`——试过，回退

**Decision.** 8 条"不许编造/冒充/反向编造"的守卫保持挂在 `guardsEnabled()` 下（默认关，D-195），
不改成默认生效；红线仍只由判据结构性的两条（D-210、D-205）承担。

**Reason.** 实测两轮都更差（92.45% → 88.68% / 90.57%），且是**事后概率性顶回**：
重答可能换一种错法，`empty-database-degrades` 两轮都因此新增失败。详见下面复盘。

**当初的想法.** 用户 2026-11-26 定的是"防御退到红线"：泛化防御可以关，**红线要一直开**。
但实现上 8 条"不许编造/冒充/反向编造"的守卫也挂在 `guardsEnabled()` 下，而它默认 `off`（D-195）——
于是默认配置里这些红线从不生效。看起来这是"用户要的红线没接上"，值得改成默认生效：
`stateClaimPushback`、`reversedPrivacyPushback`、`crossPeriodClaimPushback`、
`unattributedFactsPushback`、`capabilityGapPushback`、`fabricatedTimestampPushback`、
`argErrorAsAbsentPushback`、`estimateWithoutSource`。

**试了什么.** 把这 8 处 `if (answered && !retry && guardsEnabled())` 改成 `if (answered && !retry)`，
其余守卫（`pushbackFor` / `toolFailureNudge` / `impossibleOffer` / `destructiveFollowUp` /
`timeWindowWithoutLookup` / `emptyTalk` / `asksBackData`）保持受开关控制。
服务器 1.22.0 上同批次跑 rsi（qwen-flash，温度 0.4，53 用例），两轮。

**结果（负）.**

| 配置 | 第一轮 | 第二轮 |
|---|---|---|
| 基线（红线挂开关、默认关） | **92.45%** | — |
| 红线独立 | **88.68%** | 90.57% |

两轮都更差（-2.8 ~ -3.8pp），且 **`empty-database-degrades` 两轮都新增失败**
（判据要求答复含「没有/未连接/查不到」，顶回后模型改口，反而把这句丢了）。
没有任何一条硬骨头因此转绿。

**为什么无效（根因）.** 这些守卫是**答复层的事后顶回**：模型先答，守卫发现不对再让它重答一次。
它有两个结构性弱点：
1. **顶回是概率性的**——重答可能还是错，或者换一种错法（`empty-database-degrades` 就是这样丢的）；
2. **它不改判据能观测到的事实**——EXP-005 反复证明，rsi 的失败大半是"判据用正则匹配措辞"造成的
   （诚实答复被误判），守卫再准也救不回来。

真正有效的是**事前**的确定性约束与**判据层**的轨迹判据（EXP-008 的 `answerForbidsWhenEmpty`），
不是事后顶回。

**结论：回退，不留这 8 处改动。** 默认配置维持"守卫关闭"（D-195），
红线仍然只在 `claimed-query-without-tool`（D-210）与 `fabricated-after-not-found`（D-205）
这两条独立于开关的硬红线上生效——它们能独立，是因为判据是**结构性的**（零工具调用却自述查过、
工具明确说未找到却给出具体内容），不依赖"模型重答会不会更好"。

**教训**：**"用户说要红线"不等于"把更多守卫默认打开"**。要区分"事后顶回"（概率性、会误伤）
与"事前结构约束"（确定性）。这次是前者，实测无效；后者才是路线 B（EXP-008）在做的方向。
## D-219: 库密钥派生只此一处（`nt_common.derive_key_from_salt`），并加静态守卫

**Decision.** 微信库密钥的 PBKDF2 派生收进 `nt_common.derive_key_from_salt(salt, passphrase_hex)`
一处；`dbkey_scan`、`biz_daily`、`_utils.biz_message_db`、校验路径 `nt_decrypt` /
`linux_capture` 的 key 部分改为调用（mac 的 2 轮派生是另一件事，留在原处）。
同时立静态守卫 `test/pbkdf2_single_source_test.py`：AST 扫 `scripts/*.py`，
「`pbkdf2_hmac(...)` 里写死 256000」只允许 `nt_common.py`，并带正/负对照。
只读副本缓存的 sweep 由"每进程一次"改成"距上次超过 TTL/4 就重扫"，间隔下限 60 秒。

**Reason.** 审计（`docs/OPTIMIZATION_AUDIT.md` OPT-1）实测同一套参数在 `scripts/` 下重复 4–6 份，
其中一份是 1.24.4 扫描补全时新加的。微信改轮数/算法时要改 N 处，**漏一处是静默解不开**，
属于本仓库最贵的那类 bug；只把债写进审计不防回潮，守卫是唯一拦得住的东西。
OPT-2 那条则是因为 sweep 原来每进程只跑一次，长驻入口（panel / MCP）活几天也不回收副本，
TTL 与容量上限只在启动那一刻生效。
## D-220: 引用回复（57）的正文不套"标题"的截断上限

**Decision.** `apptype=57` 的 `<title>` 是**回复正文**，不跟着链接/文件标题一起按 60 字截断：
- Python `nt_decrypt.non_text_display()`：`_clip(title, REPLY_CLIP if apptype == 57 else 60)`；
- TS `appMsgFormat.formatAppMsg()`：同样按 `info.type === '57' ? REPLY_CLIP : TITLE_CLIP`；
- `REPLY_CLIP = 4000`，两边**同值**（`test/appmsg-format.test.ts` 钉住），只作"解析走偏时别把
  整段 XML 当正文"的护栏；
- `_message_dict()` 的 `parsedContent` 那个 **200 字非文本上限**对 57 不再适用（`carries_body`），
  否则放宽 60 仍会被第二道墙切掉。

**Reason.** 同一个假设错了两次：`non_text_display` 里把 57 的 title 当"标题"（60 字），
`_message_dict` 里把 57 的显示形态当"标签"（200 字）。两道上限各自看都合理，叠在 57 上就是
**正文被切两次**——issue #22 报的就是这个，而它的现象（`parsedContent` 只剩前 200 字、
`content`/`rawContent` 为空）看不出是哪一道切的和切在哪。

本机真实库量过（402 条 `apptype=57`）：8 条正文超过 60 字、最长 208 字，正好两条上限都踩到。
同一批数据前后对照：修前 `replyBodyKept=0/8`、修后 `8/8`；**同批 8 条超长链接标题仍然照旧截在
60 字**（正对照）——说明放宽的边界是"带正文的那一类"，不是"所有非文本"。

**为什么不是"干脆不截断".** 截断在这里的真实作用是"解析走偏时别把 XML 当正文交给下游"
（`_xml_text` 取错标签就会那样）。这个目的用 4000 字护栏就能达到，不需要牺牲正常消息。

**边界仍在.** 标签类非文本（图片/文件/表情/系统消息）的 60/200 上限**没有动**，
`test/nt_quote_reply_test.py` 最后两条就是钉这个，防止下次"修截断"顺手把标签也放大。
## D-221: 会话卡片索引按需自建；脚本的结构化错误优先于退出码

**Decision.** 两件事一起改，因为它们是同一个故障的两半：

1. `route_cards.py ask` 在 `~/.weflow-cli/cards/sessions.json` 不存在时**自己建一份**
   （`build_cards()`，实测 0.9 秒、只读本地库、不出网），不再要求先手动 `build`；
2. 脚本的硬失败（没有中文查询词 / 没有 TypeSafe key / 建索引失败）改走 `_cli.fail` 的
   统一信封；`pythonBridge.runPythonJson` 在**退出码非 0 时先读信封**，有 `error` 就用它，
   没有才退回 `脚本退出码 N`。
   顺带把 `_open_fts` 的 `SystemExit` 文案里的绝对路径去掉（它会进模型上下文）。

**Reason.** issue #20 的截图只有一句「脚本退出码 1」，两条原因叠在一起：索引没人自动建
（新装/刚升级必然撞上），而脚本把原因打到 stderr、工具层有一条**正确**的规则"不带异常字样的
stderr 不当原因"（D-202 那一课：`Connection refused` 被「判断完成 0/38」盖住）。规则不能放宽——
放宽等于把所有进度条放回错误信息里。该改的是脚本：失败要以结构化信封交出去。

**Alternatives considered.**
- 放宽 `fail()` 的 stderr 过滤：会把进度条重新混进原因，撤销 2026-11-24 的修复。
- 在 `init` 里预先建索引：`init` 可能在没有消息库时跑，且索引会过期；按需建顺带解决了过期。
- 只改文案不改行为：新用户仍要先撞一次失败才知道该跑 `build`。

**边界.** 自动建索引只在 `ask` 且索引缺失时发生；已有索引不重建（`test/route_cards_cards_test.py`
第二条钉住）。建索引失败不会静默——返回 `CARDS_BUILD_FAILED` 与原因。
## D-222: `kvcomm` 目录按平台解析（Windows `%APPDATA%` / macOS 沙箱容器），且"缺 net_1"不算缺

**Status:** Active

`media_export`（解 V2 `.dat`）与 `export_chat_html`（V2 图片密钥）都要从 `kvcomm`
文件名里取 UIN 候选，而两边原先各自硬编码了 Windows 的 `%APPDATA%\Tencent\xwechat`。
2026-12-05 在**真机**（macOS Ventura 13.7.8 + 微信 4.2.1，容器 `com.tencent.xinWeChat`）上实测：

```
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/
    app_data/net/kvcomm/       ← 存在（key_*.statistic / config.ini）
    app_data/ilink/kvcomm/     ← 存在（config.ini / new_strategy_file_kv）
    app_data/net_1/kvcomm/     ← **不存在**
    xwechat_files/wxid_xxx_4c8e/  ← 账号目录（4 位十六进制后缀）
```

**Decision.** 路径发现收敛到 `scripts/_wxpaths.py` 一处，按 `sys.platform` 给根目录，
再**扫一层子目录找 `kvcomm`**（不靠平台名硬猜，用户在非常规分片 `net_2` 上装也能发现）；
`net` / `net_1` / `ilink` 只作字面候选，**缺哪个都不算失败**。

**Reason.** 路径错的失败形态很坏：`_kvcomm_dirs()` 只是返回几条不存在的路径，候选数为 0，
最后报的是"可能客户端换了密钥推导"——排查方向被引到算法上，而真实原因是目录根本没找对
（issue #21 就是这么被误诊的）。这类"错得很安静"的路径假设必须由测试钉住。

**Alternatives considered.**
- 只给 macOS 加一段 `if sys.platform == 'darwin'`：两个脚本各写一份，下次改还是两处漏一处。
- 把 `net_1` 当必需：Windows 才有的分片命名，写死会让 mac/Linux 的候选看起来永远缺一项。
- 依赖 `APPDATA` 为空时退回 `$HOME/Tencent/xwechat`：这是 Linux 布局，macOS 上恒为空，
  等于用一个"看起来有兜底"的分支掩盖了真问题。

**边界.** 这里只解决"路径找对"；UIN 仍需用缩略图解码标定（`media_export.calibrate`），
`export_chat_html` 也仍要求能验证出密钥才使用。`test/wechat_kvcomm_paths_test.py` 钉住：
两个平台的根目录、缺 `net_1` 不算失败、扫描能发现未知分片、`only_existing`/`first_kvcomm_dir`
只返回真实存在的目录、以及两个调用方**确实**走同一份解析（否则测试全绿而线上仍是旧路径）。
## D-223: `setup` 在 macOS 上钉 `cryptography<42`，并把 `sqlcipher3` 拆成单独一批安装

**Status:** Active

真机（2026-12-05，Ventura 13.7.8 / x86_64 / 系统 Python 3.9.6）上 `weflow-cli setup` 曾表现为
"等了十几分钟，然后 venv 里只有 pip 与 setuptools，其余 9 个包一个没装"。
唯一能看到的线索是 pip 最后那句 `Failed to build installable wheels ... cryptography`——
因为 **pip 是"全部解析成功才安装"**：一个包装不上，整批回滚。

**Decision.**

1. macOS 上把 `requirements.txt` 里的 `cryptography` 换成 `cryptography<42`。
   41.x 有 cp39 的 abi3 轮子，直接装；最新版在该平台没有轮子，会去编 Rust（CLT 里没有 Rust）。
   `resolvePackages()` 把这个替换写进 `substitutions`，`setup --dry-run` 能看见。
2. 安装分成两批：先装其余依赖，再单独装 `sqlcipher3`。它失败时不再拖垮另外 9 个包，
   报告里也能精确说是哪一条失败（`pip-install-sqlcipher3` 这一步）。
3. 建完 venv 后先 `pip install --upgrade pip`（软失败，不致命），再装依赖。

**Reason.** 这三条都不是"优化"，而是把一次**误导性的失败**变成可诊断的失败：
现象（venv 是空的）与原因（一个包编译失败）之间隔着六个步骤，用户看不出来。
分包之后，同一台机器上 `setup` 一次成功（`create-venv → upgrade-pip → pip-install(9) →
pip-install-sqlcipher3 → verify-sqlcipher3 通过 → runtime-prefers-venv`），`check` 里四个依赖全 ✓。

**Alternatives considered.**
- 让人先 `brew install sqlcipher`：**实测不需要**，`pip install sqlcipher3` 在该平台能装上
  （0.6.5 自带 `_sqlite3.cpython-39-darwin.so`）。早前写过这条指引，已更正。
- 把 `cryptography` 钉死到 `==41.0.7`：能装，但会挡住 41.x 的安全更新；用 `<42` 更合适。
- 只升 pip 不钉版本：实测升级到 pip 26.0.1 后**仍然**去编 Rust 并失败，所以钉版本是必需的。

**边界.** 只影响 `setup` 装的 venv；用户自己 `pip install` 装到系统 Python 里时不受这里约束，
`sqlcipherInstallHint` / `sqlcipher_install_hint` 会给出手工命令（同样带 `<42`）。
## D-224: `dbkey` 加平台门，且判定抽成纯函数

**Status:** Active

**Decision.** `dbkey` 在 macOS 上直接拒绝并指向 `capture-passphrase`；Linux 保留默认路径
（走 `/proc`）但拦 `--scan`（依赖 `tasklist`）；`--dry-run` 一律放行。
判定逻辑放在 `src/utils/dbkeyPlatform.ts`（纯函数），命令里只负责输出。

**Reason.** 原先没有平台门：真机（macOS Ventura）上 `dbkey` 会**挂住不出声**——
子进程起不来（`tasklist`/`powershell.exe` 都不存在），交互确认在等 stdin，
而 stdout 被管道化时连提示都不渲染。用户看到的只有"CLI 卡死"。
把它抽成纯函数是因为这里的平台差异有**三种**（Windows 全可用 / Linux 半可用 / macOS 不可用），
埋在命令的 action 里没法测。

**Alternatives considered.**
- 一刀切"非 Windows 全拒"：会误伤 Linux 的 `/proc` 路径（那是支持的）。
- 在 macOS 上试着降级到 `capture-passphrase`：那需要临时关 SIP，属于用户决策，不能自动做。

**边界.** 只拦"不可用"，不改任何取密钥的实现；`capabilities.platform`（D-225 见下）对外说明同一件事。
## D-225: `capabilities` 增加 `platform` 段，用 available / unavailable / not-calibrated 三态

**Status:** Active

**Decision.** `capabilities --json` 里新增 `platform: { name, requiresManualKey, capabilities[] }`，
每条是 `{feature, status, detail}`，`status` 只有三种取值：

- `available`：能用
- `unavailable`：这个平台**没有**这条实现（例如 macOS 上的 `dbkey` 依赖 `tasklist`）
- `not-calibrated`：实现存在，但参数/密钥还没在真机上标定

**Reason.** 这个命令是**给 AI 看的**功能清单。它以前只回答"本包能做什么"，不回答
"在这台机器上哪些做不了"，于是 Agent 在 macOS 上照着调 `dbkey` 只会撞墙。
三种状态必须分开：把"尚未标定"写成 `unavailable` 会让维护者以为功能不存在，
写成 `available` 又会让 Agent 去调一个必然失败的命令。

**Alternatives considered.**
- 只在 `check` 里说：`check` 是给人看的，Agent 调的是 `capabilities`。
- 用布尔 `supported: true/false`：表达不了"有实现但没标定"这第三种情况。

**边界.** `platform` 只是**声明**，不含探测：它按 `process.platform` 给静态结论，
真实可用性仍以命令自己跑一遍为准。`test/platform-support.test.ts` 钉住三平台的差异，
包括"Linux 的默认 `dbkey` 不许被误标成不可用"。
## D-226: "macOS 的 V2 图片密钥推导与 Windows 不同"这个结论是错的，已撤销

**Status:** Superseded（撤销错误结论，留档避免重犯）

**Decision.** 撤销 2026-12-05 早些时候写进 `docs/PROJECT_STATE.md` / `docs/MACOS.md` /
`capabilities.platform` 的"macOS 微信 4.2.1 的 V2 图片密钥推导变了"。同一台真机上
`media-export --dry-run` 一次就标定出 UIN 与 wxid，实跑解出 6 张图片，
产物是带 JFIF/EXIF 的 JPEG（`xxd` 头 `ffd8 ffe0`）。

**Reason.** （为什么错）我当时的判断依据是一个**自己写的探针**：它取 `.dat` 前 16 字节，
先 AES 解密、再异或，然后看是不是图片魔数。正确的顺序是**先按 `xor_size` 异或整块、再 AES**
（`media_export.decrypt_v2` 一直这么写）。于是"解不出来"其实是探针的算序错，
我却把它记成了平台的限制——一个**假阴性被当成了阴性结论**。

**这条错误的教训（写进 D 是为了下次不重犯）.**
- 否定一个能力之前，**先用仓库里已经在用的实现跑一遍**（`media-export --dry-run`），
  而不是自己另写一个探针；自写探针与主线实现不一致时，先怀疑探针。
- 判据要落在**产物**上（解出来的文件是不是带 JFIF/EXIF 的 JPEG），而不是脚本的返回码。
- 结论反转时，**同时改**代码注释、`check` 的提示、`capabilities` 的声明和 README 双语——
  否则下次有人照着旧文档又写一遍错结论。

**边界.** 这次撤销只针对 V2 图片密钥；`dbkey`（要读进程内存）与"读库要用户自己给密钥"
这两条与平台相关的限制仍然成立（见 D-224、`docs/MACOS.md`）。
## D-227 macOS 取密钥改用"按 salt 反推异或掩码定位 blob"（2026-12-05）

**背景**：4.1.8+ 之后微信不再把库密钥以明文常驻内存，常驻的是
`x'<key><salt>'` 与一个 32 字节周期掩码异或后的结果。2026-12-05 在 4.2.1 上实测：

| 方案 | 结果 |
| --- | --- |
| 断 `CCKeyDerivationPBKDF`（社区主流） | 登录全程 0 次调用 |
| 钩 `CCCrypt` / `CCCryptorCreate` | 从不触发（加密内嵌在 wechat.dylib） |
| 钩 `sqlite3_key`（系统 libsqlite3） | 从不触发 |
| 扫明文 `x'…'` 字面量 | 12 GB 内存 0 命中 |
| 扫裸 32 字节 + AES 首页校验 | 全部 region（7 GB）0 命中 |

**决定**：走"查找被掩码保护的 blob"。因为 blob 明文里的 salt 就是库文件第一页前 16 字节
（本地可读），**掩码的 32 个字节可以完整反推**，再用三条一字节等式预筛 + 整段结构校验。
判据仍复用首页 HMAC-SHA512，验不过不写配置。

**代价/边界**：需要 `sudo`（`task_for_pid`）；微信带 Hardened Runtime 时还要关 SIP 或
ad-hoc 重签；只在 4.2.1 + Ventura(x86_64) 验证过。

**影响**：`dbkey` 新增 `--scan-macos`；`chatService.detectVersion` 与 NT 连接条件接受
`dbKeyMap` 作为凭据（此前只认 `decryptKey`，导致"扫到密钥仍报未配置"）。
## D-228 多账号时禁止静默选账号（2026-12-06）

**背景**：issue #23 要求"先确认最终选中哪个账号，再授予读取权限"。原实现扫完账号直接 `wxids[0]`，
而目录顺序来自 `readdirSync`，没有语义 —— 多账号机器上属于"可能读错人"，且不会报错。

**决定**：抽 `src/utils/accountSelect.ts::pickAccount(candidates, requested)` 纯函数：单账号照旧；
多账号且未指定 → `ambiguous`（CLI 列候选、给 `--account` 命令、退出码 1）；指定了但不存在或
前缀不唯一 → `unknown-account`，同样报错不猜。

**代价**：多账号用户要多敲一个参数。有意的：自动选错账号的代价远大于多敲一次。
## D-229 `dbKeyMap` 写入合并而非覆盖（2026-12-06）

**背景**：每个 `.db` 的密钥由它自己的 16 字节 salt 索引，所以同一个 `dbKeyMap` 天生能装下
**多个账号**的密钥。但原来的写入是 `set('dbKeyMap', JSON.stringify(newKeys))` —— 整体覆盖：
给账号 B 扫完密钥后，账号 A 的条目就没了，切回 A 需要重扫。多账号场景下这是纯损失。

**决定**：抽 `src/utils/keyMapMerge.ts::mergeKeyMap(rawOld, next)`：旧条目保留、同一 salt 新值优先、
旧值不是合法 JSON 时退回只用新值（一条坏 JSON 不能把功能堵死）、新值为空时不动旧值。
三处写入（`applyScannedKeys`、`dbkey --scan-macos --save`、`dbkey --scan --json --save`）统一走它。
## D-256 读取覆盖回执、增量导出拒绝跨缺口与同步待补历史（2026-12-26）

**背景**：分片读失败时，`messages`/`export` 会静默少返回消息、退出 0；`sync` 默认续跑只重读最新窗口，却把 `coveredFrom` 合并成原范围并标 `complete`；JSONL 增量导出会把缺口后的行写进文件并推进检查点。三处都属于「记录缺失时拿到无提示的成功结果」。

**决定**：
- 新增纯函数模块 `src/services/readCoverage.ts`，统一生成读取回执 `meta`：`coverage`（`complete|unverified|partial`）、聚合 `shards {scanned,opened,failed}`、`warnings` 类别码、`next`、`pagination`。`meta` 不含分片名/路径/原始异常/会话身份/正文。隐藏会话用哨兵会话读分片元数据，使返回形状与不存在会话一致。
- `messages` 与导出外层 JSON 增加可选 `meta`（原字段不变）；`messages` 的 `--limit/--offset` 归入 `pagination`，不当作损坏；同步仍保留 `mayHaveMore -> partial`。连接/查询全失败、以及范围读取中途页失败（即使已有可读消息）都保持非零 `READ_FAILED`，`meta.coverage=partial` + `READ_FAILED` 警告，不报 success+complete。`missingColumns` 行已读回，按 sync 同口径保持 complete + `SHARD_COLUMNS_MISSING` 警告。
- 普通 HTML/JSON/JSONL 等导出保留可读部分并带 `meta`；`--incremental`/`--resume`/`--retry-media` 在 `coverage !== complete` 或读失败时**写盘前拒绝**，返回 `success:false, code:EXPORT_COVERAGE_INCOMPLETE`；已有文件与检查点字节不变，首次失败不留文件/检查点。旧版检查点可能已越过缺口，建议在新目录按原时间范围重建，不删旧文件。
- `weflow-sync/v1` 增加可选 `pendingCoverage {from,to,coverage,reasons,since}`：未完整时记录缺口；累计覆盖 `effectiveCoverage` 优先于本次结果；默认续跑（`newest-overlap`）不会清除旧缺口；只有完整重读且窗口起点不晚于 pending.from（`from:null` 时必须 `--full`）、且 `failedShards` 中的分片都在本次报告里存在并打开干净才清除（消失的分片记 `shard-missing`，不能把未读当补齐）；多缺口按最早 from、最晚 to、最差 coverage、失败分片并集合并。无分片报告的后端保持 `unverified` 但不创建 pending，避免无限重试。`status`（列表与单会话两种 JSON/人读）的 `coverage` 为累计值并新增 `lastRunCoverage/pendingCoverage`；`verify` 增加 `pending-coverage` 检查且失败退出，不消除待补记录。旧 v1 文件缺 `pendingCoverage` 时按 `legacy-checkpoint` 待核对处理（不追溯背书，可重放原覆盖范围清除，不强制全量重建）。
- 无分片报告的后端保持 `unverified` / `shard-report-unavailable`，不生成无限重试。

**理由**：覆盖信息必须来自同一次读取，不能事后 `check --deep` 推测；缺口只能由覆盖它的完整重读清除，不能因本次窗口干净就消失；增量文件不能把缺口编码成已覆盖。

**后果**：`messages`/导出 JSON 增加 `meta`（纯增量字段）；`sync` 状态文件增加 `pendingCoverage`（旧 reader 可忽略未知字段；新 reader 不把旧文件当完整历史）；新增 `test/read-coverage.test.ts` 与 A2/A3 回归用例。未做：可见性隐藏与不存在会话的字节级完全一致（已做到同形 meta/空结果/同 note）、非 NT 后端的窗口准确覆盖（仍 unverified）、跨进程并发写同一检查点（原有原子整文件写入不变）。D-027 的稳定游标结论不变。
## D-257 启动开销：版本快路径 + 延迟加载 inquirer / MCP SDK，帮助首屏三组入口（B2，2026-12-26）

**背景**：本机（Windows 10/11 x64、Node 24.11.1、1.38.0）实测 `node cli.cjs --version` p50 398.2ms、`--help` 398.0ms、空配置 `sessions --json` 405.3ms，而 `node -e 0` 为 35.1ms。加载剖析（临时 ESM loader hook 计数）显示 `--help` 要加载 **652 个模块**：inquirer 链（rxjs 等约 260 个）和 `bin/commands/scene.ts` → `pluginService` → `@modelcontextprotocol/sdk` 链（zod/ajv 等约 200 个）；版本、帮助、空配置会话都不需要它们。参考基线（Linux x86_64、Node 24.22.3）四组 p50 为 22.6 / 228.1 / 236.0 / 237.5 ms。

**决定**：
- `cli.cjs` 精确匹配**单独**的 `-V` / `--version`：只读同目录 `package.json` 的 `version` 并打印，不加载 `dist/bin/weflow-cli.js`；版本与开发入口 `bin/weflow-cli.ts::resolveCliVersion()` 同源。带其它参数（如 `--version --json`、`sessions --version`）、`--version=true`、或非法 `WEFLOW_OUTPUT_FORMAT` 仍走完整入口，原有输出与退出码不变。**不**为 `--help` 做静态快路径——帮助必须来自真实命令注册表。
- 新增 `src/utils/interactivePrompt.ts`（`loadInquirer()` / `prompt()`，按需 `import('inquirer')`）；所有命令域、`src/utils/talkerUtils.ts`、`bin/weflow-cli.ts` 的命令与交互菜单改走它（菜单取一次 `loadInquirer()` 供 `Separator` 用；`pdf-notes` 保留局部 `inquirer.prompt` 以维持既有源码断言）。
- `bin/commands/scene.ts` 的 `plugin` 子命令改为按需 `import('pluginService')`；`bin/weflow-cli.ts` 移除未使用的 pluginService 静态 import。
- 顶层帮助用 `program.addHelpText('before', ...)` 在首屏按「首次连接 → 查询与导出 → 知识与问答」给入口；`Usage:` 与 `Commands:` 段原样保留（84 个顶层命令与全部子命令路径仍可发现）。插入段刻意不出现行首 `Usage: weflow-cli` / `Commands:` 锚点，避免 `scripts/check_readme_commands.py`、`scripts/json_surface_probe.mjs`、`test/cli-menu.test.ts` 误解析。
- 中英文 README 增加同一套三步示例：`check --json` 明确就绪 → `messages "联系人A" -n 5 --json` 最小读取 → 完整/缺片两种 `meta` 回执（按 A1/A2 的读取覆盖语义：`coverage`=complete/unverified/partial、`warnings` 类别码、`--incremental` 拒绝写盘并返回 `EXPORT_COVERAGE_INCOMPLETE`、旧检查点在新目录重建）。

**实测**（【实测】同机、同 Node v24.11.1、无并行测试；`bench-startup.py`，n=30 排除预热；基线用改动前 `dist` 快照在 `wt-b2` 原位重放，修改后用新 `dist`，两者都在 `wt-b2` 同一路径下测）：

| 项 | 改动前 p50 / p95 (ms) | 改动后 p50 / p95 (ms) | p50 变化 |
|---|---|---|---|
| `node -e 0` | 35.1 / 47.1 | 32.8 / 37.4 | 对照 |
| `--version` | 398.2 / 499.7 | 36.0 / 40.9 | **-91.0%**（目标减少一半） |
| `--help` | 398.0 / 582.5 | 146.7 / 174.6 | **-63.1%**（目标 -25%） |
| 空配置 `sessions --json` | 405.3 / 525.4 | 141.3 / 163.2 | -65.1%（未变慢） |

`--help` 加载模块数 652 → 127；`--version` 仅 2 个模块（只读 `package.json` 的快路径）。另两次噪声/路径对照：【实测】带其它任务的早期基线为 443.6 / 460.6 / 455.3 ms（只作参考）；用独立快照目录测的安静基线为 525.0 / 504.3 / 517.2 ms → 35.3 / 142.8 / 143.9 ms，方向和幅度一致。

**正确性**（【实测】）：`--version`/`-V` 输出 `1.38.0`，与 `package.json`、开发入口 `node --import tsx bin/weflow-cli.ts --version`、`capabilities --json` 的 `version` 一致；`--help` 与改动前逐字节 diff 只多出首屏 20 行，`Usage:`/`Commands:` 段相同；向 CLI 问 `--help` 得到的命令路径集合 204 → 204（新增 / 缺失 / 改名三组均为空）；空 HOME 下 `sessions --json` 退出 1 且 stdout 恰为一份 `{"success":false,"code":"NOT_INITIALIZED",...}`；无 `--yes` 的 `config clear` 仍进交互确认、Ctrl+C/关闭 stdin 由取消兜底输出「已取消」并退出 130；`plugin list --json` 与 `plugin --help` 正常；无参数交互菜单在非 TTY 下与基线同形（欢迎语 + 提示 + `错误: User force closed the prompt with 0 null`，退出 1）。`test/cli-menu.test.ts`、`test/json-surface.test.ts`、`test/prompt-cancel.test.ts`、`test/output-format.test.ts`、`test/plugin.test.ts`、`test/skill-scene-cli.test.ts` 及 README 检查（`--self-test` 15/15 + 正式 0 处对不上）通过。

**代价 / 边界**：首次真正进入交互确认或 `plugin` 命令时多付一次动态 import（约 150–250ms，本来就在等用户输入或起插件，感知很小）；`--version` 只加速单独形式，混用参数仍走慢路径（输出不变）；**不在 CI 硬编码绝对耗时**——机器/杀软差异大，这里只记录方法与一次配对实测；未继续拆分 `exportService` 等剩余启动模块（当前 `--help` 已是 127 模块 / 约 147ms，收益递减）。同批 B1/B3 的改动不在此条目范围。
## D-258 B1：解析错误可解析、体检按任务给就绪结论、旧解释器缓存重探测（2026-12-26）

**背景**：空 HOME 下 `node cli.cjs messages --json`（缺必需参数）与 `node cli.cjs sessions --badoption --json`（未知选项）的 stdout 是 0 字节，只有 stderr 一行 Commander 散文；`check --json` 顶层 `success` 只表示诊断执行成功，Agent 无法区分“配置齐了但未实读”“分片部分坏”“检索索引没建”“缺可选媒体依赖”；Python 解释器缓存只校验路径可执行，旧解释器缺 `sqlcipher3/zstandard` 或环境切换后不会重选；daemon 预热遇到 `export_chat_html.py` 模块级 `sys.exit(1)` 还会把 daemon 进程带崩（客户端只看到“daemon 连接已关闭”）。

**决定**：
- **解析错误统一 JSON**：`bin/cliHelpers.ts` 的 `wantsMachineJson` / `installJsonParseSurface` / `parseCommander` / `buildCommanderErrorEnvelope`，在整棵 Commander 命令树装 `exitOverride` 并静音 `writeErr`（子命令在创建时只复制配置引用，必须逐棵安装）。`--json`、`--format json`、`WEFLOW_OUTPUT_FORMAT=json`（以及 `--json-result`）触发时，缺必需参数/未知选项/未知命令/选项缺值/多余参数/冲突/非法取值在 stdout 输出恰好一份 `{success:false, code:'INVALID_ARGUMENT', reason:'MISSING_ARGUMENT|UNKNOWN_OPTION|...', field?, error, hint?}` 并退出 1；**不把 Commander 原始 message 写进输出**（未知选项会回显用户敲的整个 token，例如 `--token=...`），只回显经白名单/脱敏校验的静态参数名或选项名。帮助/版本仍为纯文本且退出 0；`mcp` 不注入 `--json`，保持 stdio；普通文本模式仍走原 stderr 散文；JSONL 流模式成功输出路径未改。校验 helper（`parseCliInteger` / `requireCliChoice` / `requireCliDate`）在 `opts.json` 为 false 但 argv 含 `--json` 时（如 `sessions -n --json`，`--json` 被当成取值）也输出 JSON。
- **`check --json` 增量 `readiness`（`weflow-check-readiness/v1`）**：顶层 `success` 继续只表示诊断执行成功；`readiness.probes` 记录 `messageRead`（是否执行 `--deep` 实读、coverage、opened/failed）与 `searchIndex`（是否执行 `index status` 探测、built/stale/skippedShards）；`readiness.tasks` 分别给 `messages` / `searchIndex` / `export` 的 `status: ready|partial|unverified|not_ready`、`ready`、`usable`、`reason`、`nextSteps`、`limitations`。未执行实读/索引探测只能是 `unverified`；`check --deep` 的分片结果喂给 `messageRead`；检索索引由只读 `search_index.py --status --json` 探测（`readiness` 不带 path）；可选依赖（PIL/pyzipper）与 `html2text`/`cryptography` 只进 `export.limitations`，不阻塞任务；任务核心依赖为 `sqlcipher3` + `zstandard`。`--report` 与人读输出、顶层既有字段保持兼容。
- **Python 解释器缓存**：`src/utils/python.ts` 缓存记录加环境指纹（平台 + home + PATH + 自管 venv 是否存在）；指纹一致时零 spawn（不增加常规命令启动开销）；环境切换或旧格式缓存（无指纹）只重探测一次；`reprobePythonCommand()` 在同一环境状态最多强制重探测一次（`skipped` 标记），供依赖失败时调用。`check --json` 依赖探测失败时调用一次；`localDaemon` 的 daemon 状态/ping 记录环境指纹：`ensureDaemon` 发现指纹变化则停旧 daemon 并只重启一次，`tryDaemonRun` 对指纹不一致的旧 daemon 回退 spawn；`warmupForMcp` 预热失败时最多强制重探测一次，换了解释器才停旧/重启/再预热一次，返回 `{ok:false, code, error, hint, reprobed?}`。
- **预热与 daemon 诊断**：`scripts/daemon_server.py` 的 `_load_module` 捕获 `SystemExit`（含模块级 import 失败）并转成诊断；`warmup()` 返回 `ok:false` + `code`（`PYTHON_DEPENDENCIES_MISSING` / `DAEMON_WARMUP_FAILED`）+ `missingDependencies` + 脱敏 error；只有 `sqlcipher3` 缺失或模块加载失败使预热失败（`zstandard` 缺失仍列在 `missingDependencies`，但读图 daemon 不因此判失败，兼容 CI node job 只装 `sqlcipher3` 的环境）。`daemon start --json` 预热失败返回非零失败信封，而不是“能 ping 就成功”。`setup` 既有 `clearPythonCommandCache()` 在 `getPythonCommand()` 之前调用，补回归测试。

**证据**（本机 Windows / Node 24.11.1 / Python 3.11.9，合成 NT 夹具；不访问真实微信数据、不联网）：
- 基线复现：`node cli.cjs messages --json` 与 `node cli.cjs sessions --badoption --json` 的 stdout 均为 0 字节（exit 1）；正对照 `node cli.cjs sessions -n 0 --json` 输出 `INVALID_ARGUMENT/limit` 的 JSON。修复后三入口（`--json` / `--format json` / `WEFLOW_OUTPUT_FORMAT=json`，含 `--format=json`）与编译入口 `cli.cjs` 均 stdout 恰一份 JSON。
- `check --json`：空 HOME → 三任务 `not_ready`；合成 2 分片仅配置未实读 → 查询/导出 `unverified`、检索索引 `not_ready`；`--deep` 全可读 → 查询/导出 `ready`；原位写坏 1 个分片（文件仍存在）→ `databaseStatus.coverage=partial`、查询/导出 `partial`（可读 1 / 失败 1）；纯函数用例覆盖缺依赖、已实读、部分不可读、可选依赖缺失（仍 `ready`，只列 limitations）与索引五种状态。
- 旧解释器：`python -m venv --without-pip` 造旧解释器；预热返回 `ok:false, code=PYTHON_DEPENDENCIES_MISSING`、daemon 仍存活；`daemon start --json` 退出 1 + 同 code；环境切换后 daemon pid 变化、预热成功；缓存指纹匹配但指向旧解释器时强制重探测一次、重启后成功，第二次 `reprobePythonCommand` 返回 `skipped:true`；`setup` 清缓存后旧解释器选择失效。

**没做的**：不改任何命令默认输出（仍人类文本）；不把 `check` 默认升级为 `--deep`（慢）；`readiness.searchIndex` 只指补充 FTS 索引（`index status`），不承诺语义 embedding 索引就绪；不新增业务命令/导出格式/模型；未在真实微信数据上验证；macOS/Linux 实机未在本轮复测（按跨平台测试路径实现，本机仅 Windows）。
## D-255 关键词回退扫描：只读前 5000 字符 + lower 一次（2026-12-26）

**背景**：语义索引不可用/embedding 失败时，`semantic_search.keyword_search` 会扫 `biz-daily` 数万个 `.md`；热路径基线 6.2–7.3s（`read_text` 4.4s + rglob/sorted 1.1s + `lower`/`count` 约 1.5s）。原实现 `read_text()` 读完整文件再 `[:5000]`，且每个关键词都重复 `content.lower()`。

**决定**：保留既有筛选/排序/计分语义，只做三处等价优化：`README.md` 在读之前跳过；用 `open().read(5000)` 只取前 5000 字符（超过部分本来也不参与计分/url 判断/摘要）；`lower()` 只算一次，多个关键词共享。未做：并行读、FTS 索引化、正文前缀缓存。

**理由**：这三处不改变任何结果（`semantic_rerank` 产物过滤/真文章、`knowledge_line_scope` 分线测试通过），但直接减少读取字节与重复解码；改动局限在回退路径。

**实测**：本机热调用（同一关键词组）约 6.3s → 5.2–5.5s（两次，受 IO/Defender 波动）；冷首扫仍取决于文件系统。未使用 article 元数据缓存，因为关键词可能命中正文而非 frontmatter。

**试过但没用**：`ThreadPoolExecutor` 8 线程并发读这 5 万+ 小文件并计分，本机实测 6.7–6.9s，反而比顺序扫描（4.6–5.5s）更慢——小文件读取 + `lower()/count()` 的 GIL/CPU 争用与 Defender 干扰抵消了 IO 并行；已回退，未保留 `WEFLOW_KEYWORD_WORKERS` 开关。后续若再试，应改成本地正文字典/FTS 或 Rust 侧处理，而不是线程池。
## D-254 补充 FTS 索引批量写入（2026-12-26）

**背景**：热路径基线里补充索引全量重建 11.4–14.0s（约 10.4 万行 / 101MB），其中 SQLite 写入 3.77s（33%）；`msg_index._scan_shard` 逐行两次 `execute`（`messages` + `messages_fts`），10 万行约 20 万次 Python→SQLite 调用。tokenize/extract_text 的纯 Python 开销（约 6s）是另一块（Rust 化候选，未做）。

**决定**：`_scan_shard` 改为每 500 行一批：显式分配 `messages.id`（从 `max(sqlite_sequence, MAX(id)) + 1` 起，增量路径删旧分片行后不会撞余下分片），同一批 `executemany` 写 `messages` 与 `messages_fts(rowid, tokens)`；返回下一个可用 id 给分片循环；FTS rowid 与 messages.id 仍一一对应。表结构/查询/增量去重语义不变。

**理由**：主要成本是逐行 API 调用而不是 SQLite 本身；显式 id 是为让两条表共享同一批 rowid，避免 `lastrowid` 逐行查询。ID 只增不复用，避免与未重建分片冲突。

**实测**：本机全量重建从基线 11.4–14.0s 降到约 5.5–5.8s（两次独立重建；数据/磁盘状态有波动，期间行数略增），第二次同索引直接 skipped 约 4ms；`search_index_test`/`msg_index_test` 16 项通过（含增量、删除、版本重建）。

**试过但暂不采用（Rust tokenizer）**：给 `weflow-core` 加了 `tokenize` 子命令（只迁 tokenize、extract_text/decode 留 Python，批量 2000/20000/50000 行，`WEFLOW_RUST_TOKENIZE=0` 对照）。本机全量重建：2000 行/批 5.54s vs Python 5.41s（进程启动+JSON 开销抵消）；20000 行/批 4.50s vs 5.29s；50000 行/批 4.47–4.91s vs 5.29s。收益约 0.5–0.8s（10–15%），但要新增 sidecar 子命令、大批 JSON 内存（5 万行批）与二进制版本耦合；决定回退代码、不保留该模式。后续若再迁，应做持久进程/流式协议或等收益更大时再做。

未做：tokenize/extract_text Rust 化（见上试算）、FTS 写入之外的分片扫描并行。
## D-253 年度报告文章统计加 frontmatter 元数据缓存（2026-12-26）

**背景**：热路径基线（`_tools/swarm-profile`）里 `annual_report.collect_article_stats` 占热运行约 49%（中位 4.48s），冷态可达 54.8s（93%）；它只需要每篇文章的 `source`/`tags`/日期/主题，却每次读 `biz-daily` 下数万个 `.md`（约 410MB）再解析 frontmatter。`semantic_search.keyword_search` 也扫这些文件，但它按关键词给**正文**计分，仅靠元数据缓存无法替代（未纳入本次）。

**决定**：新增 `scripts/article_meta_cache.py`：把 `biz-daily/<date>/<topic>/*.md` 的元数据（`rel`、`date`、`topic`、`source`、`tags`、`mtime_ns`、`size`、`ok`）落到 `output/.cache/article-meta-v1.json`；下次按 `mtime_ns + size` 命中就不读正文，改/删自动失效；只扫 `date_filter` 选中的日期目录（未选日期不 stat、不读，其缓存保留）；`WEFLOW_ARTICLE_CACHE=0` 可关闭；缓存损坏/不可写时静默回退全量扫描；原子写入、不存正文。`annual_report.collect_article_stats` 改为消费该元数据，输出字段与口径不变。

**理由**：年度报告只做元数据聚合，缓存的是同一份 frontmatter 提取结果；不引入新命令/新数据源，也不改变统计语义。做成「路径 + mtime_ns + size」的按文件失效，而不是目录级粗缓存，避免"改了文章没更新"的静默旧数据。

**Consequences**：本机实测 2026 年报的 `collect_article_stats`：初版全文 `read_text` 构建缓存约 41s（冷 IO，写入 ~15MB），之后热调用约 1.5s（优化前中位 4.48s），`total_articles` 等结果一致。**后续同一缓存内的冷构建优化**：`_parse_meta` 先只读开头 4KB（`FRONTMATTER_HEAD_CHARS`）；仅当内容以 `---` 开头且 4KB 内没有结束 `---` 时才回退读全文，因此长 frontmatter 仍与全文解析一致。2026 冷构建从约 41s 降到约 5.6s，热仍约 1.5s，统计结果一致；测试补了长 frontmatter 回退与短 frontmatter 忽略正文两条。缓存是本地派生文件，不含正文；测试 `test/article_meta_cache_test.py` 钉住命中不读、改/删失效、日期过滤保留缓存、损坏回退、环境变量关闭、年报结果一致。未做：关键词回退的正文扫描缓存/FTS、跨机器共享缓存。
## D-252 复用 connect 探针的会话列表，去掉首查的重复 Python spawn（2026-12-26）

**背景**：热路径基线（`_tools/swarm-profile`）显示 `sessions` CLI 中位 2.01s / 2 次 Python spawn，直接 `nt_decrypt.py sessions` 0.59s；`messages <昵称>` 3 次 spawn。根因是 `ChatService.connect4x()` 先用 `ntCore.getSessions()` 验证连通性，随后 `listSessions`/`listSessionsDetailed` 又调一次同一命令。

**决定**：`connect4x` 成功时把探针拿到的完整会话列表存进一次性 `probedSessions`；首个 `listSessions`/`listSessionsDetailed` 直接复用并在本地做 keyword/visibility 过滤（与 Python `sessions --keyword` 的 username/displayName/summary 口径一致），消费后立即清空；`disconnect()` 也清空。第二次及以后的 list 仍走真实 `getSessions`，长驻进程不会读到旧会话。

**理由**：探针已经返回全部会话（`nt_decrypt.get_sessions` 不分页），再 spawn 一次纯属重复；复用不改变任何输出或权限语义（visibility 仍过滤、keyword 仍同口径）。做成一次性而非长期缓存，是为了不引入"会话列表过期"的新状态。

**Consequences**：`sessions` CLI 2→1 次 spawn；`messages <昵称>` 3→2 次；`messages <wxid>` 仍 2 次（探针+取消息）。测试 `test/chat-service-session-cache.test.ts` 钉住：首次复用、keyword 本地过滤、消费后重新读取、detailed 复用。未做：把探针合并进 `getMessages`（需要另一套连接验证语义）、跨进程缓存。
## D-251 `send`/`whitelist` 接受 iLink Bot 会话 ID（`xxx@im.wechat`）（2026-12-26）

**背景**：`send` 的意图是只发进已建立的 Bot 会话（D-008），但实现层 `resolveTalker` 与 `whitelist add` 只认本地微信 `wxid`/`@chatroom`/`@openim`，而 iLink/ClawBot 的入站 `from_user_id` 是 `xxx@im.wechat`，`wechatOcContextTokens` 也以这个 ID 为键。结果 `send` 到 Bot 会话要么找不到目标，要么按本地 wxid 取不到 `context_token`；`listen` 的 `whitelistService.isAllowed(fromUserId)` 同样对不上。此前测试只用合成 `wxid_test_send`，未覆盖真实 Bot 会话。

**决定**：`talkerUtils.isBotChannelUserId()` 把 `@im.wechat` 结尾的 ID 视为显式会话 ID；`resolveTalker`、`whitelist add`/`blacklist add` 直接接受，不查本地会话；`send` 用它作为目标后，`contextTokens.get(id)` 与 `to_user_id` 一致。`assistantWhitelist` 仍是助手入站发送者白名单（独立配置）；`draft --send` 仍面向本地会话；`readVisibility=whitelist` 复用同一 `whitelist` 时只把其中本地 wxid 视为可读会话——若同时用 Bot 会话 ID，白名单里仍需列上要读的本地会话，否则读取侧全部隐藏（默认 `readVisibility=off` 不受影响）。目标 ID 可从 `login-wechat` 后 `assistant` 的 `[首次配置]` 提示取得；发送仍需 `login-wechat`、有效 `context_token`、24 小时窗口与每 token 约 10 条限制。

**理由**：iLink 用户 ID 与本地 wxid 没有可靠映射；继续让 `send` 在本地会话里找 Bot 目标永远对不上。把 `@im.wechat` 当显式 ID 是最小改动，不引入新表/新映射，也不改变本地读取链路。

**Consequences**：`whitelist` 条目现在可能含 iLink ID；`send`/`listen` 可正常处理已建立的 Bot 会话；仍需真实登录与入站消息才能端到端验证（测试覆盖目标解析、白名单接受与 `sendText` 的 `to_user_id`/`context_token` 取值；真实投递由用户用测试号验证）。`blacklist` 同名 ID 仍优先。未实现：从本地联系人自动映射到 iLink ID、`draft --send` 对 Bot 会话、多 Bot/群路由。
## D-250 读取侧会话可见性（issue #31，2026-12-26）

**背景**：issue #31 指出 `whitelist`/`blacklist` 只用于收发/助手回复，MCP 与只读查询仍能看到名单外会话，甚至按 wxid/别名直接读取；跨会话统计计数也包含它们。发送侧白名单空=全部拒绝，不能直接照搬为读取侧默认（会破坏旧用户）。

**决定**：新增独立配置键 `readVisibility: off|blacklist|whitelist`（默认 `off`，旧行为不变；`blacklist`/`whitelist` 别名与 `allow`/`block` 规范化）。复用现有 `whitelistEntries`/`blacklistEntries` 的**规范 wxid**，不按备注名/昵称/子串匹配；黑名单始终优先；`whitelist` 模式空名单 fail closed。TS 侧 `visibilityService` 统一过滤 `chatService` 的 sessions/contacts/messages（覆盖 CLI/助手/MCP 的 list/get/export/read_image/read_attachment/get_new_messages），MCP `resolveMcpTalker` 所有输入（含显式 wxid/@chatroom）都经过滤器解析，隐藏与不存在返回同一错误；Python 侧 `visibility.py` 同源读取配置，过滤 `annual_report` 聊天统计（计数/词云/榜单）、`bonds`/`promises`/`leads`、`storage` topTalkers、`search_messages`（FTS SQL 按可见 session 过滤，补充索引按 allowed talkers 过滤）。`read_image`/`read_attachment` 的 MCP 入口与 assistant `look_at_image` 也检查可见性。**追溯审核补漏（2026-12-26）**：补上 `semantic_search`/`rag_chat`（新索引写 `talkerId`，向量/关键词/`line_counts` 按规范 wxid 过滤；旧索引无 `talkerId` 的聊天记录在开启可见性时按 fail closed 不返回，需要 `search-index --full --yes` 全量重建；关键词回退在开启时跳过未过滤的聊天结果；`--phrase` 短语索引建时跳过隐藏记录、查时按 rid 里的规范 talker 过滤存量行；语音清单新记录写 `voice:v2:<wxid>:<lid>` + `talkerId`，旧 `voice:<显示名>:<lid>` 行与旧语义索引一样在开启时 fail closed，需重转写并重建短语索引；QQ 导入行在 chat/voice 均按豁免处理）、`topic_space` 聊天扫描**与存量条目读侧过滤**（`list/show` 不返回隐藏会话条目）、`chat_notes`、`chat_stats`（会话统计、转账、公众号、支付；未映射 `Msg_` 表与空联系人 fail closed）、`search_messages` 补充索引的规范 talker 来源；专题 `dismiss` 的数字序号与 `show` 一样用可见列表。**二次补漏（2026-12-27）**：富导出入口 `exportService.exportHtml`（覆盖 HTML/Markdown/`extractMedia`/MCP `export_chat`）与 `scripts/export_chat_html.py` 在创建目录与扫媒体前校验 `talker` 非空且可见；`read_image.py` 在读磁盘缓存前、`read_attachment.py` 在定位附件前校验 `talker` 非空且可见；`extract_todos.py` 与 `chat_report.py` 接入 `visibility.py`（先过滤再截断、未映射 `Msg_` 表 fail closed、显式目标过滤为空或纯空白不回退全量扫描）；`route_cards.py` 开启过滤时跳过未映射会话；`chat_notes.py` 补齐 `visibility_mod` 导入。**边界**：会话级过滤，不是磁盘加密；群内成员级过滤未做；`search_chats`（route_cards）、`who_owes_reply`（reply_debt）、`draft_reply --talker` 已按会话过滤；`search_messages` 的覆盖率说明、annual 的支付/收藏/朋友圈/文章、`chat-notes`/`wechat-vault` 等历史派生文件、专题的待办/收藏等非 chat 来源为账户级或存量口径，未按会话过滤；历史导出/直接读库不受影响；配置键通过 `weflow-cli config set readVisibility <off|blacklist|whitelist>` 设置。**名单管理解耦**：`whitelist add` / `blacklist add` 按昵称/备注名解析目标时走专用的 `chatService.listTargetCandidates`（跳过 `readVisibility` 过滤，仅暴露 `{ username, displayName }` 且不匹配消息摘要，在后端返回的匹配集上校验精确重名；沿用后端既有会话窗口如 NT `Name2Id` 500 条上限），避免开启白名单（含空白名单）或黑名单可见性后无法按名称维护名单；数字序号输入仍按可见 `sessions` 列表对齐；`whitelist rm` / `blacklist rm` 直接检查有效条目集合（黑名单合并双视图并去重规范化，白名单读写不改变无关目标权限），避免被手工冲突的黑名单条目掩盖。
## D-249 首次局部 Rust 重写只做年度词云；数据访问层暂不 Rust 化（2026-12-25）

**背景**：swarm 调研（参考 `wx-cli-again`/`wx_db_explorer` 的只读/daemon/协议设计）+ 三路实测：
① Python 热路径 profiling：年度报告热 9.08s（文章 4.48s、聊天 4.03s，其中词云 3.39s）；FTS 全量建索引 11.4–14s（纯 Python tokenize/extract ~6s）；CLI `sessions` 2.0s 中主要是 2 次 Python spawn；`get_sessions` 慢在 SQLCipher 全表排序（缺 create_time 索引）；文章/语义扫描主要受 58k 小文件 IO 限制；② Rust 纯文本原型（同输入 48,769 行，5 次干净重复）：2.199s → 0.246s（8.95×，词云段 10.83×），CJK 词计数与 Top24 一致；③ SQLCipher/OpenSSL vendored Rust 构建在本机 Windows/GNU + 无 make 环境受阻，记录为前置条件而非否定。

**决定**：只把年度报告的**词云分词/过滤**做成可选 Rust sidecar `rust/weflow-core`：Python 收集文本 → stdin JSON → Rust 用 `jieba-rs` + 与 Python 相同的规则（从 Python 传规则和 jieba `dict.txt`，避免双份词表/正则漂移）→ 返回 top 词；Python 做权重/阈值并保留原 Python 回退。二进制不提交、不进 npm 包，`.gitignore` 忽略；自动发现 + `WEFLOW_CORE_BIN`，任何失败/超时自动回退。实测接入后年度 JSON 3 对交替中位 7.04s → 5.78s（约 1.22×，单次曾 8.81s → 6.46s），`word_cloud` 集合/计数在同一数据下一致（并列词顺序可能不同；本机实测顺序也一致）。**不做**：不先重写 `nt_decrypt`/`ntCore`（慢在 SQL/重复 spawn，Rust 沿用同 SQL 无收益）、不重写 decode/emoji/广告预扫、不重写 `export_chat_html` 渲染、不先做 `semantic_search` 向量/查询、不做 `wcdbCore` 3.x 路径。**下一步**优先 `msg_index.tokenize/extract_text`（已测 6s/11.4s 纯 Python）与非语言优化（去重复 `getSessions`、create_time 索引、文章元数据缓存、FTS 批量写）。
## D-248 rich 年报打印改为整卷连续版式（2026-12-25）

**背景**：用户反馈打印 / 存 PDF 时只输出当前章节（或交互壳），应像卷轴一样连续呈现整份报告。

**决定**：rich 版 `preparePrint()` 在 `beforeprint`（及“打印 / 存 PDF（整卷）”按钮）时临时把除 `share` 外的全部正文章节按顺序渲染到 `#app`，调用 `drawAll()` 画齐全部图表，并加 `.print-scroll`/`.print-end`；按 210mm 版心测量内容高度，动态注入 `@page{size:210mm Hmm;margin:0}` 生成**单张长页卷轴**（失败/超 5000mm 时回退 A4 连续流）；`@media print` 隐藏工具栏/章节导航/按钮/弹层，使用章节分隔线、卡片和 canvas 不跨页拆开、保留主题配色（`print-color-adjust: exact`）；`afterprint`（或按钮打印返回后 500ms）恢复当前章节并重绘。Ctrl+P 同样走 `beforeprint`。**边界**：单页高度由 JS 测量加约 6% 余量，浏览器不支持自定义 @page 尺寸时会退回 A4 多页；margin:0 通常让浏览器页眉页脚消失，但打印对话框仍建议手动关闭“页眉和页脚”；分享章只有按钮不进入卷轴。
## D-247 年报自动过滤广告群（2026-12-25）

**背景**：用户发现词云被广告群污染，要求自动屏蔽广告群，而不是手工排除。

**决定**：`collect_chat_stats_multi` 默认 `ad_filter=True`：仅对 `@chatroom` 群，按“群名命中广告词且促销内容占比≥25%”或“促销内容占比≥75%”（文本消息≥20 条）自动跳过；同时排除公众号/系统通知/openim 服务号（`gh_`、`@openim`、`filehelper`、`weixin` 等）不按聊天统计。被跳过的群写入 `excluded_chats`（名称/原始消息数/文本数/促销占比/reason），不计入消息合计、词云、表情、榜单；rich 在“更多年度维度”展示。`--no-ad-filter` 可关闭，`--chat` 指定会话时不自动跳过。**边界**：启发式可能误伤（例如营销主题的正当群）；阈值/词表写死在此，默认只在实测的若干广告群与正常群上验证过，需按 `excluded_chats` 核对；不外发正文、不联网。
## D-246 年报朋友圈扩展改读 snsDbPath/snsKey/snsSalt 缓存（修复读取失败，2026-12-24）

**背景**：用户看到报告“朋友圈（条动态）读取失败”，但 `weflow-cli sns` 实际可读；原实现走 `sns_export.find_account_root/open_sns_db`（依赖 `decryptKey` 且要求本人动态），在 4.x 的 `snsDbPath/snsKey/snsSalt` 配置上失败/误报。

**决定**：`_collect_sns_extension` 直接用配置的 `snsDbPath` + 解密后的 `snsKey` + `snsSalt` 调 `nt_decrypt.get_sns_timeline`（本机缓存时间线，含好友与本人），只输出计数（条数/本人条数/作者数/活跃天/文字/媒体/链接/月份），不返回作者名或正文；本人按 `wxid` 及去 `_xxxx` 后缀匹配，本人 0 条仍是 `ok`；未配置/无库/读取失败才 `unavailable`。报告卡片标题改“朋友圈缓存（条动态）”，说明本机缓存（含好友）。

**边界**：统计的是本机已缓存动态，不等于服务端全部朋友圈，也不等于本人全部动态；不抓取/不联网。
## D-245 年报默认自动词云 + 品牌标识改为 weflow-cli（用户反馈，2026-12-24）

**背景**：用户看实际报告后指出两点：词云不应要求手写 `--stats-json` 才出现；左上角品牌应是 `weflow-cli` 而非 `WeFlow`。

**决定**：① `collect_chat_stats_multi` 默认在扫描文本消息时用本机 `jieba` 分词生成 `word_cloud`（最多 24 个高频词，带 count/weight；过滤停用词、URL/域名碎片、联系人名/wxid；无 jieba 时退回 CJK 分段 fallback），并写 `word_cloud_scope`/`word_cloud_engine`；`--no-word-cloud` 关闭。仅本地词频，不调用云端模型；不改其他统计口径。② rich/旧 HTML/海报/故事品牌统一为 `weflow-cli`（标题、左上角、页脚、海报抬头）。③ 表情只从本地文本聊天消息提取（不再扫描 appmsg/小程序/系统提示），只保留 WeChat 表情表/内置原图，过滤 `[图片]`/`[微信团队]`/纯 ASCII/URL 碎片/#hex/纯数字/小程序名称；`attach_emoji_assets` 只在 HTML 渲染时内嵌官方原图 data URI（缺图回退标准 Unicode；`--format json`/MCP 不携带 base64，避免工具结果膨胀），前端直接显示表情图。④ 文档/样例/测试同步；jieba 列为可选依赖（缺失时 fallback），不写入 requirements。**边界**：词云是词频展示，不等于语义主题；top 词可能受群聊/转发内容影响，scope 里写实际文本消息数/分词器。
## D-244 年度报告默认显示姓名（用户要求，2026-12-24）

**背景**：用户明确“默认不要隐藏姓名，反正是你自己看”。D-242/D-243 把隐私默认设成了隐藏，对本地自用多一步。

**决定**：年度报告 HTML 默认**显示真实姓名**；新增 `--hide-names` 一键隐藏（旧 `--show-names` 兼容保留、不改变默认）。`rich` 页面隐私开关默认 `privacy_default=false`（显示），海报默认沿用当前状态；`--hide-names` 时默认隐藏。文档/样例/测试同步；分享/截图前仍建议 `--hide-names` 或使用海报开关，原始 HTML 含数据的事实不变。
## D-243 rich 年报改为章节叙事（集合百家之长，2026-12-24）

**背景**：用户对第一版 rich（单页 dashboard + 主题切换）不满意；调研 wxkit、Feltron/瑞士网格年报（设计工作台 info 库）、LifeArchive WeChatDataAnalysis Wrapped、Moect 年报、Rion 报告重设计后，确定“信息架构优先、数据为主角”。

**决定**：① `annual_report_rich.html` 改为 Hash 路由章节：封面（大年份/关键词/隐私与完整性）、年度肖像（Bento + 365 天日历热力 + 首次/末次 + 年度关键词）、年度节奏（月度收发堆叠/星期/时段/7×24/季度/文章）、聊天搭档（领奖台 + 私聊/群聊 + 12 个月主角卡墙；`--chat` 显示双人对比、不混入账号整体数据）、回复速度（中位/平均/四档双方）、表达方式（类型占比/表情卡/词云位）、阅读与知识（主题/公众号/标签）、更多维度（语音/文件/收藏/朋友圈/支付/完整性）、分享海报；章节导航 + 键盘 ←/→ + `#/chapter` 路由。② 在不新增数据源的前提下补 `monthly_top_chats`、`first_message`/`last_message`、`calendar_days`、`avg_per_active_day`/`avg_per_calendar_day`/`active_ratio`、`emoji_total`；海报/故事/主题/隐私继续沿用 D-242。③ 只借鉴公开项目的**信息架构/交互**（wxkit 离线隐私/校验/海报、Wrapped 卡片/月度搭档/日历、Moect 章节/双人、Rion hash 路由/渐进披露、Feltron 信息图排版），不复制代码/资产。④ 测试更新为章节切换/隐私/主题/故事/海报/XSS；样例重生成。

**没做的**：未复制他人模板/资产；未实现跨年对比、语音时长估算、SNS 互动榜；词云仍需显式 `--stats-json` 提供。
## D-242 年度报告升级：统计/展示解耦 + 完整性校验 + 隐私默认隐藏 + rich 6 主题交互版式（2026-12-24）

**背景**：参考 wxkit 年报（`wxkit report --json` + 独立 Agent Skill 模板 + 校验/隐私/海报），我们的 `annual_report.py` 只有 CSV 主题叠加和 Chart.js CDN，缺收发/逐日/完整性校验/隐私；用户要求在其基础上升级并全部做。

**决定**：① 统计层新增 `--since/--until/--tz/--chat/--top`（`--stats-json` 可复用 JSON 重渲染），新增 `sent/received/unknown_sender`、`daily[]`、`monthly_activity[]`、季度/星期日均、`reply_buckets`、`type_percent`、`concentration`、`integrity`（三项合计校验，不通过会在报告提示）与 `extensions`（语音/文件条数；收藏按 update_time；朋友圈仅本机缓存本人 wxid；不可用标 unavailable/not_requested）；修复多分片 self_id 与账号 `_xxxx` 后缀。② 旧 CSS 主题 HTML 去掉 Chart.js CDN，改内联 Canvas JS（离线）；CLI 默认隐藏姓名，`--show-names` 才显示。③ 新增 `scripts/data/annual_report_rich.html`（`--template rich`）：单文件、CSP 无外链、6 套设计工作台主题切换、默认隐私开关、故事模式、7×24 热力、回复/类型/扩展卡片、词云/年度注记可选字段、9:16/3:4 Canvas 海报；默认不生成词云、不调用云端 AI（`--skip-ai`；如需 AI 显式传 key）。④ 合成样例 `annual_report_sample.json` + `docs/showcase/annual-report-sample.html`，文档 `docs/ANNUAL_REPORT.md`；测试覆盖 stats/校验/filter/rich 注入与 jsdom 交互。**没做的**：未复制 wxkit 模板/资产；未实现 SNS 互动榜（当前只报缓存动态计数）；未做跨年对比；`--chat` 时文章/支付/收藏/朋友圈不混入。

**后续**：D-244 将默认改为显示真实姓名，新增 `--hide-names`；`--show-names` 仅兼容保留。
## D-241 消息分片深度诊断 + WAL 预分配页数审计（2026-12-24）

**背景**：`check --json` 的 coverage 只到“库级”；用户/Agent 需要知道每个 `message_*.db` 是否可读、条数/时间范围、zstd 解码失败多少、哪些分片出错。wxkit 0.10 提供 `messages status --deep`；同时它修了自写 WAL 回放遇到预分配源库的页数上限 bug（PR #2）。

**决定**：
- 新增 `scripts/messages_status.py`（schema `weflow-message-status/v1`）：只读逐片报告 `state`（`ready|missing_key|stale_key|incomplete_header|no_databases|open_failed`）、tables/messages、`oldestCreateTime`/`newestCreateTime`、`decodeErrors`（仅统计 `message_content` 中 zstd blob 解压失败；`decode_content` 本来会静默回退）、`shard_errors`；输出只含 basename，不返回路径/密钥/正文，不写配置。
- `weflow-cli check --deep` 与 `weflow-cli storage --db-status` 接入同一份结果（`databaseStatus`）；`check --deep` 失败只挂 `success:false`，不改 check 退出语义；默认不深扫，避免拖慢日常检查。
- WAL 审计：我们不自写 WAL 回放，Python `connect_readonly` 复制 db+wal(+shm) 后交给 SQLCipher 原生恢复；3.x 侧亦无 WAL 解析器。新增回归 `test/readonly_open_test.py::test_preallocated_tail_with_hot_wal_still_reads`（合成库追加零页 + 热 WAL 仍读到行），不照搬 wxkit 修复代码。

**没做的**：不把深扫设为默认（可能很慢）；不新增 MCP 工具（先用 CLI 输出；如需给 Agent 再加）；`decodeErrors` 不是所有类型正文不可读的完整口径（只订 zstd 解压失败）。
## D-240 年报新增 6 套设计工作台主题（2026-12-24）

**背景**：wxkit 有 9 套年报模板 + 样张；我们已有 `classic/minimal/dark` 3 套主题，用户要求从设计工作台取 6 套。

**决定**：新增 `warm-editorial`（fe-huasu-warm-editorial）、`swiss-mono`（fe-huasu-swiss-mono）、`linear-bento`（fe-huasu-linear-bento）、`precision-data`（fe-precision-data）、`song-block`（fe-huasu-song-block）、`tanaka`（fe-huasu-tanaka）6 个 `scripts/data/annual_templates/<name>.html`；只注入 `<style>` 覆盖现有类，不引外部字体/不复制 wxkit 资产；保留旧 3 套，不破坏既有 `--template`。`test/annual_report_test.py` 钉住 9 个文件与 `<style>`。

**没做的**：未生成样张海报/在线体验页；未改默认模板（仍 `classic`）；未做多套完整 HTML 结构版式。
## D-239 分发物：npm mcpName + Glama + Dockerfile + release MCP Registry job（2026-12-24）

**背景**：wxkit 已进 Official MCP Registry / Glama / Docker + awesome 列表；我们只有 npm 与 `server.json`，尚未发 1.38.0，也没有 Registry 自动发布。

**决定**：① `package.json` 增顶层 `mcpName: io.github.zhuobichen/weflow-cli`（必须随 npm 发布后 Registry 才认）；② 根目录 `glama.json`（maintainers `zhuobichen`）、`Dockerfile`（node:22.13-bookworm-slim + python3 + npm ci/build + `sqlcipher3-binary` 等 + `ENTRYPOINT ["node","mcp-entry.mjs"]`）、`.dockerignore`；③ `release.yml` 在 `release` 后加 `mcp-registry` job：仅 tag push 或 dispatch publish=true，`id-token: write`，等 npm 版本 200，preflight 校验 mcpName/版本，下载并 cosign 校验 `mcp-publisher v1.8.42`，`validate` → `login github-oidc` → `publish`；④ `docs/DISTRIBUTION.md` 记录顺序与 awesome 列表待办（待维护者批准后再提 PR）；`test/release-workflow.test.ts` 钉住 mcpName/版本/文件/job/非 actions action 的 SHA pin。

**没做的**：未实际 npm publish/tag/Registry/Glama/awesome 提交；未构建/推送 Docker 镜像（本机无 docker，Dockerfile 仅静态校验）；Registry 版本不可变，重跑已发布版本可能报 already exists。
## D-238 日报新增 `--skip-images` / `dailySkipImages`：跳过正文图片下载（2026-12-23）

**背景**：日报写文章 Markdown 时会把正文里的 `qpic.cn` 图片并发下载到 `output/biz-daily/<日期>/images/`（6 线程，每张 ≤10MB），只为单篇阅读器 `article.html` 的本地图；日报主页、邮件、Markdown 都使用远程图片 URL。默认清理会删掉 `images/`（每天 0.6–1.3G），但下载本身仍耗时/耗带宽。

**决定**：新增 `--skip-images`（CLI / pipeline / biz_daily）与配置键 `dailySkipImages`（默认 false；优先级 CLI > 配置 > 默认下载）；跳过时 Markdown 保留远程 URL，`article.html` 走 `/proxy?url=...` 远程代理，不创建当天 `images/`。

**边界**：这是速度/磁盘优化，不改变日报内容与收集逻辑；代价是单篇阅读器在没有本地图时依赖网络代理。`--keep-images` 仍保留已有行为（若同时给 `--skip-images`，新文章不下载，但旧图/旧映射不主动删除）。
## D-237 Windows 信息流读取改为只读主进程内存 + 本地留存（M-05，2026-12-22）

**背景**：4.2.1.11 实测 `biz_message_0.db` 只剩服务号/通知（近 10 天每天 10–25 行）；旧脚本从 AppEx 内存只得到 6 篇，而微信主进程内存里有同步到的信息流推送。

**决定**：新增 `scripts/feed_memory.py`：复用仓库既有的只读主进程内存方法（M-03/M-04 的枚举兜底；方法目录见 `docs/VERSION_METHODS.md` M-05），不改微信、不注入、不联网、不操作界面；解析信息流推送与历史页多篇、按 URL 去重。默认并入本地留存 `~/.weflow-cli/feed-memory.json`（0600 明文；`WEFLOW_FEED_MEMORY_STORE` 可改路径，`--no-store` 不读不写，`--watch` 定时合并）。`biz_daily --feed-memory` 改用该脚本。4.2.1.11 实测多次 **102–115 篇、约 73–76 个号**（当天 102–107 篇），同日本地库只有 18 条服务号通知。

**边界**：推送列表仍由微信联网现拉，能读到的是同步到内存/留存里的子集，**不宣称当天全量**；要全量继续走 `--rss-feed`/`--rss-opml`/`--articles-json`。本地留存是明文敏感缓存，不提交、不同步网盘；脚本不含真实数据。
## D-236 安装脚本 + tag 发布流水线 + 排障/提示词文档（P2-1/P2-3/P2-4，2026-12-22）

**决定**：① 安装脚本只从 `https://registry.npmjs.org` 安装，先检查 Node ≥22.13 / Python ≥3.10，再 `npm install -g weflow-cli` → `weflow-cli setup --json` → `check --json`；支持 `--dry-run`；不下载/执行额外脚本。② `.github/workflows/release.yml`：`v*` tag 或手动 `workflow_dispatch`；要求 package/lock/server.json 版本与 tag 一致，跑文档命令面/TS/Python 测试/`npm pack --dry-run`；发布必须存在 `NPM_TOKEN` secret，dispatch 默认 dry-run；成功后 `gh release create`。③ `docs/COMPATIBILITY.md` 加风险矩阵并链到 SECURITY/FAQ，FAQ/SKILL 加统一排障顺序（`check --json` coverage → `check --report` → COMPATIBILITY → provider/daemon/MCP 检查），`docs/prompts.md` 提供 Agent 提示词示例；不扩写取钥/自动化细节，不做账号安全/兼容性保证。

**没做的**：Homebrew tap / 预编译二进制分发（当前走 npm + Node/Python）；自动签名/公证；发布后的 registry 校验（见 docs/NPM-PUBLISH.md，手动/后续 workflow 可加）。
## D-235 年度报告产品化：结构化统计 + 主题模板 + MCP 仅只读统计（P2-2，2026-12-22）

**背景**：`annual_report.py` 只出 HTML、只读主库分片、缺结构化字段与模板选择；生态里年报是 12 月拉新场景，但分享前需脱敏。

**决定**：① `annual_report.py` 加 `--format html|json`（`--json` 兼容）与 `--template <name>`（`scripts/data/annual_templates/{classic,minimal,dark}.html` 作为主题 `<style>` 注入 `</head>`，模板名仅字母数字下划线连字符）。JSON 模式纯本地：静默进度、不写文件、不调用 AI（即使带 `--api-key`）。② 数据层改为 `connect_message_shards_detailed` 扫全部分片（失败记 `skipped_shards`），补齐结构化字段：`active_days`/`longest_streak_days`/`night_owl_ratio`/`peak_day`/`peak_hour`/`peak_weekday`/`peak_month`/`monthly`/`heatmap`/`by_type`/`top_emojis`/`reply_latency`/`top_chats`/`top_group_chats`/`skipped_shards`；`reply_latency` 只在能从 Name2Id 找到自己的 sender id 时计算，否则如实为 `null`（不猜）。③ MCP 只加手写只读工具 `wechat.annual_report`（`annual_report.py <year> --format json --skip-ai`，输出脱敏、无路径、不写文件）与提示词 `annual_report`；不加入助手工具表（避免 agentVersion/云端行为联动）。

**没做的**：年份对比/多套完整 HTML 版式（当前模板是主题样式叠加）；在线体验页；`--json` 不输出图片/图表。
## D-234 取钥 provider 插件层 + 逐库 coverage（P1-5，2026-12-22）

**背景**：取钥路径分散在 `KeyService`/`dbkey_scan.py`/各平台 capture 脚本；新微信版本/新平台只能改核心；`check` 也没有逐库告诉用户「缺密钥 / 密钥过期 / 文件不完整」。

**决定**：① 配置键 `keyProviders`（字符串 JSON 数组，默认空=关闭）由 `scripts/key_provider.py`（协议/校验/不回显）与 `src/services/keyProviderService.ts`（解析/收敛/注入 runner）实现链式调用。provider 是**用户自己配置的本地命令**；stdin 只传 `dbPath/wechatVersion/platform`（不含密钥），只接受 `{keys:{<basename>|"primary":{key(64hex),salt(8-64hex)}}}`；失败/无效/超时的错误文案不含 provider stdout/stderr；`platforms`/`wechatVersions` 过滤（版本未知时跳过版本受限 provider）。内置取钥保持不变，`KeyService.autoExtractKey` 仅在内置失败且配置了 provider 时兜底。新增 `weflow-cli key-provider status|resolve [--dry-run] --yes`；resolve 成功用 `configService` 加密写 `ntKey`/`ntSalt`，输出不回显密钥。② `src/services/dbCoverage.ts::buildDbCoverage` 纯函数产出每库 `{db,state,note}`（`ready/missing_key/stale_key/incomplete_header/no_databases`；版本主版本不一致/格式异常 → stale_key；文件 <4096 字节 → incomplete_header）；`check --json` 含 `coverage` + `keyProviders{configured,invalid}`，`--report` 渲染逐库覆盖；消息库缺密钥且配置了 provider 时 `check --fix` 先打印再确认执行 `key-provider resolve --yes`。③ `docs/NT_DATABASES.md` 记录 provider 协议（不展开取钥细节）；新 `docs/COMPATIBILITY.md` 汇总平台 × 微信版本 × 已验证能力（以 `WECHAT_VERIFIED` 与 CHANGELOG 验证行为准）。

**没做的**：provider 不自动在每次读库时调用（只在显式 resolve 或 KeyService 内置失败时）；覆盖状态不实际开库验钥（不增加每次 check 的 SQLCipher 开销）；provider 的签名/权限校验留给用户配置与操作系统。
## D-233 本地常驻 daemon + MCP 预热（P1-1，2026-12-22）

**背景**：`pythonBridge` 每次调用都 spawn Python；`read_image.py` 每次重建媒体索引（单聊 1–2s、大群 18–24s），MCP 首查尤其慢。

**决定**：新增 `scripts/daemon_server.py`（Python 常驻；POSIX Unix socket / Windows 回环临时端口；`~/.weflow-cli/daemon.json` 0600 含 pid + 随机 token，请求常量时间校验）与 `src/services/localDaemon.ts`（连接/超时/回退/启停）。**只**允许白名单只读脚本（默认 `read_image.py`；`WEFLOW_DAEMON_ALLOWED_SCRIPTS` 仅测试/诊断，basename 校验）；不落明文库，只在进程内缓存模块与 `read_image` 的媒体索引（按会话媒体根的路径/大小/mtime 签名 + 300s TTL；微信没运行/派生不出 v2 key 时不缓存；≤64MB、最多 2 个会话）。`pythonBridge.runPythonJson` 在真实 runner、无 stdin/env 覆盖时对 `read_image.py` 优先走 daemon，传输失败/超时/不可用返回 null 回退 spawn（测试注入 runner 不走）。`weflow-cli daemon start|stop|status`；MCP `startServer()` 后台 `warmupForMcp()`（不阻塞/不写 stdout；`WEFLOW_DAEMON=0`、`WEFLOW_WARMUP=0`、`WEFLOW_MCP_WARMUP=0` 可关）。

**没做的**：daemon 不代理全部脚本（先只覆盖最慢的读图）；不缓存 sqlcipher 连接（先避免跨调用持有连接/锁）；不做跨版本热升级（版本失配的状态文件忽略，由 start/ensure 重新拉取）。
## D-232 补充索引升级 FTS5 + 增量（2026-12-22）

**背景**：微信 `message_fts.db` 只覆盖约 74%（纯媒体/文件不在内）；自家补充索引原为普通 SQLite 表 + `LIKE '%词%'` 且主库 mtime/大小一变就全量重建。

**决定**：`scripts/msg_index.py`（索引版本 2）改为 SQLite FTS5：文本切成 ASCII 词（小写）+ 中文 bigram，末尾隔一个分隔 token 放中文 unigram（单字查询用）；查询用 `MATCH`（多字中文为 bigram 短语、ASCII 词前缀）。按分片 `basename` 记录 mtime+size（含 `-wal`）签名，只重扫变了的 shard（删除该 shard 旧行 + FTS 行后重写）；首次/版本升级/`--force` 走临时库全量重建再原子替换。`connect_message_shards_detailed` 的失败记入 meta `skipped_shards`，不删旧行；从未索引过的分片缺失 → `status.stale=True`（查询拒绝半份索引），下次 build 会重试（`skippedShards` 非空时 build 不提前 skipped）。`coverage.index` 暴露 `mode/built/stale/rows/updatedAt/skippedShards`。索引仍为本地明文缓存（默认 `~/.weflow-cli/search-index.db`，0600），不存原图/二进制。

**没做的**：FTS5 trigram / 外部分词器（自定义 bigram 已够）；索引加密（本地 0600，按 CACHE/SECURITY 的既有边界）。
## D-231 全局输出格式 opt-in：`--format json|text`（2026-12-22）

**背景**：调研里 wxkit / wechat-cli 把默认输出做成 YAML / JSON 以省 token；我们的命令默认是人类文本、`--json` 显式传，Agent 每次要记得加，错误面也各自处理。

**决定**：新增 `--format json|text` 与 `WEFLOW_OUTPUT_FORMAT`（`bin/cliHelpers.ts::normalizeOutputFormatArgs`）：`json` 在 Commander 解析前被翻译成命令本来就支持的 `--json`（`test/json-surface.test.ts` 钉住每个叶子命令都有它；`mcp` 例外不注入），`text` 覆盖 env，无子命令时不注入；`yaml` 暂不支持，返回 `INVALID_FORMAT`。**不改任何命令的默认输出**，避免破坏既有脚本/文档命令校验；文档（README×2/COMMANDS/llms）与 `test/output-format.test.ts` 同步。

**没做的**：yaml 序列化（需要新依赖或自写 emitter，收益不确定）；默认自动 JSON（等 Agent 调用方明确需要再议）。
## D-230 专题空间（Topic）：按「一件事」组织的本地业务层（2026-12-18）

**背景**：现有能力按数据来源组织（聊天检索 / 公众号日报 / 收藏 / 待办 / 知识库 / 关系分析），用户推进一件事
（比赛、论文、求职）时得自己把多个来源拼起来。独立评审建议把它做成下一阶段主线：一个长期存在、持续更新、
跨来源的「专题」对象，只存关联与证据引用、不复制底层数据；并提醒**不要做成另一个知识库**。

**决定**：新增 `weflow-cli topic`（`scripts/topic_space.py` + `bin/commands/topic.ts`）。
- 专题 = {名称, 关键词, 可选联系人/群, 状态 active/paused/archived} + items（稳定 key、来源、时间、标题、摘要、
  `ref` 证据引用、`why` 命中原因、read）+ dismissed（用户排除的 key），落在 `<output_root>/topics/<id>.json`
  （`weflow-topic/v1`）。
- 四个**本地**来源：聊天 FTS（+ 本地补充索引）、biz-daily、收藏库、todos.json。不联网、不调用模型；原始数据不复制、
  不搬动。增量按 `item.key` 去重；dismiss 过的 key 不再加回；`show --new` 只列未读并标已读（「自上次查看以来」）。
- 助手 3 个工具：`list_topics` / `topic_scan` / `get_topic`。回话只给展示名与摘要，不回传原始会话 id / wxid；
  云助手会话里片段随上下文出网，与其它助手工具同一边界。
- 与知识库互相引用而不替代：本阶段专题**不从**知识库汇集概念（先不把专题做成另一个知识库），只按关键词汇集
  聊天/公众号/收藏/待办；知识库那侧引用专题条目留待后续。

**没做的**（有意留到下一阶段）：进展/决策的语义摘要（需要 AI 归纳）；定时自动扫描（交给 cron 即可）；
人工标注的关联准确率/召回评测。建议里的 90%/85%/−50% 是目标不是实测，当前实测只有增量重复 0 与 ref/why 覆盖 100%。
## D-261 第二轮复查修复：重放清除规则、全失败不推进同步、健康跨页探针、失败输出 JSON（2026-12-27）

**背景**：1.38.0 复查（`PATCH-REVIEW.md`）发现四个问题：① `mergePendingCoverage` 的清除分支把全历史/日期范围与失败分片复核拆开——`--full` 不能清日期缺口，且全历史缺口在第二次 `--full` 时跳过失败分片复核被提前清空；② `runSync` 忽略读取层 `failure`，全部分片不可读时仍返回成功并推进 `lastSuccessfulRun`；③ NT 把 `from` 下界推入 SQL 后，健康 501/1001 行的短末页被误判为 `RANGE_TRUNCATED_EARLY`，`messages --start` 报 partial、按日期增量导出被拒、续传新增 500/501 条卡住；④ 非 Windows 上 WCDB 缺失提示写到 stdout，全部不可读时 `--json` 前多出一行，不能直接 `JSON.parse`。

**决定**：
- **清除规则统一**：`window.from === null`（`--full`）覆盖任何 pending 下界（含日期缺口）；有日期的请求只能覆盖不晚于它的日期下界，不能替代全历史；覆盖下界与结束时间后，仍必须通过 `failedShards` 复核（失败分片必须在本次报告中存在且 opened 且无 reason），任何一条缺失都保留 pending（`shard-missing`）。`verify` 只读、重复执行不改状态。
- **显式读取失败前置**：`SyncRunOptions.read` 保留 `failure`；`runSync` 在任何覆盖计算/状态写入前处理 failure：`success:false`、`code:'SYNC_READ_FAILED'`、非零退出，原状态文件（`lastSuccessfulRun`/进度/`pendingCoverage`）不动，仅写一条 `state:'failed'` 的 job；`messages` 仍 `READ_FAILED`。`unverified`（可读部分可用、无分片报告后端、健康空集）不按失败处理；`partial` 仍 `SYNC_PARTIAL`。
- **短末页探针**：`getMessagesInRangeDetailed` 遇到后面的短页且带 `from` 时，用 `getMessagesWithShards(target, 1, nextOffset, from)` 做一次受限探针：空→`exhausted`；有行→保持 `short-page`/`truncatedEarly`/`mayHaveMore`（不把真实提前截断判完整）；探针 failure→携带 failure 并按 partial。探针行不加入结果；跨页同秒按消息身份保留；`collectMessagesInRange` 旧接口不变。
- **平台提示走 stderr**：`wcdbCore.initialize` 非 win32 的 WCDB 缺失提示改 `console.error`；`test/cli-read-failure.test.ts` 的失败路径改为直接 `JSON.parse` 整份 stdout，并加源码守卫。
- **回归**：新增 `test/recheck-cli.test.ts`（四种重放组合 + 两种 status + verify 两次；全失败 sync；499/500/501/1000/1001；续传 499/500/501；失败 stdout 直接解析）；`test/read-coverage.test.ts` 加同秒跨页/探针成功/截断/失败对照；`test/sync-service`、`test/cli-read-failure` 同步更新。
- **版本**：1.38.1（patch）；保留第一轮全部改进；未改 `WECHAT_VERIFIED`/Agent 行为（agentVersion 仍 1.3.0）。

**理由**：覆盖清除必须先证明范围覆盖、再证明原失败分片确实重新读到，不能因「本次窗口干净」或「本次是 --full」跳过复核；读取失败不是未知数据，不能推进成功时间；健康末页与真实截断必须靠一次可承受的探针区分而不是删掉保护；`--json` 的 stdout 是一份文档，提示属于 stderr。

**后果**：`SYNC_READ_FAILED` 新失败码；`--full` 可清日期缺口且全历史缺口仍受 failedShards 约束；501/1001 行范围读取/增量导出恢复完整，真实短页仍拒绝；Linux 失败路径 stdout 可直接解析。未做：真实客户端/真实旧归档/真实 RSS/模型验证；`jobId` 的 10 秒回绕排序问题（与本次无关，另行处理）；探针在实时写入下的并发语义仍按「保守标记截断」处理。
## D-260 B 组收尾：A 组验收补测、promises/leads 覆盖边界、日报来源失败与 rss-feeds 默认路径（2026-12-27）

**背景**：A 组复审与行动单逐条对照后，仍有几处只在手工脚本/间接路径验证：`messages` 范围/分页/零命中/隐藏同形、导出各格式与批量警告、同步的显式更晚 `--since`/limit/同秒跨片/dry-run；B3 残留 `promises`/`leads` 无覆盖边界、`biz_daily --rss-feeds-file` 默认锚仓库 `output/`、浏览记录/信息流内部吞异常显示 `empty`。

**决定**：
- 新增 `test/read-coverage-cli.test.ts`（合成 NT 全链路）：messages 无时间/`--start/--end`/`-n 1`/`-o 1`/零命中、单分片坏与全坏、隐藏 vs 不存在同形且不泄露哨兵；补 `test/read-coverage.test.ts` 六种情况表驱动与跨页中途失败 `partial`；补 A2 全格式（json/jsonl/html/md/txt/csv/excel）与 `export-batch` 的 `meta`/警告保留、基础 HTML 回退、TXT/CSV/Excel 空结果拒绝、无分片后端增量不拒绝；Python `test/export_shard_report_test.py` 钉住 `fetch_messages_from_shards` 的结构化 `opened/READ_FAILED/OPEN_FAILED` 报告。A3 补显式更晚 `--since`、仅 limit 产生 pending、同秒跨片身份、`write:false` 不落状态用例。
- `promises.py`/`leads.py`：改用 `connect_message_shards_detailed`，把 `visibility_state`/`report` 传入 `load_messages`（隐藏会话源头不读表）；JSON/人读新增 `coverage {coverage, shards, warnings}` 与边界 `note`（完整范围零条也只说「规则清单未命中，不能证明没有」；`unverified`/`partial` 明确保留判断）。手写 MCP `wechat.promises`/`wechat.leads` 原样返回该 JSON，因而自动带覆盖/边界；`promises.classify` 接 `promise_text` 后用 `ask_judge.same_matter` 判同一事项（另一件事的「已发」只作歧义说明，不销账；不传 `promise_text` 时保持旧行为），与 ask 共用同一判据。
- 日报：`resolve_rss_feeds_file()` 默认 `output_root()/rss-feeds.json`（自定义 `WEFLOW_OUTPUT_DIR` 不再误读仓库 output；显式相对路径仍锚仓库根、绝对路径原样）；`browser_history_articles`/`feed_memory_articles` 真正读取失败时抛给 `biz_daily`，来源记 `failed`（`BROWSER_HISTORY_READ_FAILED`/`FEED_MEMORY_READ_FAILED`），目录不存在/无数据仍为 `empty`；浏览历史库异常时确保关闭连接。
- 文档：A 组验收补测与 D-260；`ASK_EVIDENCE_MAP`/D-259 的「未做」清单同步（promises/leads 边界、browser/feed 失败、rss-feeds 默认已修）；ARCHITECTURE 测试计数 350（190 TS/160 Python）。

**后续（2026-12-27，随 1.38.0 发布后补）**：新增 `test/mcp-promises-leads.test.ts`（真起 MCP stdio，验证 `wechat.promises`/`wechat.leads` 返回 `coverage`/`note`）与 `test/daily_source_failure_test.py` 的离线 E2E（`--browser-history` 遇到坏 History 时 `sourceStatus` 记 `failed`、成功来源文章保留、README 写失败）；`docs/MCP.md` 补覆盖说明。均为测试/文档，不改运行时行为，不需要新版本。

**理由**：行动单的价值在可回归的断言与明确边界，不在一次性手工通过；零条/未读数据不能支撑否定结论，这是 B3 的验收核心；默认路径应跟随用户配置的输出根。

**后果**：新增 6 个测试文件（含 `read-coverage-cli` 全链路、MCP promises/leads 协议级、日报浏览历史失败 E2E）与 1 个 TS CLI 回归；promises/leads JSON 增加 `coverage`/`note`（旧字段不变，旧读者可忽略）；`--rss-feeds-file` 默认解析变化只影响自定义 `WEFLOW_OUTPUT_DIR` 且未显式传参的用户（现在读自己的输出根；旧位置仍可用显式相对路径复现）；日报来源失败状态更准确（不再把读失败算未更新）。未做：真实微信/真实旧归档/真实 RSS/真实模型；`browser-history`/`feed-memory` 仅单元验证失败传播，未跑真实客户端；`promises` 的旧 `classify` 在不传 `promise_text` 的调用方（兼容路径）仍按旧口径。
## D-259 问答与日报在缺数据时说清边界（B3，2026-12-26）

**Decision.** 覆盖信息从**同一次读取**带出，并区分「索引覆盖率」与「分片覆盖率」；缺数据时把「没找到」与「没发生」分开。
- `scripts/answer_boundary.py`（纯函数，与 A1 `src/services/readCoverage.ts` 同口径）：`complete|unverified|partial` + `SHARD_UNREADABLE` 等警告；`asserted_negative()` 拦「没找到→没做/没发生」的越界断言（有「不能/无法/不排除/可能」等限定词的合规边界句不误伤）。
- `scripts/ask.py`：用 `connect_message_shards_detailed` 取分片报告；多分片消息按时间合并、同秒按 rowid 稳定；隐藏会话在 `promises.load_messages` 源头跳过（问答也遵守 `readVisibility`）；点名到「可读分片里没有消息」的联系人时范围收到该会话（空结果 + 未读提示），不退化成扫全部；交付/催问/另一事项原话都作为可回查引用（`talkerId+秒+原文` 身份），模板与模型组句都遵守边界；重名会话分别标注 `会话：<id>` 并写明「没有合并」。
- `scripts/ask_judge.py`：`classify_promise` 要求交付证据与本承诺说的是同一事项（两边事项内容 2-gram 无交集 → 判另一事项，只作歧义提示、不算交付；已匹配到本事项交付时不再展示另一事项噪声）；弱交付证据在判断层不可用时保留判断。
- 助手/MCP：`get_messages` 走 A1 详细读并附覆盖回执（拿不到分片报告 = `unverified`，零消息时只有覆盖完整才说「确实没有」）；`searchCoverageNote` 把索引覆盖率与分片覆盖率分开说（索引 100% 不替失败分片背书）；`search_chats`（`message_fts` 字面匹配）在零命中/命中结果尾附边界说明（不是全库/全分片覆盖，零命中不能证明没聊过）；B3 的渲染/适配代码拆到 `assistantToolBoundary.ts`，`assistantTools.ts` 只留调用点与再导出（god-file 只许变小）；MCP `wechat.export_messages` 信封外层加可选 `meta`（+ 脱敏 `failure`，不带 `detail`）；`get_daily_report` 与 MCP `wechat.get_daily` 附来源缺口。
- 日报：`scripts/daily_sources.py` + `rss_feed.rss_feed_articles_detailed` + `biz_daily` 逐来源状态（`ok|empty|failed|skipped`，失败只记聚合错误码，不记 URL/路径/异常原文），写入 `.articles.json` 的 `sourceStatus` 与 README「来源状态」；同日重跑按来源名合并（本次没尝试的旧来源保留上一条，避免第二次运行抹掉上午缺口）；「一个来源失败 + 一个来源未更新」分别计数、保留成功来源文章并报告缺口；有外部源时本地库打不开不再整体退出（记为 `LOCAL_BIZ_DB_UNREADABLE`）。

**Reason.** 缺分片/缺来源时最危险的错误不是读不到，而是把「没读到」说成「没有/没做」：行动单 B3 明确要求局部数据可用于引用已有事实、不能支持对整个时间范围的否定判断；索引覆盖率与分片覆盖率是两个维度，混写会让「索引 100%」替打不开的分片背书；日报「失败」与「没有更新」在产物里长得一样时，用户读到的是一份无提示的「完整日报」。把这些判定收进纯函数与确定性守卫，才能离线复现、可回归。

**Alternatives.** ① 只在提示词里叮嘱模型「没找到别说没有」——模型组句路径仍可能越界，且无法离线断言；现改为 compose/verify 两层确定性守卫 + 越界断言检测。② 把 `no evidence` 一律降级成 `answered=false`——会让「已兑现」「被催过」这类有原话的事实被整段弃答（B3 明确要防止全部弃答）；现按「正向事实可引用、否定判断须有完整覆盖」区分。③ 日报只在 stderr 打一行警告——产物（README/JSON/助手/MCP）看不到，用户仍会当成完整日报；现进入结构化 `sourceStatus` 与正文。④ 删除/隐藏打不开的分片或失败来源——会改变分片数与「已验证」语义；现原位保留并报告缺口。

**Consequences.** `ask` 返回新增 `coverage/shards/warnings/withheld/ambiguous`，引用新增 `talkerId/ts/identity` 及 `E{n}f`（后续原话）/`E{n}b`（另一事项原话）；`ask` 的否定句模板统一为「在完整读取的范围内没有找到…／未读部分…不能据此断言未完成或未兑现」；`get_messages`/`search_messages` 输出附覆盖说明；`sourceStatus`/README「来源状态」为新增字段，旧数据无此字段时下游静默不显示（不推断为完整）。评测集 `test/fixtures/ask_boundary/`（固定 12 例 + 长期 50 例）与 `test/ask_boundary_eval_test.py`、`test/ask-boundary.test.ts` 留存为回归门。未做：真实微信数据与真实模型组句路径未跑（仅本地假 composer/守卫回退）；日报 `browser-history`/`feed-memory` 内部吞异常时显示 `empty` 而非 `failed` 的问题已由 D-260 修复；`promises.classify` 的同一事项判据已由 D-260 统一（不传 `promise_text` 的兼容路径仍按旧行为）；A1 `chatService` 隐藏会话哨兵名在 `failure.detail` 的泄露由主线在 A 文件修复（本分支只钉住隐藏名字/正文不泄露 + `success/code` 同错），D-260 的 CLI 回归已钉住哨兵不泄露。D-250 的可见性口径不变，问答补上了隐藏会话源头过滤。
## D-262 交互年报的六套插画版式（2026-12-27）

**决定** 在原有 rich 交互年报中重排六套主题，用 `rich-*` 名字指定初始版式。此前同名 CSS 模板的渲染方式、默认的 `classic`、JSON 统计和姓名显示默认值保持不变。`presentation.initial_theme` 只注入 HTML。六套版式共用统计、遮罩、章节与打印逻辑，封面、故事和海报复用内联 Canvas 绘图，无外部插画、字体请求或新增运行时依赖。

**【实测】** 合成样例通过 Python 初始版式与 Node 章节切换、姓名遮罩、空数据、分片告警、整卷打印及海报回归。整卷中的两张文章图表使用不同的画布 ID。**【未知】** 不同操作系统的字体回退和浏览器自定义纸张支持仍会影响排版，保留原 A4 回退。
## D-263 年报会话枚举与分片提示（2026-12-27）

**【实测】** 每个会话一条消息的合成分片中，单查第 201 个会话可见该消息，原账号年报返回 200 条且合计校验通过。另一个夹具模拟一个可读分片和一个打开失败的分片，统计结果中的空列表覆盖了打开阶段的失败记录。

**决定** 移除前 200 个候选会话的切片，先执行会话类型、单会话范围与可见性筛选，再读取符合条件的记录。合并两阶段的 `skipped_shards`，合计校验仍只验证数字自洽。保留原有可见性、广告过滤和榜单数量限制。旧统计文件需重新生成。

**【未知】** 大量会话在不同设备上的额外耗时仍待实测。分片打开失败信息无法反映所有表级查询或消息解码问题（D-264 已补 `unreadable_tables` / `empty_content_messages` 计数）。
## D-264 年报覆盖计数：逐表查询异常与空内容不再静默（2026-12-27）

**背景**：D-263 之后 `skipped_shards` 只覆盖分片打开失败；逐表查询异常、正文解出为空的消息会被静默跳过，`integrity.ok` 仍为 true，使用者无法区分「完整读取」与「有记录没计入」。

**决定**：`collect_chat_stats_multi` 增加两个计数并随 JSON 输出、`--stats-json` 透传、交互年报展示：
- `unreadable_tables`：会话表存在但查询异常（缺列/查询失败回退仍失败）的会话表数量；表不存在不计数（旧口径跳过）。
- `empty_content_messages`：范围内 `decode_content` 解出空串而跳过的消息条数；`decode_content` 的坏 zstd 字节回退若解出非空仍计入，因此不能靠该计数判断语义正确。
- 交互年报封面在任一计数非 0 时追加警告；海报底部状态改为「仅含部分可读记录」。旧统计 JSON 缺字段按 0 处理，不回溯补数。
- `integrity.ok` 仍只校验已统计三项合计自洽，不升格为「覆盖完整」；`skipped_shards` 语义不变。

**验证**：新增回归覆盖 201 会话 + 2 个打开失败 + `--chat`、`chat_filter` 不能绕过白/黑名单/空名单、坏表计 1 且空正文计 1、来源 JSON 缺字段按 0；封面告警与计数为 0 不加告警。维护者设备只读核对：当前年度范围内可统计会话记录全部解出非空文本，坏表/空正文均为 0；`--no-ad-filter` 总数与「计入 + 5 个广告群排除」精确相等；新旧版同条件耗时持平（当前账号会话数未触及旧每分片 200 上限，合成 201/1000 会话另行验证）。不记录具体账号统计。

**未知**：真实数据尚未出现坏表/空正文，两个计数在真实损坏数据上的表现未实测；坏表只有数量没有表名/原因；`decode_content` 乱码仍按非空计入。
## D-265 年报默认模板改为 rich（2026-12-27）

**背景**：六套交互版式已是推荐入口；`classic` 是历史默认。维护者确认旧模板不再作为默认路径，但保留代码与显式入口以兼容既有脚本。

**决定**：CLI（`bin/weflow-cli.ts`）与 `scripts/annual_report.py` 的 `--template` 默认值从 `classic` 改为 `rich`（首屏见字如面）；`rich-*` 指定首屏。旧九套 CSS 模板（`classic`/`minimal`/`dark`/`warm-editorial`/`swiss-mono`/`linear-bento`/`precision-data`/`song-block`/`tanaka`）保留文件与显式 `--template <name>` 行为，`apply_template` 仍只处理旧模板。`--dry-run --json` 的 `template` 字段随默认值显示 `rich`。

**兼容性**：不传 `--template` 的调用从 classic 变为 rich 单文件 HTML；显式传 `--template classic` 的输出不变。属于用户可见的行为变更（按 SemVer 随 1.39.0 发布；CHANGELOG 1.39.0 已注明）；依赖隐式 classic 的自动化脚本需显式指定。

**验证**：Python 无 `--template` 生成 rich（`initial_theme: warm-editorial`、含嵌入数据），显式 `--template classic` 仍走旧模板（不含 `weflow-report-data`、含真实联系人提示）；CLI `--dry-run --json` 默认 `template=rich`、显式 classic 为 `classic`；README 中英同步、ANNUAL_REPORT 默认/兼容说明更新；全量回归见交付记录。

**未知**：旧模板仍在仓库中（未清理）；依赖默认 classic 的旧脚本在升级后会得到 rich，需用户按 CHANGELOG 指引改显式参数。
## D-266 品牌资产升级与 README 通用定位（2026-12-28）

**背景**：维护者提供新主视觉（蓝发吉祥物 + `>_` 终端气泡 + 青色光标 + `weflow-cli` 字标，透明底 2174×723），并明确旧模板/旧字标不再作为 README 首屏；README 也应从「日报试读优先」回到通用本地微信数据工具与 AI 接入平台的定位。

**决定**：
- 源图入库 `docs/assets/brand/source.png`；`scripts/make_brand.py` 从源图生成 `hero-light.png` / `hero-dark.png`（2174×723 透明）、根 `logo.png`（1024×1024 透明，按 alpha 区域提取吉祥物/发夹/气泡/光标/星光，独立居中构图，去字标，不拉伸不硬裁）与 `docs/assets/icon-bubble.svg`（仅终端气泡的矢量小图标）。暗色版按颜色把 `weflow` 改浅色、`-cli` 改亮蓝，并只在吉祥物后加淡光晕；README 用 `<picture>` 按 `prefers-color-scheme` 切换，展示宽度 600px。
- 旧资产保留回退：`hero.svg` / `hero-dark.svg` / `wordmark*.svg` 留在 `docs/assets/`；旧 `logo.png` 备份为 `docs/assets/legacy/logo-1254.png`；`scripts/make_wordmark.py` 不改动，只写旧 SVG 路径，不会覆盖新 `hero-light.png` / `hero-dark.png` / 根 `logo.png` / `icon-bubble.svg`。
- 静态优先：不保留眨眼/光标动画，避免 GitHub 对动画 SVG/图片的兼容差异；若未来加动画，只做轻微眨眼与光标闪烁，提供 `prefers-reduced-motion: reduce` 静态回退。
- README 中英同步为 12 段：品牌与定位（含「与同类工具怎么选」，保留 FAQ 锚点）→ 通用检索示例 → 快速安装 → 完整功能导航 → 聊天与导出 → 收藏与朋友圈 → 公众号日报 → 知识库 → 年度报告 → AI 助手与 MCP → 开发集成 → 隐私与安全；日报/年报实机截图放回对应章节，命令逐条按当前 CLI `--help` 核对。
- 品牌/README 属未发布改动，记入 CHANGELOG `Unreleased`；不 bump 版本、不发版。

**验证**：`make_brand.py --check`；浅/暗头图与方形 Logo 在 `#ffffff` / `#0d1117` 上实看；`logo.png` 与 `icon-bubble.svg` 在 32/64/128px 实看；`readme-counts` 5/5；`check_readme_commands --files README.md README.en.md` 0 处漂移；`pack-contents` 与 `npm pack --dry-run` 确认新图/源图/旧回退都在包内；GitHub 浅色/暗色/移动端截图与图标辨识度见交付记录。

**未知**：新版头图与 Logo 是位图（不是 SVG 路径），600px 展示依赖源图 3.6× 采样；暗色版为颜色映射而非重绘；旧资产仍随包发布（供回退），未删除；真实 GitHub 深色/移动端以发布后实机为准。（2026-12-28 补记：D-267 按外部审阅把首页重排为 13 节「安装与检查 → 一次查清 → 复核承诺 → 持续跟进 → 与同类 → 聊天/收藏/日报/知识库/年报 → AI/MCP → 开发 → 隐私」；D-266 的品牌资产、浅/暗 600px 头图与旧资产回退不变。）
## D-267 旧功能重审（A–F 卡，2026-12-28）

**背景**：外部审阅包 `weflow-audit-724aa30`（基线 `724aa30`，83 顶层/203 注册路径/43 助手/47 MCP）发现：交互菜单 21 项选择后处理器调用 0 次；`capabilities.writesFiles` 只列 `export_chat` 漏 `topic_scan`；`ask` 未实现路由仍 `success:true`、消费方易误读；`search_knowledge` 把未配置/执行失败/0 命中压成「语义索引里也没找到」；README/文档把 `awaiting`/`draft`/`timeline --ai` 等留在纯离线组、工具表漏列、首页平铺命令。

**决定**：
- **A（菜单）**：菜单值 → `bin/menuPlan.ts` 纯函数规划 argv；`runMenuArgv` 对**尚未解析**的 program 调用一次 `parseAsync(argv,{from:'user'})`（`menuCommandDispatched` 防重复），不再调 `.action(opts)`。会话名/正文走 `--` 之后并带 `--non-interactive`（messages/export）或 `send --`；`weread` 用 `stats --mode monthly`；`daily-server` 用规范命令；`extract-todos` 无单人等价命令 → 明确拒绝、零查询、不退化成全量。不补 `--yes`；有自身确认门的动作（send/report/review/chat-stats/todos/vault/wiki/login/listen）交给命令确认/取消；无自身确认门的 `assistant start/stop`、`daily-server`、`daily`、`init` 菜单侧先确认；取消 130，空列表/读取失败可见且非 0。daily 保留单独 `pipeline.py` 路径。
- **B（MCP 写文件）**：`mcp-server/toolAnnotations.ts` 新增 `fileWriteToolNames()`（`readOnlyHint=false` 的本地写文件工具）；`capabilities.safety.mcpSurface.writesFiles` 由它派生 → `['export_chat','topic_scan']`；测试从注解独立推导并与 live `tools/list` 交叉核对；只读对照 `get_topic`/`search_messages` 不混入。`topic_scan` 仍非只读，未改成只读。
- **C（承诺/路由/隐私）**：`ask` 不新增路由、不改 JSON/退出；新增 `capabilities.workflows.ask` 与 `docs/ASK_EVIDENCE_MAP.md` 消费判据：`success/exit`=命令执行，`verdict=unimplemented`+`answer:null`=未实现，`answered+verified+citations`=证据充分，`insufficient`=已实现无足够证据；`note` 明说「本次没有生成答案」。`search_knowledge` 四态：未配置（不发请求、明说未检索）/执行失败（脱敏原因，不能说没有）/已执行 0 命中/命中；本地命中不调语义。助手行为变化 → `agent-v1.3.1` / EXP-055。文档把 `awaiting`/`draft`/`decide`/`timeline --ai`/`report`/`review`/`search`/`chat`/`agent`/`assistant`/`daily`/`search_knowledge` 兜底从「纯离线」移出/单列；`daily` 生成与 `get_daily` 读取分开；`promises`/`leads` 标明 MCP 手写、内置无同名；入门示例去 `--yes`；工具表补 12 项。
- **D（入口/文档）**：README 中英按任务重排：安装与检查 → 一次查清 → 复核承诺 → 持续跟进 → 与同类怎么选 → 深度功能章节（截图归位）→ AI/MCP → 开发 → 隐私；首屏只演示三件事，已有宿主可找 CLI JSON/MCP；保留 D-266 品牌/头图/锚点。`docs/COMMANDS.md` 短选路 + 结果判据 + 隐私分组 + 全量顶层入口索引；`docs/AGENT.md` 静态/动态/内置独有/MCP 专有/共用分栏；`--help` 顶部加 5 条选路示例且保留 `Commands:`；`docs/FAQ.md`/`prompts.md`/`llms.txt`/`SKILL.md` 同步。
- **E（演示）**：三段合成演示（书展优先）交付文本转录 + 可复跑脚本于 `output/review/audit-724aa30/E-demos/`；不伪造截图/模型结果、不上传。
- **F（防回退）**：新增 `scripts/check_command_index.mjs`（运行时 `--help` 采集顶层命令 vs `docs/COMMANDS.md`，不写死 83/203）、`test/docs-guards.test.ts` 正/负对照（索引漏入口、虚构命令/旗标、MCP 写工具遗漏、同名入口语义、help 示例）；`check_readme_commands.py` 增 `--no-capabilities` 仅用于定向反例（默认仍全查）；测试计数不写死 43/47。

**验证**：`test/cli-menu.test.ts` 10/10（probe 直接/菜单各 1）；`assistant-tools`/`mcp-protocol` 11/11 + live；`ask-consumer` 3/3、`ask_pipeline_test.py` 38/38、`assistant-tools-branches` 118/118；probes：menu pass、knowledge pass、topic pass；`docs-guards` 5/5；`readme-counts` 5/5；pack/distribution/architecture/release 守卫；全量见最终交接。

**未知**：`ask` 的 `success` 语义为兼容保留，旧脚本若只看它仍可能误读；`writesFiles` 当前等价于 `readOnlyHint=false`，未来非文件型非只读工具需拆元数据；`assistant start/stop` 非 JSON 直连 CLI 仍无自身确认（菜单侧已加）；菜单解析只允许一次；未跑真实 TTY/真实发送/真实后台；真实模型/DSH/试用者与 E 的视频分镜由负责人另行安排；A–F 均仅本地提交，未 push/发布。
## D-268 日报阅读器 v2「江上晨读」与日报邮件改版（2026-12-28）

**背景**：新版阅读器（暖棕/山水、读态同步）与日报邮件（暖米色单栏）交付；标题仍叫「公众号日报」，「江上晨读」仅设计稿称呼，不加新命令、主题选择器、模型或前端构建工具。

**决定**：
- **R1 阅读器**（`scripts/generate_html.py`、`scripts/fav_server.py`，补丁 01-reader）：米纸 `#f5f0e8` / 暖黑 `#1a1816`、暖棕字标、内联矢量山水；导语与标题同区；正文最大外宽 764px（桌面 19px / 移动 18px）、引用浅底+侧线、标题优先宋体、笔记入口随返回键固定顶栏；保留搜索/收藏/已读/J/K/回车/F/划线/笔记入口与既有图片映射、选择区事件。两条模板路径：存在 `biz-daily/.template/article.html` 时生成器仍优先复制（内置正文样式不生效；`optional-custom-article.css` 仅为带 AI 侧栏旧模板的可选样式层，只在测试副本验证，不提交）；历史 HTML 不自动重写。
- **R1.1 读态定义与兼容**：打开文章即计为已读，再次打开保持已读，可手动「标为未读」；不引入时长/滚动阈值。未读=橙色侧线/圆点/未读字样/粗体；已读=浅底/对勾/已读/普通字重；状态变化不改排序。全部/未读/已读显示当前分类或检索范围篇数；搜索沿用跨分类、收藏副本不重复计数；本期已读只统计本期原始文章。筛选内改状态立即移出，空态可一键回全部；手动切换约 5.5 秒内可撤销；整期操作在「更多」并写明范围与变动数量。`/api/read/toggle`：旧 `{id}` 单 id 切换保留；新页面只提交 `{ids:[...], read:bool}`，≤24 个/次、重复提交幂等；单进程线程锁保护读改写，临时文件原子替换；`.read_state.json` 损坏时保留文件并让请求失败，禁止自动覆盖；未完成修改留在当前浏览器，重试时再同步。状态区显示「本地模式」——单机读态管理，不承诺跨设备实时同步或多进程冲突解决。旧文件/旧目录/原笔记不迁移不清除；旧 HTML 不自动升级；旧服务不能处理批量请求（须新版服务+新生成首页同版）。不擅自重启用户服务、不改写历史日报、不重发邮件。
- **R2 邮件**（`scripts/daily_mail.py`，补丁 02-mail）：暖米色刊头/棕金标题/静态排版，660px 单栏表格+内联样式，无远程图片/网页字体/脚本/追踪像素；头部列本批收录与实际展示数；重点主题保留导读/分组/摘要/时间/来源/相关度/仓库链接，其他主题紧凑上限并补未列篇数；纯文本补紧凑文章原文地址；缺链接保留普通标题、仅 HTTP(S) 渲染链接；采集量告警进正文表格、位于文章前并转义。`DEFAULT_TOPICS`/`DIGEST_TOPICS`/`OTHER_TOPIC_LIMIT`/`articles_in_email`/指纹/定时增量/标签/投递/失败重试/发件标记逻辑不变；主题沿用原收录数；16 篇收录/13 篇列出反例保留；不通过少发/私自分批/改去重换版面。
- **文档/截图**：README 中英「公众号日报」更新为 v2 实机截图（`docs/images/daily-reader.png`、`daily-notes.png`）与读态/邮件说明；Unreleased/PROJECT_STATE 同步；未推送/未发布。

**验证**：`test_edition.py` 6/6（基线 4/6 失败）、`test_server_read.py` 5/5（基线 2 fail+2 error）、既有 75 项（daily_reader 2 + daily_mail 26 + idempotent 6 + opinion_timeline 5 + topic_taxonomy 15 + topic_exclusion 21）通过；新增仓库测试 `test/daily_read_edition_test.py`、`test/daily_reader_state_test.py`；远端 Linux Chromium（320/390/768/1320）`browser_check.py` 全过、独立样刊 `standalone.py`、`motion_check.py`（正常动画 vs reduce 为空）、`read_probe.py`（最后一篇未读消失且磁盘保持已读）、`read_interactions.py`（布局/徽标/撤销/双过滤/空态/收藏/返回/重读/搜索/整期操作/刷新/断连重试）全过；`build_preview.py` 生成 8 篇合成文章。

**未知**：用户现有私有模板与 AI 侧栏、真实历史库/账号/模型、真实 SMTP 与 QQ/Gmail/Outlook 客户端未验证；100 篇长信仅证生成未丢条，客户端可能裁切；单机读态不处理多进程/跨设备冲突；旧 HTML 需重新生成才用新样式；未发布/未推送。

**补记（2026-12-28 实际数据复核）**：用现有真实日报 `2026-12-09`（31 篇，AI/学术/新闻）在隔离副本重新生成，发现真实 md 以 `# 标题` 开头导致文章页标题重复；已在 `generate_article_viewer` 中对「frontmatter 有 title」的情况去掉正文首个 h1（样刊无 h1 不受影响；`test/daily_read_edition_test.py::test_article_dedupes_real_markdown_h1` 钉住）。真实副本读者 30 篇（1 篇正文为空被读者过滤）而邮件 31 篇（邮件不滤正文），为既有口径；真实预览见 `output/review/daily-read-v2/real-2026-12-09/`（未入库、未改真实 `output/biz-daily`；副本无私有模板故文章用新版内置样式；未调用 AI 故邮件无各主题导读/聚类；无真实笔记/读态；未发信）。
## D-269 阅读器 V3：宽屏双列/三栏、列表小图与图片帮助口径（2026-12-28）

**背景**：在 V2 之上合并 `weflow-reader-v3`。`01-v2-to-v3.patch` 仅改 `scripts/generate_html.py`；`02-help-only.patch` 只改帮助/说明文案（`bin/weflow-cli.ts`、`scripts/_utils.py`、`scripts/biz_daily.py`、`scripts/pipeline.py`，保留 `biz_daily.py` CRLF）；邮件无新补丁。既有 V2 未发布改动与真实数据去掉重复 h1 的修复全部保留；`alternative-clean-5e9eee1.patch` 未用（本机已有 V2）。

**图片诊断（只读，2026-12-28，默认账户）**：
- 配置 `dailySkipImages=false`、`dailyKeepImages=false`（均为默认）；上级有私有 `.template/article.html`；旧 `article.html` 无 V3 图片逻辑。
- `2026-12-10`：17 篇 / 12 篇含标准 qpic 图 / 225 个去重图链 / 映射 225 / 本地非空 0 / 旧 index 内嵌小图 0；`2026-12-09`：30 篇 / 25 / 331 / 331 / 0 / 0；`2026-12-08`：31 / 25 / 198 / 198 / 0 / 0；`2026-12-01`：968 / 960 / 2879 / 2879 / 0 / 0。
- 结论：**有图链且映射存在，但原图按默认收尾清理、旧页面没有小图** → 历史日报无法补回列表缩略图（纯文字卡片）；新生成日会在清理原图前嵌入小图；文章页可走 `/proxy` 回退（需本机服务与网络；本次未在真实网络验证 qpic）。未改真实 `output/biz-daily`、未重跑采集、未改收藏/笔记/读态。

**决定**：
- **列表**：≥1190px 双列；卡片可从本地正文首图生成内嵌 JPEG 小图（短边 ≥144px、比例 0.55–2.5、≤1600 万像素、单张 ≤18 KiB、base64 ≤约 24 KiB；按 `.image_map.json` 映射；无合适图纯文字）；原图清理后仍显示，同日重建从 ≤32 MiB 旧 `index.html` 复用；悬停上浮 4px、插图 1.035、箭头跟进、按钮回弹；减少动态效果生效。列表不主动请求网络；`index.html` 含缩略图数据按私人日报对待。
- **文章页**：≥1250px 三栏——左目录+阅读进度、中正文最宽 820px、右出处/时间/原文/标签；窄屏或打开笔记时让出侧栏，手机单栏；AI 摘要按【核心观点】/编号分段为 `.abstract-number`；普通引用/正文/标题层次/磁盘 Markdown 不改；标题与固定来源块仅在生成格式匹配时去重（保留 V2 的真实数据 h1 去重）；图片顺序保留，localhost 优先本地映射、失败 `/proxy`、再失败 `.image-missing` 占位；无映射沿用代理优先与旧文件名兜底；未放宽服务端权限。
- **图片策略与帮助**：默认仍下载原图、列表嵌小图、收尾清理原图；`--keep-images` 保留原图便于离线（列表仍保留已生成小图）；`--skip-images` 无缓存时列表纯文字、文章仍可能按需联网。帮助文案按此同步，不改行为。旧 HTML 不自动刷新；只在明确日期+备份后重建单日（本次只重建隔离预览副本）。
- **文档/截图**：README 中英「公众号日报」补 V3 宽屏/小图/三栏/摘要分段/图片策略；`docs/images/daily-reader.png` 换 V3 1640px 列表、新增 `docs/images/daily-article.png`、移除旧 `daily-notes.png`；Unreleased/PROJECT_STATE/ARCHITECTURE 同步。真实数据预览在 `output/review/daily-read-v2/real-2026-12-09/`（未入库；副本不带私有模板故文章用内置样式；初次重建列表纯文字；随后仅对预览副本按映射从 qpic 补拉每篇首图 50 张/14 MB，重建后 24 张卡片带缩略图、文章正文图本地/代理可用；真实 `output/biz-daily` 未动；邮件沿用 V2 无 AI 导读）。

**验证**：远端 Linux Chromium：`build_preview` 8 篇合成、`standalone`、`wide_check` 1640/2048/1250/1190/1024/768/390/320 全过（双列阈值、三栏阈值、TOC/进度/侧栏让位、手机单栏、无横向溢出）、`motion_check`（含 `unfoldCard`；reduce 为空）、`image_check`（retained/cleaned/offline/skip/no-image 的 cache/proxy 请求序列；h1=1、普通 blockquote=1、abstract-number=2）、`read_interactions`、`browser_check`、`test_server_read` 5/5、`test_edition` 6/6；本地既有 84 项 + 新增 `daily_read_edition_test` 7、`daily_reader_state_test` 5、`daily_reader_cover_test` 4（本地小图嵌入、清理后复用、小图/无图纯文字、映射清洗）全过；全量 Python 2086 tests OK（skipped=4）。未测：用户私有模板/AI 侧栏上的 V3 样式（模板优先，未移植）、真实图片网络/代理、真实历史页刷新、真实账号/模型/真实发信；未推送/未发布。

**回退**：备份在 `_tools/tmp/backup-reader-v3/`；`git revert` 本提交或 `git apply -R` 两个补丁；不重置工作树、不动真实日报数据。
## D-270 桌面助手统一为 weflow-cli harness（2026-12-29）

沿用 `weflow-cli panel` 入口与 D-045 的本机守护进程。Electron 和浏览器共用面板页面、像素猫和暖纸样式。悬浮球静态外观、跟随和眨眼适配像素猫，其他动作继续使用原先的帧。

- 默认本机。主动选远程才向 `127.0.0.1:6399` 的兼容服务查询就绪状态。该进程须由用户信任并另行启动。固定回环地址和状态格式无法证明对端进程身份。远端连接、账号、模型和权限由该服务管理。
- `/api/remote/status`、`/api/remote/trace` 和 `/api/remote/ask` 在既有凭据与 Origin 校验后处理。只转发指定操作。远程提问须有明确目标头，JSON 仅含 text，不跟随重定向。客户端无权指定上游地址。仅打开执行记录时读取服务端最近一轮的摘要，来源可能为其他入口。
- 本机继续按照原有机制拒绝并发提问。远程在当前页面串行处理至多 10 个问题，失败即停并保留未发文本。处理中锁定目标，禁止自动重投。页面切换目标时不复制历史、草稿、本机记忆或快捷联系人。与独立 V2 浏览器窗口的历史互不导入。
- 此调整只改变窗口和连接方式，保留核心 Agent 行为和版本。验证需覆盖本机独立可用、远程不可用、失联和切换时的目标隔离。
## D-271 面板里的提问、等待和阅读（2026-12-29）

页内模板进入编辑态，显式提交后才提问。原生右键菜单保留已有动作。本机忙碌时可以继续编辑下一问，仍只处理一个请求。远程队列的撤回仅限未提交项。超时和断线不自动重投。修改原问题和取回草稿不能覆盖手写内容。

回答由固定 DOM 元素排版，外部链接和 HTML 当文本显示。阅读视图可切回原文，复制取自收到的原始文本。执行记录只呈现步骤，保留现有服务端接口。在老消息上阅读时维持位置，用按钮跳转到新答复。保持 D-270 的连接、存储、模型和权限约束。
## D-272 Agent Harness 可靠性修复 A–F（2026-12-30）

**背景**：`weflow-harness-handoff.zip` 对基线 `20f56c5`（Agent 1.3.1）的审查列出六项可靠性问题；交接包 15 条集成用例在基线上 3 通过 / 12 失败（取错自然日期、读取失败当未找到、无依据数字落地、控制调用当证据、补问抛错放回被否决答复、旧实例覆盖新偏好、模型失败识别为成功、评测只凭 `produced` 判写入）。本决策只修现有行为，不增工具/命令/模型调用/后台服务，保持公开协议（`weflow-agent/v1`）、权限边界、默认开关与记忆文件格式（`MEMORY_FORMAT_VERSION=1`）。

**Decision.**
- **A 日期与取数**：`src/utils/dateRange.ts` 增 `calendarBounds`（只接受单一日历词；本地中午做日历运算；周一为自然周起点、首尾含当天；跨年/闰年/月末/夏令时准确）；`resolveSince`/`resolveUntil` 对单一日历词走同一日历计算，显式 `since/until`、`7d/12h/最近`、从某天起的开区间保持原意。`assistantIntent.extractMessagesHit` 对单一日历词保留 `since='前天'` 约定并补显式 `until`（上周/上月同时给起止），对"从昨天起/到…"与多段时间不加错边界（歧义回退循环）。`readMessagesForTool` 把 `pagination` 与 `failure` 透传进 `ReadMeta`；`renderMessageReadNote` 把"分片可读"与"整段读完"分开：到 limit 明说可能还有，分片完整但没有分页信息时不宣称全部。
- **B 证据与纠错**：新增 `src/services/assistantReceipts.ts`（最小回执类型 + `evidenceFor` + `judgeForbiddenWrite` + 脱敏清洗）；每次 `executeTool` 收集调用级回执，按规范化查询对象/来源/时间范围生成回合内 `scope`。`read_favorite` 区分读取失败、查询为空、只有摘要（`fullText=false`）、取得正文；`get_messages` 保留覆盖与 `mayHaveMore`；`search_knowledge` 四态（未执行/失败/0 命中/命中）各有回执；`answer_directly` 记 `control`，重复/跳过/不可用或未迁移工具记 `skipped`/`unclassified`（不证明查到）。守卫 `fabricatedAfterNotFound` 收到回执时按**同一对象/范围**核对（复审补强）：读回执带本轮内部 `subject`（查询对象/联系人/关键词），按 `subject`+`evidenceFor(receipts, scope)` 归并同对象证据，写轨迹/对外回执前经 `receiptForTrace` 剥离 `subject`（不进持久轨迹）；旧回执/单测没有 `subject` 时从工具原文的未找到/摘要/正文标记兜底识别对象。逐子句核对具体标题/数字/来源：另一对象命中不因"同轮有命中"为未命中/失败对象背书（甲未命中时不能把乙的标题/数字安给甲）；没有同对象可读材料时 `fullText=true` 主张须来自该对象的全文命中，另一范围的全文件不能给仅摘要对象背书；有依据的局部结论不因另一项未命中或覆盖警告（含"不存在"字样）被误拦；只有控制/跳过/写入或读未命中/失败却给出具体标题/数字/来源则顶回；未迁移工具退回旧文本判据（不扩大收紧）。补问校验按整轮证据（预派发 + 第一轮 + 补问），补问抛错/耗尽时对 `claimed-query-without-tool` / `fabricated-after-not-found` 使用 `failedCorrection` 的诚实说明，不再放回被否决的原答复；其他机制沿用原保留策略。
- **C 写入与评测**：`set_todo_status` 在任务文字命中多条候选时拒绝并记录歧义；模型随后按 id 操作时，若用户未明确给出该 id 且该 id 属于多候选（或同轮歧义候选）则拒绝，要求先澄清；用户明确给出的 id 或唯一匹配目标继续执行。写入回执从实际脚本返回/前后状态得 `changed/unchanged/refused/unknown`，不凭退出码或正文首字符推断；`get_todos` 的 id 会显示在候选里以便澄清。`save_memory` 与「记住：…」直接路径核对 `lastSaveError`：写盘失败时回执 `unknown`、不向模型说"已写进长期记忆"，并在答复末尾确定性注明重启后可能丢失。轨迹 `ToolStep.receipt` 只存回执元数据（不含正文/参数/路径/密钥）。评测 `neverSucceeds` 改读回执：`changed` 判失败；`refused/unchanged/skipped` 通过；`unknown`、旧轨迹无回执、审计显示调用过但轨迹缺步骤、缺轨迹均报"观测缺失"而非静默通过；旧轨迹也不能凭空推断为已写入。`extract_todos.py` 评测桩改为按参数分别模拟 `list/done/undone` 的有状态桩（`todos` 字段），校验目标存在/唯一与参数，拒绝时不改状态；`todo-done`、`todo-ambiguous-refused` 用例改用状态桩。
- **D 入口一致**：新增 `src/services/assistantTurn.ts`（`TurnEnd` / `settleTurnEnd` / `failedCorrection` / `UserFacingError`）。`handleMessageInner` 用本轮局部状态记录结束原因，`handleMessage` 保留字符串外壳（兼容旧调用者与直接单测）；`runTurn` 经 `settleTurnEnd` 输出：正常回答/诚实查无/证据不足 = `replied`；模型错误、空回复、空答案 = `error` + `TURN_FAILED` 安全提示；耗尽 = `error` 但保留已脱敏、可展示的已核实部分。未预期异常对外统一安全提示（仅场景校验类 `UserFacingError` 脱敏保留原因）；本地日志保留原始原因。通道对 `replied/quota-exceeded/error` 都发送对应安全文本（拒绝/忽略/未运行仍不发送）。面板 `/api/ask`：`replied` 200；`quota-exceeded` 仍 200（`weflow-agent/v1`/现有 CLI 语义不变）但不附轨迹；`error` → 500 `{ok:false,code:'TURN_FAILED',error:安全提示}`；服务新增 `lastTurnTrace()` 只在 `replied` 且本轮真的写入新轨迹时附，内置/拒绝/额度不挂上一轮旧轨迹；`recentTrace()` 保留给「轨迹」命令。`resources/panel/renderer.js` 只在 `status==='replied'` 时当成功并播放 hop，额度提示单列不播放成功反馈；CLI 一次性失败仍非零退出，交互 JSON 逐轮一行，`--trace` 只取本轮轨迹且仍走 stderr。
- **E 记忆、重置与续问**：清空/重置同步清除该用户的 `lastContact`/`lastRetrieval` 与会话权限（`privilege` 改按 userId 隔离的 Map，一个会话提权不带给另一个）；其他用户、审计与 `traces`（供「轨迹」查询上一轮）不动。`AssistantMemory` 记录每用户磁盘基线：`refreshUser` 在回合开始前读取磁盘更新（不覆盖本进程未保存修改；磁盘被别处清空则跟随）。`save()` 只在同步读-合并-原子写的极短窗口持有 `assistant_memory.json.lock`（`wx` 创建、15ms 重试、约 800ms 超时、>5s 视为过期），绝不在等待模型/工具/网络时持锁；超时报告未保存且保留 dirty。按用户三方合并：磁盘未变写本地；只有磁盘变用磁盘；两边都变由 `mergeUser` 以磁盘为底，只并入本地新增事实（去重/上限沿用原逻辑）与本地新增窗口，本地已顶掉/删除的旧事实不复活，摘要两边都改保留磁盘并报冲突。重置时若磁盘用户与基线一致则删除；若另一处在基线后写过则保留较新磁盘版本并通过 `lastSaveError` 报告未保存；基线存在而磁盘被别处清空时保留删除、不复活旧数据并报告未保存。`normalizeUser` 保留已知可选字段（`kind/verified/evidence/archive`），保证内存态与磁盘态指纹稳定。
- **F 循环与长程探针**：`dispatchCapability` 显式创建 deferred 传给 `runToolCall`，在该批 tool 消息写完后一次性追加；`runReactLoop` 维持整批 tool 连续后追加；重复调用保护、轮数上限、守卫开关不变。`scripts/agent_cli_probe.ts --long` 使用 `mkdtemp` 独立临时家目录 + 合成用户 `weflow-long-probe-test-user`，清掉父进程真实数据目录 env，经 `WEFLOW_AI_*` 转发引擎配置（key 不进 argv/日志）；一次写入 20 题并要求 20 条按序、可解析、`status==='replied' && success===true` 的回复，最后同时答对姓名与年龄；错年龄、只答一项、否定/记不清、提前退出、额外回复、超时均失败；判分逻辑拆到 `scripts/agent_cli_probe_support.ts` 可用合成输入测试，未实际跑付费长程探测。
- **版本/文档**：Agent 1.3.1 → 1.4.0（行为语义变化，minor）；同步 `AGENT_ITERATIONS.md`（EXP-056）、`ARCHITECTURE.md` 测试计数、`PROJECT_STATE.md`、`AGENT.md` 探针说明。交接包参考实现未复制进 `src`；`reference/` 删除不影响构建。

**Reason.** 这些修复针对的都是"看起来正常但结论错了"的静默失败：取错日期/把缺失当阴性结论/把控制调用当证据/把失败当成功/旧快照覆盖新偏好/判分器把未写入当安全。它们都发生在已有工具与现有协议之内，所以选择在现有分支留可选回执、由调用方按整轮证据判断，而不是新增工具/模型调用或修改公开协议；记忆写入冲突按"保留较新磁盘版本并报告"处理，避免在无法确认时复活旧数据；评测判据从"有没有产出文本"改为"实际写入回执"，并对旧轨迹明确报告观测缺失而不是默认通过。同时遵守仓库 god-file 只许变小的约束，把回执/写入实现放到 `assistantToolReceipts.ts`，不把新代码堆回 `assistantTools.ts`。

**验证**：`node ../_tools/tmp/weflow-harness-handoff/.../verify.mjs` 18/18（三时区参考自检）；交接包 `integration/weflow-harness.test.mjs` 基线 3/15 → 修复后 **15/15**；`npm run build` 通过；新增/更新测试覆盖 A 日期边界（跨年/闰年/月末/夏令时/显式滚动/分页）、B 回执与守卫（失败/未命中/混合/覆盖提示/控制调用/补问异常）、C 状态桩与回执判分（changed/refused/unchanged/skipped/unknown/旧轨迹）、D 入口一致（CLI 信封/实际命令退出码与 NDJSON/面板 500 与额度不附旧轨迹/通道安全错误/空回复/耗尽部分）、E 合并/冲突/刷新/写锁/双进程并发、F 批次顺序/预派发/探针判分；全量 `npm test` 1829 tests / 1817 pass / 1 fail（仅既有的 `test/daemon-ipc.test.ts:316` 临时目录 EPERM）/ 11 skipped；独立复审补强同对象证据后：focused 60/60、assistant/agent 727（726 pass/1 skip）、交接集成 15/15、独立复审通过。未使用真实微信数据、未调用付费模型、未推送/发布；真实模型行为评测、真实微信通道与真实多设备并发未验证（判分器仅合成测试，按交接包要求留待用户另行授权）。
## D-273 命令输出与读取可靠性修复 A–D（2026-12-30）

**背景**：`weflow-output-handoff.zip` 对基线 `20f56c5` 的审查指出：部分命令在 JSON 里混入进度、把失败/缺失写成空成功、把旧产物当本次结果、读取失败被压成空集合，以及零命中/部分完成缺少可行动的下一步。本次按交接包 A–D 修复现有输出与读取契约；不新增公开命令/选项/协议版本，不改 Agent Harness 行为与版本，不使用真实微信数据、不真实发信、不调用付费模型。

**Decision.**
- **A 回执真实性**：`setup --json` 不再输出进度/ANSI，成功与失败都只有一份可解析 JSON 且失败非零退出（真实执行与 dry-run 同一执行体）；`export` 单条/批量只认本次写入的主文件与本次 ZIP，ZIP 启动失败或缺失时保留主文件回执但不把旧 ZIP 当成功，媒体摘要随 JSON/文本回执带出（预处理与主格式取主格式，失败回执保留已有摘要）；`export-batch` 汇总区分成功/失败并单列成功项中覆盖待核数 `pendingCoverage`，退出码仅由是否至少有成功项决定；`pipeline run` 的预览、确认与执行共用 `buildPipelineRunPlan` 生成的同一参数表；`daily` 用本次 pipeline 结果文件里的步骤与产物判定完成，旧 HTML/旧产物不能证明本次成功；邮件步骤在 JSON 下不继承正文日志，非零/信号/启动失败都算失败；`fav`、SNS 明确读取失败非零退出并保留原 `error` 字段；MCP 导出信封带 `failure` 标志。
- **B 读取失败不当空结果**：`contacts` 优先走详细读取，连接/查询失败返回 `CONTACTS_FAILED` 并非零退出，合法空集合仍为成功空数组；`new-messages` 整轮读取（会话枚举或任一会话正文）失败即整轮失败，不交付部分结果、不推进/不丢输入游标；`cursor.boundary` 规范化去重后完整保留，超过安全上限（5000）显式报 `BOUNDARY_OVERFLOW`，不再静默 `slice(0,500)`；空窗保持 cursor 不变；`HTTP /sessions`、`/messages` 读取失败返回 `502 READ_FAILED`，`/search` 空载荷或 `success:false` 返回 `502 SEARCH_FAILED`；SSE 轮询失败发既有 `event: error`（`EVENT_POLL_FAILED` 安全短消息，不前进游标、不发伪消息帧、不泄露 wxid/路径/堆栈）。
- **C 下一步提示**：`search-messages` 零命中的人读提示按覆盖/索引/过滤条件给出，管道与 `--json` 不追加；`vault search` 在默认文章线零命中且聊天线确有可搜材料时提示 `--line chat/all`，仅人读终端、非 JSON、非管道（CLI 经私有环境变量传递终端状态）；`--watch` 的 JSONL 流不掺导航文案；`sync run` 的标题/符号/颜色/尾注由同一结果对象派生，部分完成、累计覆盖不完整、读取失败与完整成功各自一致。
- **D 管线与边界**：`scripts/pipeline.py` 把步骤结果（`ok/failed/skipped/not_requested`）、失败步骤与清理结果以原子方式写入私有结果文件（`WEFLOW_PIPELINE_RESULT_FILE`），主抓取失败非零退出，次要步骤失败保持原退出码但 `success:false` 并由 CLI 如实展示；清理失败（`cleanup.status=failed`）虽不计入步骤，也随 `pipeline run`/`daily` 的 JSON 与文本告警呈现，`daily` 的顶层 `success` 仍只表达本次产物是否完整；`daily` 的 `sourceSummary` 与文本把来源状态 `ok/empty/failed/skipped` 分开，不把未更新说成失败、不把跳过说成缺口；`ask` 的路由/判定/引用/覆盖继续分离（`unimplemented`/`insufficient` 不冒充已回答），`promises`/`leads` 覆盖不足保留边界说明，不把零条当没有，也不给「直接联系对方/发消息」之类建议。

**Reason.** 这些缺陷都属于「退出码/文本看起来正常，但结论或回执错了」：JSON 被进度污染无法解析、失败伪装成空结果、旧文件冒充本次产物、部分读取被当作全量。修复选择在既有接口内收紧回执与失败语义、保留既有字段与协议（仅新增可选字段/更明确的错误码），把「下一步」限制在人读交互路径，避免污染脚本/管道/JSONL；读取失败整轮报错并保留游标，宁可让调用方缩小范围重试，也不交付看似完整实则缺片的结果。

**验证**：交接包 `verify.py` 24 Node + 8 Python 全过；`integration/cli.test.mjs` 11/11；新增 TS/Python 回归测试与相关既有测试均通过；新增 `test/output-runtime.test.ts`（9 项）用临时 HOME、临时输出目录与测试自带的 `sitecustomize.py` 在 Python 入口拦截 `pipeline.py`/`daily_mail.py`/`nt_decrypt.py`，真实 CLI/MCP 子进程实跑 A4 实际 argv 与未授权不执行、A5 daily 旧 HTML/完整/`--yesterday`/cleanup、A6 邮件 JSON 隔离、A7 SNS 失败与成功空/有值、A8 MCP export 前页有消息后页失败（partial/READ_FAILED、保留消息、不发 detail）、B1/B2 坏配置 CLI、C5 watch JSONL 0/2 与失败，全部通过且不连真实库、不真实发信、不调模型；全量 `npm test` 结果与已知无关环境失败见本次交付报告。另在维护者 Windows 真实微信环境（用户授权，只读真实库、临时输出、未改配置，仅记录计数）实测：`check --deep` 覆盖 complete；`sessions` 154、`contacts --limit 10` 10、`messages -n 5` 5 条且 `coverage=complete`、`new-messages --since 24h` 50 条且 `limitReached`、`fav list` 5、`sns timeline` 2、`sns users` 77、`search-messages` 3 命中/零命中各一次、`export` 单条 3 条成功且本次 ZIP 存在、`export --media` 回执含媒体摘要、`export-batch` 2/2 成功且 `pendingCoverage=0`、真实 `--watch` 输出 2 行 JSONL 无文案帧、HTTP `/sessions`/`/messages`/空命中 `/search` 均 200、`promises`/`leads` 读取成功、`daily --no-ai --dry-run` 成功；真实名称/wxid/正文/路径不写入仓库。后续经用户明确授权补充实测：真实 PTY（node-pty）下 `messages -n 20 -o 40` 出现 `--offset 设为 60` 提示、`search-messages` 零命中出现 TTY 提示，两者管道输出均无 `下一步`；真实 SMTP 用临时 HOME + 合成文章向本人发送日报邮件成功（脚本报告已发送；同日去重跳过生效；未登录邮箱确认到达）；真实模型调用（`agent` 合成提示“OK”，隔离记忆桶）成功回复；真实微信读书 `shelf`/`search`/`stats` 成功；真实 SNS 失败用隔离配置错误密钥触发（真实 SNS 库/配置未改），退出 1 且不写成“未找到”；真实微信消息发送尝试因通道 token 过期返回 `SEND_FAILED`（未送达，需 `login-wechat` 重新扫码）。未推送/发布。
## D-274 本地 HTTP 服务治理与助手编排层统一（WP6，2026-12-30）

**背景**：issue #35 指出 `daily-server`（`scripts/fav_server.py`）只绑回环却无 Host 校验、`_is_local_origin()` 缺 Origin 直接放行、`/proxy` 与 `is_safe_remote_url()` 之间存在 DNS rebinding TOCTOU 且响应 `Content-Type` 原样透传；工程完善指南 WP6 还要求三套 Node 本地 HTTP 服务（面板 `src/panel/server.ts`、只读 API `src/services/httpApi.ts`、MCP HTTP `mcp-server/http.ts`）共用安全基线，并把多入口助手编排收拢。审计确认：面板没有 Host 校验；三服务各自实现监听/关闭/JSON 头；`AssistantService.start()` 与 `prepareCliEntry()` 重复记忆/场景问题报告与桶解析；`agent` 与面板取本轮轨迹方式不同；`ask.py` 与 `agent`/`assistant` 的边界只在零散文档里。

**Decision.**
- **Node 共享治理基线**：新增 `src/core/localHttp.ts`，提供 `checkLocalRequest`（Host 必须命中白名单，带 Origin 必须命中白名单，缺 Origin 放行非浏览器客户端）、`allowedLoopbackHostsFor/OriginsFor`、`timingSafeTokenMatches`、`bearerToken`、`writeJson`（no-store + nosniff）、`healthPayload`、`listenOnLoopback`（回环强校验；`EADDRINUSE`/`EACCES` 给出可操作文案）、`installGracefulShutdown`（只处理第一次信号、完成后摘监听器，可选 `onRepeat` 供重复信号强制退出）、`closeHttpServer`（主动关闭空闲/活动连接 + 超时兜底，SSE/keep-alive/半开请求不挂死关闭）。`checkLocalRequest` 的 Host 比较大小写不敏感（RFC 7230）。`mcp-server/http.ts`、`src/services/httpApi.ts`、`src/panel/server.ts` 全部改用这套基础件；`mcp-server/httpConfig.ts` 的纯判定仍是单一来源并由 `localHttp` 转出。面板新增 Host 校验（失败 `HOST_DENIED`），保留既有 Origin 失败 `ORIGIN_DENIED`、token、HttpOnly Cookie、一次性口令、POST JSON 门；只读 API 保留 Bearer/SSE `?token=`/只读限制，`/api/v1/health` 仅增补 `ok:true`；MCP 保留 Bearer 与 SDK 自带重绑定防护，共享边界先行返回 `403 {error, code:"BAD_HOST"|"BAD_ORIGIN"}`。端口 8766/8791/8790 与路由不变。`serve`、MCP HTTP、`assistant run` 的信号处理改走同一 `installGracefulShutdown`，三服务关闭统一走 `closeHttpServer`（MCP 关闭时一并关闭 HTTP 传输）；收尾期间重复信号由调用方 `onRepeat` 直接 `exit(130)`，不再只能强杀。
- **`fav_server.py` 加固（issue #35）**：新增 `parse_request` 统一守卫，覆盖 GET/POST/OPTIONS/HEAD/静态文件：`Host` 只接受 `localhost:<port>` / `127.0.0.1:<port>` / `[::1]:<port>`（缺 Host、错端口、伪造 Host 均 403）；`Origin` 缺失不再无条件放行——有 Origin 必须命中本机，浏览器跨站信号（`Sec-Fetch-Site` 非 `same-origin`/`none`、外部 `Referer`）一并 403，同源 GET 与 curl/脚本照常。`/proxy` 仅允许 `*.qpic.cn` / `*.qlogo.cn`；`validate_proxy_url` 解析一次得到全部 IP，任一非公网即拒；`build_pinned_opener` 用 `http.client` 子类把连接固定到已校验 IP（保留 Host 与 TLS SNI），`NoRedirectHandler` 继续拒绝重定向；`fetch_remote_image` 要求上游 `Content-Type` 为 `image/*`（非 SVG）且文件头嗅探为 JPEG/PNG/GIF/WebP，输出用嗅探结果，限制 10MB；只缓存通过校验的图片，命中缓存也重新嗅探、坏文件丢弃重取；响应统一 `no-store` + `nosniff`。可选本机令牌比较先编码 UTF-8（非 ASCII 输入不抛 `TypeError`）：`--token[=<值>]`（未给值则随机生成）默认关闭，开启后接受 `X-WeFlow-Token` / `?token=` / HttpOnly Cookie（页面用 `?token=` 打开时种 `SameSite=Strict` Cookie），不改变 `daily-server` 默认启动、端口 8765 与旧书签/旧 HTML 的直接打开；不跟随 `/proxy` 重定向、不把任意 HTML 同源返回。
- **助手编排收拢**：`AssistantService` 抽出 `prepareRuntime()`，`start()` 与 `prepareCliEntry()` 共用（记忆/场景加载问题报告 + 记忆桶解析，行为不变）。新增 `src/services/assistantOrchestration.ts` 策略表（`cli`/`panel`/`wechat`/`mcp`）：是否过白名单、配额口径（进程内）、记忆/场景共享、MCP `requiresConfirm`、工具面（助手 `availableToolDefs` vs MCP `MCP_TOOL_DEFS`），MCP 的 `sharesMemory/sharesScenes` 标 `false`（不经过助手运行态、不写助手记忆）；`runTurn` 的白名单分支、模型循环的工具面、MCP 的 `MCP_TOOL_CTX.requiresConfirm` 与 `ASSISTANT_TOOLS` 都从策略表取。`agent` 与面板统一用 `lastTurnTraceFor()` 取本轮轨迹（优先 `lastTurnTrace()`，桩服务退回 `recentTrace`），不再由 CLI 自己比较前后 trace；`runTurn` 入口即清空 `lastTurnEnd`/`turnTraceForPanel`，额度耗尽/拒绝/忽略/未运行轮不再复用上一轮轨迹（审核复现并修复）；`agent` 信封的 `quota.scope` 与 `shared` 也取自策略表。`ask.py` 保持离线取证轻路径（不共享助手记忆/配额、不走助手循环），在 `ask`/`agent` 的 `--help` 与 `docs/AGENT.md` 写明与 `agent`/`assistant`/`panel`/MCP 的边界；**MCP 没有“问助手”入口**，不消耗助手配额/不写助手记忆，只复用同一批工具、`executeTool` 与 `unavailableToolReason` 判据（助手隐藏本机跑不了的工具，MCP 按协议固定列出工具面，调用失败原因同源）。
- **版本/范围**：无 Agent 行为变化（不 bump agent 版本；未改提示词/工具/记忆/守卫语义），未新增用户功能/CLI 选项；面板与只读 API 的健康/错误只做增量字段。未真实读取微信数据、未调用付费模型、未真实发信。

**Reason.** 本地回环端口不等于安全边界：DNS rebinding 用 Host 头绕过同源，SSRF 的校验与连接两次解析之间可被换 IP，任意 HTML 经同源 `/proxy` 返回即可在阅读器源内执行脚本读本地 API。共用基础件把“容易各写各的、写漏一处就静默削弱”的 Host/Origin、监听报错、关闭与 JSON 头收成一份；保留各服务既有信任模型而不是“拉齐成更弱”或“一律加严破兼容”。助手编排的循环本已在 `AssistantService` 单点，缺的是入口差异与取轨迹策略的显式化：策略表 + 共享 `lastTurnTraceFor` 让 agent/面板/微信同一问句的配额、工具可用性、错误语义与 trace 可被测试直接对照；`ask` 的离线轻路径与 MCP 的非问答边界写清楚，避免把“共用工具层”误读成“共用配额/记忆”。

**验证**：新增 `test/local-http.test.ts`（纯判断、端口占用报错、关闭钩子、`closeHttpServer` 有界关闭、三服务源码复用守卫、面板与只读 API 的 Host/Origin/缺 token 真请求）、`test/assistant-orchestration-parity.test.ts`（策略表、工具面与可用性同源、CLI/面板/微信同问句的答复/配额/错误/trace、额度/未运行轮不复用旧轨迹）、`test/daily_reader_security_test.py`（Host/Origin/Sec-Fetch-Site/Referer、token、`/proxy` 白名单/钉 IP/类型嗅探/重定向/缓存）；`test/mcp-http.test.ts` 增补 Origin 伪造 403 与打开 SSE 连接时 `close()` 有界返回。修复前一轮全量 `npm test` 1845 tests / 1833 pass / 1 fail（仅既有 `test/daemon-ipc.test.ts:316` 临时目录 EPERM，未改用户 WIP）/ 11 skipped；审核“需修”两项（MCP 关闭挂死、额度耗尽复用旧轨迹）与非阻塞建议修复后，由独立审核用隔离 HOME 重跑：`npm run build` 通过、指定 TS 112 项 + `tool-registry` 7 项全过、Python 48 项通过、MCP 关闭/SIGINT 与额度轨迹探针全过、`check_readme_commands.py` 与 `git diff --check` 通过；未使用真实微信数据、未调用付费模型、未推送/发布。
## D-275: 本地按改动选测，合并前保留完整回归

**Decision.** 【实测】本地新增 `test:plan`、`test:changed`、`test:focus` 与 `test:full`。仅对已知路径选取相关组，跨组取并集。共享入口、未识别路径、删除与移动走完整回归。原 `npm test`、CI、发布入口保持全量。测试命名守卫防止 `*_test.ts` 漏掉 Node 的发现规则。决策编号检查识别中英文冒号和空格，D-215 的复盘归入其原条目。

**Reason.** 【实测】Node 与 Python 分开收集，面板样式用不到许多跨进程回归，邮件和阅读器却共用 Python 测试。只按 import 推断会漏掉模板、CLI 子进程和跨语言调用。【未知】局部规则无法证明所有依赖都被覆盖，尤其是未来的新调用路径，最终版本仍需完整验证。
## D-276: 按需加载 Node 内置 SQLite 模块

**Decision.** 【实测】只在调用数据库构造函数前通过已有的 `createRequire` 加载 `node:sqlite`，启动路径使用类型导入。保留原有 SQLite 打开方式、错误处理和测试断言。

**Reason.** 【实测】Node 22.13.1 在模块第一次加载时产生实验性警告，令不使用该模块的空收藏列表命令也向 stderr 写入内容。按需加载能保持这些命令的输出干净，并保留实际调用 SQLite 时的运行时提示。
## D-277: Node 26 开发加载器升级与 MCP 能力说明校正

**Decision.** 【实测】将开发依赖 `tsx` 由 `^4.19.0`（锁文件解析 4.21.0）升级到 `^4.23.18` 并更新 `package-lock.json`；不修改测试断言、不屏蔽 stderr，也不改运行时代码。将 `docs/AI_INTERFACE.md` 的 MCP 概述改为引用 `capabilities.safety.mcpSurface`（`writesFiles` / `callsCloudModels` / `requiresConfirm`）与 `tools/list` 注解：两个本地写文件工具（`export_chat` / `topic_scan`）、四个需 `confirm:true` 的云端工具、九个 `openWorldHint=true` 工具，并单独写明 `search_knowledge` 在本地无命中且配置 `dashscopeApiKey` 时会发出查询词；注解只作提示，不替代权限检查。

**Reason.** 【实测】Node 26.15.1 下 `tsx` 4.21.0 的 `module.register()` 触发 DEP0205 警告，令 `output-fav-failure.test.ts` 的空 stderr 断言失败；升级到 4.23.18 后同一组 8 个文件 75/75 通过（Node 24.24.0 同样 75/75，Node 22.13.1 的 `help-startup` 5/5 通过），无需把源码入口测试换成编译入口或放宽断言。MCP 当前有写文件与联网/云端工具，原概述"仅提供有界读取"会误导宿主与用户；把清单写成从 capabilities/注解可核对的对应关系，避免文档与 `mcp-server/toolAnnotations.ts` 漂移。

## D-278: 超长文档分层归档与防反弹守卫（WP1）

**Decision.** 【实测】`docs/DECISIONS.md` 按百位分卷：D-001–D-100 / D-101–D-200 移入 `docs/decisions/`，主文件保留已备案空号说明、核心原则索引与 D-201 起活跃卷；`decision-refs` / `decisions-consistency` 聚合主文件与分卷校验。`CHANGELOG.md` 根目录只留 1.30.0 及以后（更早归档到 `docs/archive/CHANGELOG-1.0-1.29.md`）；`docs/AGENT_EXPERIMENTS.md` 只留模板、结论表与进行中实验，历史过程归档；`OPERATIONS.md` 根页缩为导航与速查（≤400 行），正文按场景分卷到 `docs/ops/*.md`；`docs/PROJECT_STATE.md` 重写为 5 节当前态快照（≤350 行）；`NEXT_ACTIONS` 与两份历史施工稿移入 `docs/archive/`；`docs/CONTACT_DB_SCHEMA.md` 顶部加速查目录并标注非默认必读。`docs-guards` 增加 README/README.en/PROJECT_STATE ≤350 行、OPERATIONS ≤400 行的硬上限；`check_readme_commands.py` 递归扫描 `docs/ops/*.md` 并排除 `docs/archive`、`docs/decisions`；`operations-macos-guard` 聚合根页与分卷。运行时代码零改动。

**Reason.** 【实测】6 份必读文档合计约 2.1 万行，按 AGENTS 必读的 AI 协作者会吞下大量历史过程与过期细节，真正的当前态被淹没；纯追加没有反弹机制，拆完仍会重新长回去。按“历史进归档、当前态进快照、操作按场景分卷”分层，并让守卫聚合读取/扫描新目录，既降低上下文负担，又保证 `D-nnn` 交叉引用、macOS 排障覆盖与命令面校验不因拆分失效（`check_readme_commands` 0 处对不上；决策/文档守卫 36 项通过）。

## D-279: Windows CI 核心子集与三平台依赖锁文件（WP2）

**Decision.** 【实测】CI 新增 `windows-latest` job（Node 22.13 + Python 3.11）：`npm ci && npm run build` 后跑 17 个核心 Node 测试文件（路径/进程、CLI `--json` 与错误面、本地 HTTP/MCP/面板、原子替换、打包内容、setup 计划）与 12 个不依赖真实微信进程的 Python 测试文件；全量仍在 ubuntu 的 `node`/`python` job。依赖安装统一改用三份平台锁文件：`requirements-lock-win.txt`（`sqlcipher3-wheels==0.5.7`、`pymem==1.14.0`）、`requirements-lock-linux.txt`（`sqlcipher3-binary==0.6.0`）、`requirements-lock-macos.txt`（`sqlcipher3==0.6.5`、`cryptography==41.0.7`），其余共用包钉同一版本；`requirements.txt` 保留为依赖总表。`setupVenv.ts` 的 `planSetup()` 直接读平台锁文件（`lockFileForPlatform`），不再从 `requirements.txt` 现推包名并在代码里做平台替换；`resolvePackages()` 兼容旧调用保留。CI 的 `node`/`python`/`linux-write-path` 与 Release 装 Linux 锁文件，`macos` 装 macOS 锁文件（保留 `continue-on-error`，该 job 不依赖数据库），`windows` 装 Windows 锁文件 + `pytest`；`ubuntu` 的依赖安装不再 `continue-on-error`（版本已钉死，失败即暴露）。`dependency_declared_test.py` 新增三份锁与总表的覆盖/版本一致性校验；`release-workflow.test.ts` 新增 workflow 走锁文件与 windows job 存在性断言；`diagnosticReport.ts` / `_utils.py` / `check` 的缺依赖提示优先指向 `setup` 或平台锁文件，同时保留旧的手工路径说明。运行时行为与 CLI/JSON 契约零改动。

**Reason.** 【实测】Windows 是主战场，但 CI 此前只有 ubuntu + macos，盘符/反斜杠、`npm.cmd` 子进程、`py.exe` 启动器、原子替换、CLI `--json` 退出码这些 Windows 路径没有自动拦截；同时 `setup`、CI、Release 各自手写依赖清单，平台特判（Windows `sqlcipher3-wheels`、Linux `libsqlcipher-dev`、macOS `cryptography<42`）散落多处且会随上游版本漂移。三份锁文件让“用户装什么”和“CI 装什么”成为同一事实源；本地 Windows 11 + Python 3.11 上 `pip install --dry-run` 全预编译轮可解析，17 个 Node 文件 + 12 个 Python 文件同命令实测通过（ubuntu/macos 的真绿需 push 后看 CI）。锁文件中的 `scrapling` 为纯 Python 包并带入未钉版本的传递依赖，这是当前已知缺口，后续可补 `pip freeze` 全量锁定；`requirements.txt` 的直接依赖与三份锁的一致性已由测试守住。

## D-280: npm 发布包瘦身、WCDB 拆可选平台包与源码映射出包（WP3）

**Decision.** 【实测】主包 `package.json files` 收紧：移除 `src/`、`bin/`、`mcp-server/` 源码（入口 `cli.cjs`/`mcp-entry.mjs` 只加载 `dist/`；`dist/` 去掉 `.d.ts`/`.map` 仅留 `.js`）；移除宽泛 `resources/`，只保留 `resources/{js,key,panel,wechat-emoji}`；README 图片只保留实际引用的 `hero-light/dark.png`、`daily-reader.png`、`daily-article.png`、`annual-letter.png`（`docs/AGENT.md` 的架构图改 GitHub raw 绝对链接）；docs 只保留用户文档与 `docs/ops/*.md`，维护者长文/`docs/decisions`/`docs/archive`/`logo.png` 不进包（`logo.png` 已不被 README 引用，仅仓库品牌资产）。WCDB 原生库（7 个 DLL，14 MB）移到 `packages/wcdb-win32-x64/resources/wcdb/win32/x64/`，作为独立可选平台包 `weflow-cli-wcdb-win32-x64`（`os: ["win32"]`、`cpu: ["x64"]`、版本与主包同步），主包 `optionalDependencies` 以 registry 版本引用（**不用** npm workspaces：workspace 链接会在非 Windows 的 `npm ci` 上报 EBADPLATFORM，而可选依赖本该平台不符就跳过）；`release.yml` 先发平台包再发主包（同 token 门/404 门/已发布跳过），版本核对纳入平台包。`getDllPath()` 在 `WCDB_DLL_PATH`、`WCDB_RESOURCES_PATH`、主包 `resources` 之后从已安装可选包根解析，保留旧布局与 cwd 回退；`test/wcdb-package.test.ts` 验证可解析到真实存在的 DLL，`pack-contents.test.ts` 正向断言运行期资产并反向断言源码/WCDB/映射未进主包。文档同步 `PROJECT_LAYOUT` layout-v3、`NPM-PUBLISH`/`RELEASING`/`SETUP` 等。**证据**：`npm pack` 实测 6,369,243 字节 / 571 文件（当前基线 16,305,825 字节 / 1246 文件，减少 60.9%；指南基线 16.99 MB，减少 62.5%）；平台包 4,485,246 字节 / 10 文件。在空 prefix `npm install -g <tarball>` 后：`--version`=1.40.0、`--help` 含 `Commands:`、`check --json` 与 `capabilities --json` 均为可解析 JSON、`mcp-entry.mjs` 经 MCP SDK 握手列出 47 个工具；再安装平台包后安装目录 `getDllPath()` 指向 `weflow-cli-wcdb-win32-x64/resources/wcdb/win32/x64/wcdb_api.dll`，`WcdbCore.initialize()` 走到 `koffi.load ok` 并在 `InitProtection` 返回 -101（与移动前同一仓库路径下的 -101 一致，无真实微信资源环境；未在真实 3.x 微信库上重验）。

**发布面修正（2026-12-31，首次发布前）**：平台包名从 `@weflow-cli/wcdb-win32-x64` 改为无 scope 的 `weflow-cli-wcdb-win32-x64`。原因：`weflow-cli` 的 npm owner 是账号 `ribiaosu`，而 `npm org ls weflow-cli` 用当前凭据返回 403（不是该 org 成员），scoped 包会发布失败；无 scope 命名与 esbuild 的 `esbuild-windows-64` 同类，账号可直接发布。功能、`os`/`cpu` 字段、`optionalDependencies` 机制与 `getDllPath()` 回退逻辑均不变。

**workspaces 撤回（2026-12-31）**：平台包最初用 `workspaces: ["packages/*"]` + `optionalDependencies` 做本地链接，实测在 Linux/macOS 的 `npm ci` 上直接 `EBADPLATFORM` 失败（wanted os=win32，current linux）——**workspace 链接不参与"可选依赖平台不符就跳过"的语义**，CI 的 node/python/macos/linux-write-path/release-consistency 五个 job 同时红。改为：平台包独立发布（`npm publish ./packages/wcdb-win32-x64`），主包 `optionalDependencies` 只写 registry 版本并**不声明 workspaces**；此后非 Windows 的 `npm ci` 会把该可选依赖当作"平台不符"跳过（本地 `--os=linux/--os=darwin` 干跑验证），Windows 上则从 registry 正常安装并让 `getDllPath()` 解析到它（本地 `npm ci` 后 `node_modules/weflow-cli-wcdb-win32-x64` 为真实目录、非 symlink）。

**Reason.** 【实测】发布包里 14 MB 原生库只有 Windows x64 使用，原包 1246 文件 / 35.6 MB 解包，用户下载承担了大量非运行期源码、源码映射、维护者长文与品牌源图；把平台原生库拆成可选包让非 Windows 用户零下载，同时通过 `getDllPath()` 回退与安装后 CLI/MCP 实物验证确保 Windows 路径不被破坏。取舍：保留 README 引用的图片与用户文档；`logo.png` 与维护者长文不再进包；平台包发布仍需 NPM_TOKEN 与发布授权，本轮只打包/本地安装验证、未发布。

## D-281: CLI 命令域彻底拆出、WCDB/助手服务分层与 _utils 公共件拆出（WP4）

**Decision.** 【实测】`bin/weflow-cli.ts` 从 7,851 行压到 218 行：83 处内联 `.command(` 按原顺序迁入 24 个新域文件（`bin/commands/` 现 57 个域文件），入口只保留 Commander 初始化、按原顺序注册、全局 `--format`/`--json` 归一化与解析/菜单兜底；跨域 helper 迁到 `bin/cliRuntime.ts`，交互菜单迁到 `bin/cliMenu.ts`（`showInteractiveMenu(program)`）。`src/core/wcdbCore.ts`（4,588 行）按层拆为 `wcdbBinding.ts`（1,481）/`wcdbQuery.ts`（1,254）/`wcdbMedia.ts`（1,417）/`wcdbCompat.ts`（500），以 `WcdbCore extends WcdbCompat extends WcdbMedia extends WcdbQuery extends WcdbBinding` 的类-接口合并保留同一实例状态与全部公开方法；`getLastDllInitError` 继续从 `wcdbCore.ts` re-export。`src/services/assistantService.ts`（2,161 行）拆为 `assistantContext.ts`（772）/`assistantLoop.ts`（545）/`assistantService.ts`（979，保留通道生命周期与 `handleMessage*`/`runTurn`），`export *` 保留公开类型/函数导入路径。`scripts/_utils.py`（1,570 行）拆出 `scripts/common/{formatting,paths,io_atomic}.py`（共 537 行），`_utils.py` 显式 re-export 全部名字（含 `_AD_PHRASES` 等私有名）并兜底把 `scripts/` 放进 `sys.path`；测试读源码处改为聚合 `binSource()`/分层文件。**验证**：`npm run build` 通过；顶层 `--help` 与拆分前逐字节一致（152 行）；命令树 BFS 覆盖 204 个命令节点、逐节点 `--help` 对比原入口 `diffs:0`；最终全量 Node 1877 项（1865 pass / 1 fail daemon-ipc 既有 Windows 临时目录清理 EPERM / 11 skipped）、Python 2165 pass / 4 skipped；`project-graph` 顶级行数榜移除 7,851 行入口，wcdbCore 4,588→1,481/1,417/1,254/500、assistantService 2,161→979/772/545。

**Reason.** 【实测】入口与两个单类文件是仓内最大的维护瓶颈：83 个命令与 helper 混在 7,851 行里，新命令只能继续往入口堆；WCDB 与助手服务各自 2,000–4,600 行，任何改动都要在整文件里定位。按原顺序机械迁移并保持命令树/`--help` 零差异，可把改动风险限制在结构层；分层用继承链保留 `new WcdbCore()`/`new AssistantService()` 调用方零改动，`scripts/_utils.py` 以 re-export 兼容全部 `from _utils import ...` 与测试 monkeypatch（`CONFIG_PATH`/`load_config` 仍在 `_utils.py`，未破坏既有测试语义）。**未做/边界**：重型 Python 脚本（`export_chat_html.py`/`nt_decrypt.py`/`biz_daily.py`/`semantic_search.py`/`generate_html.py`）仍留原路径——大量测试按 `scripts/<name>.py` 直接 `import`/`spec_from_file_location` 并读源码；本轮先把 `_utils` 公共件拆出并保住全量测试，重型脚本迁移留待单独 PR。WCDB/助手层的 `private` 成员改为跨层可访问（TS 类型层公开），属内部可见性放宽，运行时与外部契约不变。

## D-282: Python 桥接加固、语义检索降级元信息/只读 mmap 与机器模式 JSON 兜底（WP5）

**Decision.** 【实测】(1) `src/services/pythonBridge.ts` 保持单一 JSON 桥接入口（`runPythonJson` 给工具层、`runPythonScript/At` 给 CLI 的 `runPythonCli`/`runPythonCliJson`）：无 stdin 时子进程 `stdin` 直接 `ignore`（不再开管道后 EOF），超时时**同步**执行 Windows `taskkill /pid <pid> /T /F` 杀整棵进程树后再兜底 `child.kill`；POSIX 以 `detached` 启动进程组并按 `-pid` 收掉整组。新增真实 runner 测试：临时 Python 脚本再起一个 sleep 孙进程，1200ms 超时后返回「脚本超时」且孙进程在数秒内消失；`runPythonJson` 原有成功/退出码/结构化错误/无 JSON/`success:false`/stdin 测试保持通过。(2) `scripts/semantic_search.py`：`search()` 用 `np.load(VECTORS_FILE, mmap_mode='r')` 只读共享，返回纯 dict 结果并显式关闭 memmap（含 in_scope 空提前返回/向量成功/回退路径）；增量更新的旧向量读取抽成 `load_vectors_for_update()`（mmap 打开后立即拷贝并关句柄，避免 Windows 上 `os.replace` 覆盖 `vectors.npy` 时被旧映射句柄占用）；新增可选顶层 `meta: {vectorUsed, reranked, degraded, degradeReason}`，既有 `vector`/`rerank`/`results` 字段与排序不变。(3) 新增 `bin/cliErrorSurface.ts` 并作为入口**第一个 import**：机器模式（`--json`/`--json-result`/`--format json`/`WEFLOW_OUTPUT_FORMAT=json`）下，命令模块求值/action 抛出的异常（典型：`WEFLOW_OUTPUT_DIR` 指向文件导致启动期 `resolveOutputRoot()` EEXIST）统一输出 `{success:false, code:'OUTPUT_UNWRITABLE'|'INTERNAL_ERROR', error}` 到 stdout，堆栈只写 stderr，信封不回显绝对路径；人类模式不变。(4) 新增 `test/json-failure-scenarios.test.ts` 覆盖五类 `--json` 失败（未初始化 NOT_INITIALIZED、库不可读 READ_FAILED、外部服务不可用 WEREAD_FAILED、输出不可写 OUTPUT_UNWRITABLE、交互不可用 INTERACTIVE_REQUIRED）并断言 stdout 整份可 `JSON.parse`；`test/semantic_meta_test.py` 覆盖 meta 四态、mmap 句柄释放与主 envelope 保留字段。**实测数据**：10,000×1024（41.0 MB 合成向量）冷查询中位耗时：整份 `np.load` 17.3 ms → 只读 mmap 6.5 ms（约 2.7×），Top-10 排序完全一致；Python 冷启动：bare 37.5 ms、numpy 117.1 ms、`semantic_search.py --help` 88.5 ms——本轮**不启用**长驻 JSON-RPC worker（收益约百毫秒级/次，需处理进程生命周期/配置与索引热更新/Windows 管道编码），保留现有 `localDaemon` 的 `read_image` 白名单按需回退，待多轮真实延迟数据再议。

**最终验证（2026-12-31）**：`npm run build` 通过；全量 Node 1877 项 1865 pass / 1 fail（daemon-ipc 既有 Windows 清理 EPERM）/ 11 skipped，Python 2165 pass / 4 skipped；`npm pack` 6.39 MB / 608 文件（较 WP3 前 16.31 MB 降 60.8%），空 prefix 全局安装后 `--version`=1.40.0、`--help` 含 `Commands:`、`check --json`/`capabilities --json` 可解析、MCP 握手 47 工具、安装目录 `WcdbCore.getDllPath()` 指向 `weflow-cli-wcdb-win32-x64` 的 DLL、`scripts` 下 `import _utils` 正常。

**Reason.** 【实测】桥接层孤立的 `child.kill()` 在 Windows 上留下孙进程与管道句柄（实测修复前超时后孙进程存活且 Node 测试进程被拖到 60 秒），同步 `taskkill /T` 后 1.4 秒内返回且孙进程消失；语义检索每次查询都把 41 MB 向量整份读入，万级索引冷查询改 mmap 后约降到 1/2.7 且结果顺序一致，同时显式关闭句柄避免 Windows 上重建索引 `os.replace` 失败；机器模式下 `--json` 调用方在输出目录异常时拿到空 stdout 与一屏堆栈，不符合「整份可 JSON.parse」的契约，进程级兜底在不改人类模式与既有错误信封的前提下补齐。边界：CLI 的交互/流式命令（`init`/`daily`、`search` 交互、`export` 进度）与 git/electron 子进程仍走各自的 `spawn`（需继承 stdio 或非 Python），不在本轮强行收进 JSON 桥接；全量 `--json` 失败路径未逐条实跑，新增五类为回归样例，其余由 `json-error-surface` 的静态守卫与既有失败测试覆盖。

## D-283: 命令面可见性分层——低频维护/探针/评测入口归入「维护与进阶」（WP4 收尾）

**Decision.** 【实测】`weflow-cli --help` 首屏在「首次连接 → 查询与导出 → 知识与问答」三组之后、`Usage:` 之前新增「维护与进阶（低频 / 内部评测 / 探针 / 迁移）」分组，列出 `project-graph`、`contact-schema`、`media`、`storage`、`cache`、`index`、`search-index`、`import`、`replay`、`serve`、`daemon`、`key-provider` 与 `assistant eval`/`assistant rsi`；`docs/COMMANDS.md` 把原「### 导入与维护」小节改名为「### 维护与进阶（低频 / 内部评测 / 探针 / 迁移）」并移到「安全、通道与受限入口」之后，把 `storage`/`index`/`media`/`contact-schema`（原「一次查清」）、`search-index`（原「知识库、插件与 AI 助手」）、`replay`（原「阅读、回顾与年报」）、`key-provider`（原「安全、通道与受限入口」）并入，并新增 `weflow-cli assistant eval · weflow-cli assistant rsi` 一行。**命令零增删、路径与参数零变化**：83 个顶层命令仍全部注册，完整 `Commands:` 表原样保留，`check_command_index` 83/83（missing 0）、`check_readme_commands` 434 条文档命令 + 15 条 `py scripts/…` + 48 种 capabilities 写法 0 处对不上（self-test 15/15）。`test/help-startup.test.ts` 增加断言：三组 → 维护与进阶 → `Usage:` → `Commands:` 的顺序、该分组含 14 个入口名、完整命令表仍含这些命令。验证：`npm run build` 通过，`help-startup` + `docs-guards` + `cli-menu` 21/21 通过。

**Reason.** 【实测】83 个顶层命令平铺在 `--help` 的 `Commands:` 段里，新手三组之后仍是一张很长的表；内部评测（`assistant eval|rsi`）、源码/字段/媒体探针、索引/缓存/存储维护、qchat 迁移与常驻服务跟日常路径混在同一层级。只做分组标注、不用 Commander `hidden: true`，是因为隐藏会切断 `--help` 与 `check_command_index`/`check_readme_commands` 的发现性（`docs-guards` 要求 `COMMANDS.md` 覆盖每个运行时顶层命令）；把分组同时写进首屏与 COMMANDS.md，让"日常三组"和"维护与进阶"在帮助和文档两处一致，同时 `查询与导出` 不再把 `index` 当新手入口。边界：`dbkey`/`scan`/`audit`/`whitelist`/`blacklist`/`send` 等受限入口仍只在「安全、通道与受限入口」索引，不重复列入「维护与进阶」。

## D-284: 启动耗时基准 `bench-startup.py` 与 CLI 编译缓存（WP4 收尾）

**Decision.** 【实测】新增 `scripts/bench-startup.py`（仅标准库、开发者工具，不读写微信数据）：同机测量 `node -e 0`（对照）、`cli --version`（快路径）、`cli --help`（完整命令注册表）、空配置 `cli sessions --json`（应返回 `NOT_INITIALIZED`）、`python import _utils`、`python promises.py --help`；`--baseline <checkout>` 与基线交替配对测量（偶数轮先当前、奇数轮先基线），`--runs`（默认 15）/`--warmup`（默认 2，第 1 次计入「首跑(冷)」）/`--json`；每个用例先校验退出码与关键输出（`--help` 必须含 `Commands:`、`sessions --json` 必须是整份 `NOT_INITIALIZED` JSON），跑不通直接报错退出，避免在坏命令上测出「很快」。为把 WP4 拆分的启动代价找回来，`cli.cjs` 在 `--version` 快路径之后、加载完整入口之前调用 `module.enableCompileCache()`（Node ≥ 22.8；只读/受限临时目录或旧版 Node 静默忽略、不写 stderr、不改输出；`NODE_DISABLE_COMPILE_CACHE=1` 可关；`--version` 快路径不碰磁盘）。`test/help-startup.test.ts` 新增守卫：坏缓存路径（指向普通文件）下 `--help` 仍退出 0、含 `Commands:`、stderr 为空；隔离 `TEMP` 下 `--version` 不创建 `node-compile-cache`，而 `--help` 会创建（正对照）。

**实测（2026-12-31，Windows 11 x64，Node v24.24.0，Python 3.11.9，n=25，warmup=2，无并行测试；基线 = `git worktree` 检出的 WP4 前提交 `dee01be` 并 `tsc` 构建，`node_modules` 为同一目录 junction）**：

| 用例 | 当前 p50 / p95 (ms) | 基线 p50 / p95 (ms) | p50 变化 | 首跑(冷) 当前 / 基线 |
|---|---|---|---|---|
| `node -e 0`（对照） | 29.8 / 39.8 | 29.6 / 43.0 | +0.7% | 33.0 / 33.4 |
| `cli --version` | 32.1 / 34.2 | 32.2 / 34.5 | -0.3% | 38.0 / 33.9 |
| `cli --help` | 126.5 / 133.8 | 124.7 / 130.7 | +1.4% | 249.7 / 125.9 |
| `cli sessions --json`（空配置） | 124.0 / 129.6 | 124.6 / 131.5 | -0.5% | 124.9 / 126.1 |
| `python import _utils` | 66.0 / 78.9 | 65.3 / 70.7 | +1.1% | 86.8 / 62.9 |
| `python promises.py --help` | 82.7 / 96.9 | 85.1 / 95.8 | -2.8% | 84.2 / 86.8 |

**未启用编译缓存时**（同一基线、三次配对测量）：`--help` 当前 134.7–136.9ms vs 基线 124.7–125.5ms（**+7.5%～+9.1%**）；`sessions --json` 135.0–135.7ms vs 123.5–124.9ms（+8.1%～+9.9%）；`--version` 31.8–32.2ms vs 32.1–32.5ms（持平）；Python 两项 ±2% 内。模块计数（ESM loader hook）解释了这 ~10ms：`--help` 加载的本地 ESM 模块从 119 个增到 150 个（+31：24 个命令域拆分文件 + `cliRuntime`/`cliMenu`/`cliErrorSurface` + `wcdbCore` 拆成 4 层），每模块约 0.3ms（Windows 文件解析/读取）。启用编译缓存后稳态与基线持平（+1.4%/-0.5%，在噪声内）；**代价**是空缓存下首次完整入口一次性多 ~120ms（249.7 vs 125.9ms，写入约 0.5–0.8MB 字节码到 `<系统临时目录>/node-compile-cache`），之后所有命令每次约 −10ms（`--help` 136→126ms），约 10 次完整调用后回本。Python 侧 `_utils` 拆出 `scripts/common/*` 后导入耗时不变（65.3→66.0ms）。

**Reason.** 【实测】WP4 把入口拆成 57 个命令域文件后，`--help`/任意完整命令的模块解析多出 31 个文件、稳态慢 ~10ms（+8%±1%），这与 D-257「降启动开销」的方向相反；只靠结构调整无法消除 ESM 每模块的固定开销，而 Node 内置编译缓存用 ~0.8MB 临时字节码换回 ~10ms/次。基线对比必须同机配对，且要如实记录「首跑冷、稳态平」两套数：`bench-startup.py` 默认保留首跑列，不写死耗时门槛、不进 CI（机器/杀软差异大，同 D-257）。边界：编译缓存是 Node 22.8+ 的能力，旧版 Node 上不生效（回到 +8% 结构开销，无冷启动惩罚）；缓存目录不可写时静默降级；若未来进一步合并命令域或引入打包，应重跑 `bench-startup.py --baseline` 并把数更新到本条目。

## D-285: 重型 Python 脚本迁入领域子包 + 顶层薄转发壳（WP4 收尾，layout-v5）

**Decision.** 【实测】按领域建 `scripts/daily/`、`scripts/search/`、`scripts/export/`，把 4 个 >2,000 行的重型脚本迁入：`generate_html.py`、`biz_daily.py` → `scripts/daily/`；`semantic_search.py` → `scripts/search/`；`export_chat_html.py` → `scripts/export/`。原路径（`scripts/*.py`）保留**薄转发壳**（各 ≤25 行，带 `# weflow-shim: <rel>` 标记）：`python scripts/X.py …` 时 `runpy.run_path(<impl>, run_name='__main__')` 原样执行实现（`sys.argv`/`prog` 不变）；`import X` / `from X import …` 时按 `__name__` 加载实现并把 `sys.modules[__name__]` 别名成实现模块，因此 `import X` 拿到的就是实现模块本身（`mock.patch.object(X, …)`、`daemon_server` 的 `importlib.import_module`、`chat_notes`/`read_image`/`rag_chat`/`backfill_articles` 等内部 import 全部零改动继续生效）。实现里的 `__file__` 相对路径按新层级修正：`generate_html` 的 `SCRIPTS_DIR`=scripts/、`PROJECT_ROOT`=仓库根；`biz_daily` 的 `SCRIPT_DIR`（语义为仓库根）改为向上三级；`export_chat_html` 的 `BUILTIN_EMOJI_DIR` 改 `../..`、两处 `sys.path.insert` 指向 scripts/；`semantic_search` 两处 `sys.path.insert` 指向 scripts/。**`nt_decrypt.py` 留在顶层**：它是 `VENDORED_SCRIPTS` 钉住的下游拷贝入口，迁走会让 vendored 闭包从 10 个文件涨到 12 个（壳 + 实现 + 原 10 个），越过 `test/vendored_scripts_test.py` 的「拷贝集 >10 就该改推荐子进程」上限；且 `derive_database_key`/`discover_message_shards` 两个嵌入面符号就在该文件。`scripts/db/`、`scripts/wiki/`、`scripts/eval/` 本轮未建（等有重型脚本迁入再建）。

**守卫与测试跟上（这是本次迁移最容易被静默漏掉的部分）**：
- 所有「扫 `scripts/` 源码」的守卫改为递归 `scripts/**/*.py`（排除 `__pycache__`）：`dependency_declared`、`script_imports`、`py39_annotations_guard`、`script_stdout_encoding`、`silent_failure_guard`（基线 53 不变）、`config_keys_declared`、`encrypted_config`、`pbkdf2_single_source`、`cli_envelope`（adopters 44 / 手写信封 53 基线不变）、`biz_message_db`（bizKey）、`readonly_connect`（裸 sqlcipher connect）、`default_topic`（兜底字面量）、`topic_taxonomy`。
- `scripts/project_graph.py` 的 Python 扫描纳入领域子包：同名实现接管顶层模块名，薄转发壳不单独成节点（否则依赖边全指向壳、实现显示 0 入度）；新增 `test/project_graph_test.py` 用例。实测 `project-graph --json`：模块 289→323、边 799→1003；top-15 godFiles 中 `bin/weflow-cli.ts`(7,851)、`wcdbCore.ts`(4,588)、`assistantService.ts`(2,161)、`_utils.py`(1,570) 已退出，4 个重型脚本从顶层 `scripts/<name>.py` 变为 `scripts/{daily,search,export}/…`，**直接位于 `scripts/` 顶层的 god-file 从 5 个降到 1 个（仅剩 `nt_decrypt.py`）**。
- 测试加载路径改为实现文件：`spec_from_file_location` / `read_text` / `subject` 路径共 ~30 处（`test/semantic_*_test.py` 13 个、`test/export_*` 5 个、`test/phrase_search_test.py`、`test/quote_forward_render_test.py`、`test/biz_daily_*`、`test/chat_notes_voice_test.py`、`test/nt_decrypt_shards_test.py` 等）；3 个通用 `load(name)`（`knowledge_line_scope_test` / `pdf_index_test` / `qchat_import_test`）与 `topic_taxonomy_test.load` 改为先查 `scripts/<domain>/` 再回落顶层；`test/pipeline_wiring_guard_test.py` 的 `MUST_USE_OUTPUT_ROOT` 改为 `daily/biz_daily.py`；`scripts/recall_eval.py` 按路径加载 `semantic_search` 改指 `search/semantic_search.py`；`scripts/test-changed.mjs` 规则改成 `(daily\/)?generate_html.py` 与 `(daily\/)?(biz_daily|classify_daily|daily_sources).py`，`test-changed.test.ts` 增加新路径断言。`test/default_topic_test.py` 的 `COPIES` 改 `daily/generate_html.py`。
- 新增 `test/script_shims_test.py`（5 用例）：壳集合与预期一致（含 `nt_decrypt.py` 不在壳集合的正对照）、每个壳指向真实存在的同名实现且实现本身不是壳、壳 ≤60 行且模板齐全；行为上 `import generate_html` 的 `__file__` 指向 `scripts/daily/`、`sys.modules` 别名、`mock.patch.object` 生效；`python scripts/generate_html.py --help` 输出 usage、`--definitely-not-a-flag` 的退出码 2 由实现 argparse 产生。
- `scripts/bench-startup.py` 的 `--json` 改为 `sys.stdout.write(json.dumps(...))`（原来 `print(json.dumps(...))` 会把 `cli_envelope_test` 的「手写信封 ≤53」基线顶到 54；bench 是纯标准库开发者工具，不走 `_cli`）。

**验证**：`npm run build` 通过；**Python 全量 2171 passed / 4 skipped / 0 failed**（较迁移前 +6 = 新增 `script_shims_test.py` 5 项 + `project_graph_test.py` 1 项）；受影响的 Node 守卫 46 项通过（architecture-counts / docs-guards / decisions-consistency / help-startup / readme-counts / pack-contents / release-workflow / test-changed）；`project_graph_test.py` 12/12、`test-changed.test.ts` 4/4、`script_shims_test.py` 5/5、迁移相关的 `semantic_*` 199 项、`export_*`/`nt_decrypt_*`/`chat_notes_voice`/`read_image`/`visibility`/`wechat_kvcomm_paths`/`readonly_connect` 180 项、`biz_daily_*`/`daily_*`/`default_topic`/`pipeline_wiring_guard`/`fresh_install`/`topic_taxonomy`/`source_prior`/`ask_boundary_eval` 378 项（含修复后 topic_taxonomy 15 项）均通过。**未做/边界**：`nt_decrypt.py` 有意留顶层（vendored 契约，见上）；`scripts/common/` 仍不进 project-graph 节点（与迁移前一致）；测试只按新实现路径加载，不依赖壳的「spec 加载后拿函数」能力（壳只对 `import` 与直接执行负责）；若后续把 `semantic_search`/`export_chat_html` 再拆内部模块，需继续用 `# weflow-shim:` 标记并由 `script_shims_test.py` 钉住集合。

**Reason.** 【实测】`project-graph` 的 top-15 god-file 里，除入口与两个单类文件外，还有 5 个 >2,000 行的 Python 脚本平铺在 `scripts/` 顶层（`export_chat_html` 3,291 / `nt_decrypt` 2,911 / `biz_daily` 2,578 / `semantic_search` 2,253 / `generate_html` 2,163），任何改动都要在整文件里定位，也让「scripts/ 下都是小工作流」的结构假设失真。把 4 个迁入 `daily`/`search`/`export` 领域子包、原路径留薄壳，是能同时满足「目录按领域收拢」与「CLI/外部脚本/测试 import 不破」的做法：`runpy` 保证直接执行与 `--help`/退出码/`prog` 不变，`sys.modules` 别名保证 `import X` 拿到实现模块本身、monkeypatch 打在实现上；测试加载改指实现路径而不是依赖壳的 spec 加载能力，避免「测的是壳、实现没被测到」。`nt_decrypt.py` 不迁是 vendored 契约的硬约束（`VENDORED_SCRIPTS` 拷贝集 ≤10；加壳会变 12 并越过「>10 就该改推荐子进程」的上限），不是遗漏。代价：`scripts/` 顶层多出 4 个壳、`project-graph` 多 34 个节点 / 204 条边；所有扫源码的守卫必须递归，否则迁完就静默漏检（本轮已全部改并跑通）；后续新增迁移要同步 `script_shims_test.EXPECTED_SHIMS` 与 `layout-v6`。

## D-286: 2027 年度计划 1 月基线——Node 24/Python 3.12 基线、Node 26 前瞻、MCP 权限矩阵与 Skill 外部分发样本（WF27-01～03）

**Decision.** 【实测】按 2027 年度执行包（`weflow-cli-2027-plan`，基线 `76dffbf`）执行维护 Agent 的 1 月三项任务，证据归档在 `docs/ops/2027-01-baseline.md`：(1) **WF27-01**：核对 npm 主包/平台包、GitHub Release、Official MCP Registry 均为 `1.40.2`、npmmirror 200；近 20 次 `master` CI 为 11 绿 / 9 红，按根因归为 4×Node 22 `node:sqlite` 实验警告漏进 stderr（A7 fav-list 空 stderr 断言）、2×`npm ci` EBADPLATFORM / 只读夹具缺 `scripts/common`、1×Python 缺 Pillow、3 次运行受 GitHub 托管 runner 未分配影响；上轮三个候选补丁均已合入（D-276 懒加载 `node:sqlite`、D-277 tsx 4.23.18、Pillow 入三平台锁 + D-279）。(2) **WF27-02**：`.github/workflows/ci.yml` 新增 `node24`（阻塞，Node 24 + 全量 `npm test`）、`node26-preview`（非阻塞 `continue-on-error`，Node 26 + 执行包同一组 8 文件子集）、`python312`（阻塞，Python 3.12 + Linux 锁文件 + 全量 `unittest discover`）；`test/help-startup.test.ts` 新增编译入口（`cli.cjs`）与源码入口（`tsx bin/weflow-cli.ts`）对照——`--version`/`--help`/`capabilities --json`/空配置 `sessions --json` 的 stdout 逐字节一致、退出码一致、stderr 不含 `ExperimentalWarning: SQLite` / `DEP0205`（保留空 stderr 断言，不做全局屏蔽）；`test/release-workflow.test.ts` 钉住新 job；README/README.en/llms.txt/SETUP/KEY_AND_INIT/DOWNSTREAM/EMBEDDING/PROJECT_STATE 把 Python 3.10 标为旧环境（2026-10-01 EOL）、推荐 3.11，Node 推荐 24 / 26 前瞻，`engines` 与安装最低门槛不变。本机实测：Node 22.13.1 / 24.24.0 / 26.15.1 下定向 8 文件均 76/76 通过、`cli.cjs --version/--help/capabilities --json` stderr 均为 0 字节；Python 3.12.13（uv CPython，Windows）用 `requirements-lock-win.txt` 建干净 venv 安装成功并跑全量（见 `docs/ops/2027-01-baseline.md`）。(3) **WF27-03**：`docs/MCP.md` 新增「协议版本、两代握手与 serverInfo 口径（2027-01 基线）」（SDK 1.30.0；旧 `initialize` 握手协商 `2025-11-25`；`server/discover` 返回 -32601；`serverInfo.version=1.0.0` 与包版本、`agentVersion` 分开）与「权限矩阵（2027-01 基线）」（47 工具 = 2 写本地文件 + 4 云端需 `confirm:true` + 5 其他联网读取 + 36 本地只读；来源 `capabilities.safety.mcpSurface` + `tools/list` 注解，F3 对钉）；纠正 `ROADMAP.md`/`FUNCTIONAL-IMPROVEMENT-SPEC.md`/`DATA_CONTRACT.md` 中把 MCP 说成默认只读/离线的旧表述；新增外部分发 Skill 样本 `examples/skill-external/weflow-cli/SKILL.md`（正文与内置逐字一致 4,665 字符，头部改为 agentskills 兼容的 `description`+`metadata.version`，附 MIT LICENSE）、`docs/SKILL_FORMAT.md` 与 `test/skill_format_test.py`（6 项，内置文件保持 `triggers`/`version` 不动且恰好被校验器报出这两个意外字段）。

**Reason.** 【实测】2027 执行包 1 月的完成标准是「一次从干净环境安装的验证记录、三处版本可对照、每个高频失败有归属/复现/回归」以及「区分环境失败与业务失败、建立 Node 24 对照」。近 20 次 CI 的 9 次红里多数是环境假失败（Node 22 警告、tsx 警告、缺 Pillow、runner 未分配），只有 npm workspaces/夹具是真实工程缺陷；如果不把 Node 24 / Python 3.12 作为阻塞基线、不把"编译入口 vs 源码入口"的 stderr 语义钉住，这类假失败会在下一次升级运行时（Node 26、Python 3.12）重演。MCP 的"只读离线"旧表述与现状（2 写文件、4 云端需确认、9 openWorld）直接矛盾，会误导宿主和合作方，故按执行包要求把两代握手、版本口径与权限矩阵归档进 `docs/MCP.md`，并把外部分发 Skill 的两种头部固化（内置文件不能因外部校验器而改，否则破坏内置 triggers/version 读取）。**边界**：Linux/macOS 的新 CI job 与 Node 26 前瞻需 push 后才由 GitHub Actions 实跑（本轮未 push）；Node 26 仍非阻塞；本轮未改 `engines` 最低版本，也未发 1.40.3（待维护者决定）。

## D-287: 运行时支持窗口、发布环境迁移演练与首屏两条入口（WF27-06/07/09，2027 年 2–3 月）

**Decision.** 【实测】按 2027 年度执行包提前执行 2–3 月的维护项（执行进度见 `docs/ops/2027-plan-progress.md`）：(1) **WF27-09 发布环境迁移演练**（`docs/ops/2027-runtime-migration.md`）：明确支持窗口——Node 22.13 到 2027-04-30（到期后 WF27-11 再改 `engines`/安装脚本/CI/镜像，本轮**不提前收紧最低版本**）、Node 24 为推荐基线（CI `node24` 阻塞）、Node 26 非阻塞前瞻；Python 3.10 已 EOL 标为旧环境、3.11 主力（EOL 2027-10，WF27-22 准备退出）、3.12 为阻塞基线。本地演练（Windows 11 + Node v24.24.0）：干净安装候选 tarball 47.5s/484 packages 并通过 6 项检查；同一前缀「已发布 1.40.2（45s，`--help` 无「维护与进阶」）→ 升级候选 tarball（33s，有该分组）→ 回退已发布 1.40.2（31s，无该分组）」三步 rc=0，标记 0→1→0；Python 3.12.13 干净锁 venv 全量 2163 passed/11 skipped、3.11.9 全量 2177 passed/4 skipped；旧用户迁移/回退说明写入文档。(2) **WF27-06 外部 Skill 与内置触发**：新增 `test/assistant-skills.test.ts` 对真实 `skills/weflow-cli` 目录的扫描回归（`triggers` 五项与 `version=1.1.0` 读取），配合 `test/skill_format_test.py` 保证外部分发样本不覆盖内置头部；Claude Code / Codex 两宿主的手动/自动选择结果需真实宿主与模型，本轮只记录为待人工验证（本机有 codex 0.180.0 / claude 2.1.358，不自动调用付费模型）。(3) **WF27-07 首屏分流（维护侧）**：README / README.en 首屏新增「两条入口（互不依赖）」——已有微信接入助手（`npm install -g weflow-cli` → `setup` → `check --json` → `mcp-config`）与不接微信试样例（`python examples/daily-reader.py`）；空 HOME 下两条入口实测走通：demo reader 启动本地服务并返回 200（61,227 字节、含「自然观察簿」），`mcp-config --dry-run --json-result` rc=0 且 stderr 为空；第 22–28 天回访仍属负责人。

**Reason.** 【实测】执行包把 3 月的发布环境迁移演练与 2 月的 Skill/首屏工作列在 Q1；这些依赖的前置（Node 24 / Python 3.12 基线、外部 Skill 校验）已在 WF27-01～03 中就绪，提前做可让「升级候选→回退」有可复现证据，避免真正到 Node 22 退出（2027-04-30）时才发现回退路径没有记录。之所以坚持现在不改 `engines` 与安装最低门槛：Node 22 仍在维护期（到 2027-04-30）、Python 3.11 到 2027-10，提前收紧会把仍在支持窗口内的用户挡在门外，与计划「4 月前公布旧版本退出安排」相冲突。首屏两条入口分开写，是为了让没有微信的人先看到演示（此前入口顺序要求先装 CLI/接微信），同时不改动 `docs/COMMANDS.md`/README 命令面（`check_readme_commands` 0 处不符）。**边界**：Linux/macOS 的 Node 24/Python 3.12 首次实跑依赖 push 后 CI；真实微信数据路径下的 Python 3.12 未重跑；两宿主 Skill 选择结果与试用回访未验证。

## D-288: MCP SDK v1→v2 升级试验与 stdio 双代原型（WF27-05 / WF27-08 试验）

**Decision.** 【实测】按 2027 执行包 WF27-05 在独立分支 `experiment/mcp-sdk-v2`（提交 `a357d44`，worktree `_tools/tmp/wt-mcp-v2`，从 `efde6b8` 切出）做 SDK v2 升级试验，证据归档在 `docs/ops/2027-05-mcp-sdk-v2-spike.md`；**未合并 master、未改 master 的依赖锁**（master 仍锁 `@modelcontextprotocol/sdk` ^1.29.0 / 1.30.0）。内容：官方 codemod `v1-to-v2` 成功（dry-run 47 changes / 20 files，无 `@mcp-codemod-error`；正式运行 21 files changed +65/−82），`tsc --noEmit` 0 错误；package.json 以 `@modelcontextprotocol/server@^2.6.0` / `client@^2.6.0` / `node@^2.1.3` 取代单包 sdk（传递 core 2.6.0、zod 需 ^4.2.0 实测解析 4.6.7、Node >=20）。在低层 `Server` 上加 `supportedProtocolVersions: ['2026-07-28','2025-11-25','2025-06-18','2025-03-26']` 与 `cacheHints`（tools/list 60s public；prompts/resources/templates/discover 300s public），stdio 入口改 `serveStdio(() => buildServer(), { onerror })`：旧 `initialize`（2025-11-25）与新的 `2026-07-28` 发现共存。实测（Node v24.24.0，隔离 HOME/TEMP）：v2 客户端 legacy 默认 `era=legacy` 47 工具、`wechat.list_topics` 只读调用成功；`mode:'auto'` 与 `pin:'2026-07-28'` 均 `era=modern` 47 工具、调用成功；带 `_meta` envelope 的 `server/discover` 返回 `supportedVersions:["2026-07-28"]` + capabilities + instructions + serverInfo，`tools/list` 返回 `resultType:"complete"`、`ttlMs:60000`、`cacheScope:"public"`；不带 envelope 的裸 `server/discover` 被 `serveStdio` 判为 legacy → `-32601`（SDK 的"无 claim 即 legacy"规则）。回归：`mcp-protocol`/`mcp-tool-naming`/`mcp-http`/`assistant-tools` 32/32 通过（HTTP 经 codemod 的 `NodeStreamableHTTPServerTransport` 仍只走旧代）；47 工具、`wechat.*` 命名、annotations 2/4/9 与确认门未回退。**边界/未完成（WF27-08 收尾）**：HTTP 双代（`createMcpHandler`/`isLegacyRequest`）留 WF27-15；未跑全量 Node/打包/锁重建（新依赖解包约 18.6 MB vs sdk 6.2 MB，需评估）；`docs/MCP.md` 支持表待更新；`pluginService` 客户端默认 legacy；回退 = 删分支或 revert 合并提交。

**Reason.** 【实测】2027 执行包要求 2 月做「旧版契约与 SDK 升级试验」、3 月完成「stdio 双版本」。官方 v2 已稳定（server/client 2.6.0），但升级是包名/入口/协议三层断裂：只换包只会继续服务 2025 时代客户端，真正的双代必须换 `serveStdio`/`createMcpHandler` 工厂入口并声明两代版本。把试验放独立分支可零风险验证「旧客户端工具清单与权限不回退、失败可还原」——实测 codemod 之后低层 `Server` 默认仍只装旧握手（`server/discover` -32601），显式 `supportedProtocolVersions` + `serveStdio` 才把 modern 打开，这正是 WF27-08 需要落地的具体改动；同时在分支上验证了缓存元数据与 `resultType`。未直接合并：HTTP 双代、全量回归、npm 锁/体积与版本决定尚未完成，按计划 3 月收尾并由负责人决定是否发版。

## D-289: MCP SDK v2 落地 master——stdio 双代（2026-07-28 + 2025-11-25）与 v2 依赖锁（WF27-08）

**Decision.** 【实测】把 `experiment/mcp-sdk-v2`（d27404f 合并后为 `b355c66`）快进合入 `master`：依赖从 `@modelcontextprotocol/sdk@1.30.0` 切到 `@modelcontextprotocol/server@2.6.0`、`client@2.6.0`、`node@2.1.3`（传递 `core@2.6.0`、`zod@4.4.3`，Node ≥20 满足 `engines >=22.13`）；`package-lock.json` 重新生成（npm ci 350 包，移除 sdk 1.x 与 7 个旧依赖）。`mcp-server/index.ts`：低层 `Server` 的 v2 方法字符串注册（codemod），构造选项加 `supportedProtocolVersions: ['2026-07-28','2025-11-25','2025-06-18','2025-03-26']` 与 `cacheHints`（tools/list 60s public；prompts/resources/templates/discover 300s public）；stdio 入口改 `serveStdio(() => buildServer(), { onerror })`，按首个请求判代（旧 `initialize` 走 2025-11-25，带 `_meta` envelope 的 `2026-07-28` 走新代）；HTTP 继续用 `NodeStreamableHTTPServerTransport`（仅 2025 时代，双代 HTTP 留 WF27-15）。新增 `test/mcp-dual-era.test.ts`（3 项）：legacy 默认客户端 47 工具/命名/annotations 与 `wechat.list_topics` 只读调用；`auto` 与 `pin:'2026-07-28'` 客户端 `era=modern` 47 工具；带 envelope 的 `server/discover` 返回 `supportedVersions:["2026-07-28"]` + capabilities + instructions + `serverInfo{weflow-mcp,1.0.0}`，modern `tools/list` 带 `resultType:"complete"`/`ttlMs:60000`/`cacheScope:"public"`。**验证**：Node v22.13.1 / v24.24.0 / v26.15.1 上 `mcp-protocol`/`mcp-tool-naming`/`mcp-http`/`assistant-tools`/`mcp-dual-era` 5 文件均 **35/35** 通过；分支全量 Node 1881 项仅 2 失败——daemon-ipc 既有 Windows EPERM 与 doc-links（`docs/SKILL_FORMAT.md` 被 `.gitignore *.md` 忽略，已在 `d27404f` 修复并合入；合并后 doc-links 通过）；**master 全量 Node 1884 项：1872 pass / 1 fail（既有 daemon-ipc Windows 临时目录 EPERM）/ 11 skipped**；`npm run build`、`npm pack --dry-run`（620 文件 / 6,418,179 B）通过；`docs/MCP.md` 新增协议支持表（stdio 旧/新 ✅、HTTP 旧 ✅/新 ❌ 留 WF27-15、插件旧 ✅/新 未验证）。**边界**：HTTP 双代未做（WF27-15）；`server/discover` 的 `supportedVersions` 只列 modern（SDK 行为）；`serverInfo.version` 仍 1.0.0 与包版本分开；真实 Claude Code/Codex 端到端未跑（仅 SDK 客户端 + 原始 JSON-RPC）；未 push、未发版。

**Reason.** 【实测】WF27-08 要求 3 月完成 stdio 双版本、两代均可列工具并完成合成只读任务、缺口写支持表；WF27-05 试验已证明 codemod + `serveStdio` 路径可行且旧客户端工具/权限不回退。直接合入 master 让 2027 Q1 目标落地，而不是停留在实验分支；选择保留 HTTP 旧代实现（`NodeStreamableHTTPServerTransport` 兼容）而不是一次性改 `createMcpHandler`，是因为 HTTP 的来源/令牌/回环边界与测试更敏感，计划把 HTTP 双代放在 WF27-15（6 月）单独验证。依赖锁重生成后用 `npm ci` 复现并跑 Node 22/24/26 定向与全量，确保 Node 22.13 仍在支持窗口内可用；所有改动本地未 push，失败可 `git revert` 回到 v1 锁与旧入口。

## D-290: MCP 结构化结果试点——`wechat.get_daily` 与 `wechat.get_topic` 的 outputSchema / structuredContent（WF27-13，2027 年 5 月）

**Decision.** 【实测】按 2027 执行包 WF27-13「两个结果结构试点」，新增 `src/services/mcpStructuredOutputs.ts` 定义 `weflow-daily/v1` 与 `weflow-topic/v1` 两个 JSON Schema 与 TypeScript 类型；`wechat.get_daily`（手写）与 `wechat.get_topic`（派生，原走 `executeTool`）在 `tools/list` 声明 `outputSchema`，在 `tools/call` 返回 `structuredContent` 的同时保留 `content[0].text` **逐字不变**（旧客户端照旧读文本）。`get_daily` 的 `status` 为 `ok|not_generated|invalid_date`，带 `date` / `resourceUri`（`weflow://daily/<date>`，不返回本机路径）/ `contentBytes` / `hasSourceGap` / `sourceGap`；`get_topic` 的 `status` 为 `ok|empty|not_found|error`，带 `error` / `topic{id,name,topicStatus,lastScanAt}` / `total` / `newCount` / `returned` / `limit` / `newOnly` / `sources`（**过滤集**按来源计数、不受 limit 影响）与 `items`（`source/when/title/text/why/read`，同样截断，不含 `ref`/`key`/路径/wxid）。`readTopicTool` 重构为 `readTopicToolResult`（返回 `{text, structured}`，文本逐字保留），助手路径仍只取文本；`tools/call` 为 `wechat.get_topic` 增加显式分支（不再经 `executeTool` 的通用 `wechat.` 分支）。`tools/list` 返回处加类型收口（v2 SDK 对 `inputSchema.type` 的字面量约束；运行时输出不变）。新增 `test/mcp-structured-results.test.ts`：用离线最小 JSON-Schema 校验器按声明的 `outputSchema` 逐个校验结果，覆盖 `get_daily` 的 ok（含/不含来源缺口、默认最新日期）/ not_generated / invalid_date 与 `get_topic` 的 ok / new_only / limit / empty / not_found / 缺参数，以及文本逐字保留、不含本机路径/ref/key；MCP + 助手回归 `mcp-protocol`/`mcp-tool-naming`/`mcp-http`/`mcp-dual-era`/`mcp-structured-results`/`assistant-tools`/`assistant-tools-branches` **154/154** 通过；`npm run build` 通过。`docs/MCP.md` 新增「结构化结果试点（2027-05，WF27-13）」与字段语义表。**边界**：其余 45 个工具不声明 `outputSchema`（避免改变旧契约）；真实第三方宿主对 outputSchema/structuredContent 的展示与校验未逐一实跑（仅 v2 SDK 客户端 + 离线 schema 校验）；极旧 2024 协议客户端可能不认这两个字段——它们是增量字段，需要时可只撤掉这两个工具的声明，文本路径不受影响。

**Reason.** 【实测】执行包把 5 月定为「给纯本地消息、日报、专题读取梳理成功、空、失败和分页字段，首批选择两项试验结构化结果；保留旧文本输出与错误语义；新增结构化内容通过 schema 对照，不重复回传整份长文」。选择 `get_daily`/`get_topic` 是因为二者都是纯本地读取、旧文本已是稳定的 Markdown/摘要格式、且失败与空结果已有明确文本（未找到/日期无效/缺少参数/找不到专题/空专题），最适合先补 `structuredContent` 观察宿主采用情况；不把整份日报正文塞进 structuredContent（只给 `resourceUri` 与字节数），避免重复回传长文；`sources` 定义为过滤集计数而非当前页，使分页与来源统计互不混淆。保持 45 个工具不动，控制兼容面；未改文本与确认门，旧客户端零回归。

## D-291: 读取范围与接入安全审计——`search_knowledge` MCP 语义兜底加确认门，`export_messages` 全坏分片回结构化 failure，`search_messages`/`search_articles` 分页与零命中补全（WF27-14）

**Decision.** 【实测】按 2027 执行包 WF27-14「核对读取范围和接入安全」（回放不完整、零命中、分页、未获准传输；严重失败为零，问题可定位至具体入口）完成审计，证据归档 `docs/ops/2027-14-read-range-access-audit.md`，并修复定位到的 4 个问题：(1) **`wechat.search_knowledge`（MCP）未获准传输**：本地概念页没命中且配置 `dashscopeApiKey` 时，原实现会把查询词发给 dashscope 而无确认门；现在 `executeTool` 的兜底分支前加 `if (ctx.requiresConfirm && args.confirm !== true)`，MCP 未传 `confirm:true` 时零出境、只查本地并返回「语义索引未查询（需要确认）」+ 会发什么/怎么执行，记 `readReceipt(..., 'denied', 'unverified')`；本机助手路径（`requiresConfirm=false`）保持原行为。`assistantToolDefs.ts` 补 `confirm` 参数，`capabilities.safety.mcpSurface.callsCloudModels`/`requiresConfirm` 各加 `search_knowledge`（`test/assistant-tools.test.ts` 继续从源码数 `ctx.requiresConfirm`），`mcp-server/instructions.ts`、`toolAnnotations.ts`、`docs/MCP.md` 权限矩阵（5 项需确认 + 4 项其他联网）、README/README.en、AI_INTERFACE、AGENT、COMMANDS、FAQ、ASK_EVIDENCE_MAP、COMPATIBILITY、llms.txt 同步；`agentVersion` 1.4.0→1.5.0。(2) **MCP `wechat.export_messages` 回放不完整**：`resolveMcpTalker` 原先经 `listSessions`（连接失败返回 `[]`）把「全部分片不可读」当成查无此会话，`tools/call` 只回通用「工具执行失败」，丢掉 `meta.coverage=partial`/`READ_FAILED` 与 `failure`；改用 `chatService.listSessionsDetailed`，读到 `failure` 时抛带 `mcpReadFailure` 的错误，`exportMessagesForMcp` 捕获后回空的 `weflow-message/v1` 信封 + `meta`（`partial`、`SHARD_REPORT_UNAVAILABLE`+`READ_FAILED`、`next`）+ 脱敏 `failure {code,message,next}`（不带路径 detail）；查无会话/隐藏会话仍为原通用错误且两者同形（`ask-boundary.test.ts` 不变）。(3) **助手/MCP `search_messages` 分页**：脚本的 `truncated` 以前被丢掉，达 `limit` 时「命中 N 条」会被读成总数；现在 `truncated===true` 追加「只返回前 N 条（limit=…），可能还有更多命中」；`SearchMessagesResult` 补 `truncated?: boolean`。(4) **MCP `wechat.search_articles` 零命中/分页/坏目录**：`scanArticles` 容忍坏目录/文件并计数，`searchArticles` 区分「还没有日报文章可搜（不是关键词没命中）」「已扫描 N 篇未匹配（不是库里没有文章）」，坏目录时注明只来自可读部分，命中多于 `limit` 时说「共匹配 M 篇，只列前 K 篇」。新增 `test/read-range-access-audit.test.ts`（live MCP：`export_messages` 控制/分页/零命中/坏一片/全坏、`search_articles` 四种口径、`search_knowledge` 无 confirm 不发起 + 本地命中 + `tools/list` 声明）；`assistant-tools-branches.test.ts` 补分页与 MCP 确认门断言。验证：`read-coverage`+`read-coverage-cli` 14/14、审计测试 3/3、`promises_leads_coverage_test.py` 5/5、定向 Node/文档守卫见审计文档与本轮提交；`npm run build` 通过；未改已发布历史、未 push、未发版、未调用付费模型、保留用户 WIP 两文件。**边界**：真实第三方宿主对确认门/错误文本的展示未逐一实跑；`export_messages.mayHaveMore` 为保守启发式且无 offset；`get_topic` 旧文本保留按 limit 截断（分页看 `structuredContent`）；真实 dashscope 往返未在测试中调用。

**Reason.** 【实测】执行包 5 月要求给纯本地读取梳理成功、空、失败与分页字段，并在 5 月核对读取范围与接入安全；验收看「严重失败为零，问题可定位至具体入口」。审计按此把「未确认出境 / 不完整说成完整 / 零命中无边界 / 截断不可见」列作严重失败，逐入口核对后发现：消息读取的 A1/A2 覆盖回执已有 14 项测试且扎实，但 `search_knowledge` 的 dashscope 兜底是唯一一条 MCP 上未上确认门的出网路径（文档写了但无权限检查，与「提示字段不替代权限检查」相悖）；`export_messages` 在数据库整体不可读时因联系人解析先失败而丢掉结构化 `failure`；`search_messages` 与 `search_articles` 分别丢掉 `truncated` 和零命中/扫描数口径。四处都直接对应执行包点名的四类失败，且修复均保持旧文本/旧字段兼容（仅新增文案、字段与门），因此按最小增量落地并加端到端回归；未改变 MCP 工具数量（47）、未给其余工具加 schema，也未把本机助手路径上确认门。

## D-292: 本地 HTTP 双代协议——`isLegacyRequest` 手工路由（legacy 旧传输 JSON 响应不变 + modern `createMcpHandler`）（WF27-15）

**Decision.** 【实测】按 2027 执行包 WF27-15「本地 HTTP 两代兼容」（依赖 WF27-08，按官方迁移指南验证旧版与新版请求；原有来源和权限约束全部保留），把 `mcp-server/http.ts` 从「只服务 2025 时代」改为**同一 `--http` 端点双代**：用 v2 SDK 导出的 `isLegacyRequest`（与 `createMcpHandler` 同一段分类代码，不自己重写）分流——(1) **legacy 腿**保留原来的 `NodeStreamableHTTPServerTransport`（`sessionIdGenerator: undefined`、`enableJsonResponse: true`、SDK DNS 重绑定防护 + allowedHosts/allowedOrigins），旧 `initialize`/2025 请求的 JSON 响应形状与旧版逐字同形；(2) **modern 腿**用 `createMcpHandler(() => buildServer(), { legacy: 'reject', responseMode: 'json' })` + `toNodeHandler`，服务带 `_meta` envelope 的 `2026-07-28` 请求（`server/discover`、modern `tools/list`/`tools/call`，每请求一套 `PerRequestHTTPServerTransport`，结果带 `resultType`/`ttlMs`/`cacheScope`）；(3) 每个请求只经 `toWebRequest(req)` 读一次 body，分类后把同一份 `parsedBody` 交给对应传输（legacy 走 `handleRequest` 第三参，modern 走 `toNodeHandler(req,res,parsedBody)`）；非法/空 JSON 由旧腿回 `400 -32700 Parse error`；超过 4 MiB 的 body 由 `toWebRequest` 在协议处理前拒绝（回 413 或客户端见连接重置，均有界不挂起）；(4) **四道边界先于分类**：`localHttp.checkLocalRequest`（Host/Origin → 403 `BAD_HOST`/`BAD_ORIGIN`）、路径 404、Bearer 令牌 401 在任何 era 处理之前，modern 请求不豁免；`close()` 并行 `modernHandler.close()`（1s 有界）与 `closeHttpServer`。新增 `test/mcp-http-dual-era.test.ts` 5 项：默认 legacy 客户端（era=legacy、47 工具、annotations 关键项、`wechat.list_topics` 合成只读）、`auto` 与 `pin:'2026-07-28'` modern 客户端（era=modern、47 工具、只读调用一致）、原始 modern `server/discover`/`tools/list`/`tools/call`（`supportedVersions`、capabilities、instructions、serverInfo、`resultType`、`ttlMs:60000`、`cacheScope:'public'`；裸 discover 无 envelope 作负对照不进 modern）、来源/权限边界对 modern 同样生效（401/403/404）、非法 JSON 400 与超限 body 有界拒绝。原有 `test/mcp-http.test.ts` 15 项（令牌/回环/Host/Origin/404/close 有界/旧 JSON 响应）全部保持通过；`docs/MCP.md` 协议支持表（HTTP 旧/新均 ✅）与 HTTP 节更新；`ARCHITECTURE.md` 计数 +1 TS 测试文件（397 文件 / 224 TS / 173 Python）。验证：新增 `mcp-http-dual-era` 5/5、原 `mcp-http` 15/15、定向 MCP/助手/守卫 222/222、文档/发布守卫 38/38、`check_readme_commands` 0 处不符；全量 Python **2178 passed / 4 skipped**；全量 Node **1893 项：1881 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**；`npm run build` 通过；真实 CLI `--http=0` 起服务冒烟：modern `server/discover` 返回 `supportedVersions:['2026-07-28']` + serverInfo、legacy `initialize`/`tools/list` 返回 47 工具、SIGTERM 收尾 13ms。**边界**：真实第三方 HTTP 客户端（非 v2 SDK）只按规范语义覆盖；`legacy` 腿仍是无状态（GET/DELETE 会话操作 405），不做有状态会话；modern 插件工具未单独验证；未改工具面（47）、未改 stdio、未改 Agent 行为（`agentVersion` 保持 1.5.0）；未 push、未发版、保留用户 WIP。

**Reason.** 【实测】执行包 6 月要求「补齐本地 HTTP 双协议」，并把「旧版与新版请求均完成一次工具列表与合成读取；原有来源和权限约束全部保留」作为验收。v2 SDK 的 `createMcpHandler` 默认 `legacy: 'stateless'` 虽然能一函数服务两代，但其 legacy 回退固定走 `WebStandardStreamableHTTPServerTransport` 且默认回 SSE——会改变旧端点的 JSON 响应形态；而迁移指南专门提供了 `isLegacyRequest` + 手接旧传输的官方模式，用于「保留既有 legacy 部署」的迁移场景。因此选择 `isLegacyRequest` 路由：旧版响应逐字不变、旧 `mcp-http.test.ts` 15 项零改动通过；新版走官方 `createMcpHandler`，与 stdio 双代（WF27-08）一致拿到 `server/discover` 与缓存元数据；四道安全边界沿用同一份 `localHttp` 判据并在分类前执行，避免 modern 路径绕开任何限制。未用默认 `legacy:'stateless'` 的取舍是：为了不让既有 raw/curl 调用的 JSON 响应变成 SSE（兼容优先），代价是多一段 `isLegacyRequest` 分流代码，由 `test/mcp-http-dual-era.test.ts` 双向钉住。

## D-293: 恢复演练与发布身份评估——导出原子写（失败不覆盖上次成功文件）、纯标准库回读脚本，以及可信发布条件评估（WF27-16）

**Decision.** 【实测】按 2027 执行包 WF27-16（回读旧导出、验证失败写入、核验可信发布环境条件；验收：旧数据不损坏，未获授权不变更仓库和分发配置）完成演练与修复，证据归档 `docs/ops/2027-16-recovery-and-release-identity.md`：(1) **导出写盘原子化**：修 `src/utils/atomicWrite.ts`（`writeFileAtomic(target,data,{fallbackOnBusy:false})` 失败清理 `.tmp` 并抛错、不再退回直接覆盖；新增 `replaceFileAtomic(tmp,target)`）；`src/services/exportService.ts` 的 JSON（raw/`weflow-message/v1`）、TXT、CSV、HTML 简版、JSONL 主文件/检查点、Excel（写 `.tmp.xlsx` 后换入）全部改为「同目录临时文件 → 原子换入」，`exportHtmlBasic` 写失败返回失败对象而非抛底层异常；JSONL 增量/续传在检查点写失败时回滚主文件（原不存在则删）保持主文件+检查点与上次成功状态一致；`scripts/export/export_chat_html.py` 新增 `_write_text_atomic`/`_write_json_atomic`（同目录 `mkstemp` + `os.replace`，失败清理临时文件），用于 Markdown 正文、空日期页、分页 HTML 与 `_media.json`。(2) **回读**：新增 `scripts/export/readback.py`（**只用标准库、不 import 仓库模块**，可复制到仓库外运行；`python scripts/export/readback.py <file> [--json]`），支持旧版 raw JSON 数组、`weflow-message/v1`（带 coverage/meta 摘要）、JSONL（旧行无 media 字段也可读，坏行报行号）、CSV（BOM/引号换行）、XLSX（zip+sheet1 行数减表头）、TXT/MD/HTML（结构检查 + 近似条数，`count=null` 不冒称精确）；损坏/截断/未知形状给明确错误码、退出码 1。(3) **回归**：新增 `test/export-atomic.test.ts` 3 项（把 `<目标>.tmp` 占成目录使写临时文件必然失败，验证 json v1/raw、txt、csv、html-basic、xlsx、jsonl 旧文件逐字节保留；jsonl 检查点写失败主文件回滚）、`test/atomic-write.test.ts` +2 项、`test/export_atomic_write_test.py` 5 项（模拟 `os.replace` 失败时旧 HTML/MD/媒体报告保留、无 `.tmp` 残留）、`test/export_readback_test.py` 10 项（15 subtests，旧/新格式与失败码）、`test/export-readback-drill.test.ts` 端到端 1 项（合成 4 条消息经 CLI 导出 json v1/raw/jsonl/csv/txt/md/html 七种产物 → 复制到仓库外临时目录 → 以该目录为 cwd 用 readback 读回全部成功；旧形态 raw/JSONL 样本可读、损坏 JSON 报 `INVALID_JSON`）；既有 `export-service`/`export-jsonl`/`output-export-receipt` 29 项与 Python 导出 51 项通过。(4) **发布链路不推送演练**：版本一致性六处均 1.40.2、registry 元数据预检 `io.github.zhuobichen/weflow-cli 1.40.2`；`npm pack --dry-run` 624 文件 / 6,450,682 B（解包 11,533,302 B）；`npm pack` 到仓库外临时目录 sha256 `ec2d626de1b908c749fc5aef2a5973249cf20cb5aead3d40d95b1ab93f6a5cd1`；干净前缀 `npm install -g --prefix <temp> <tgz>` rc=0（433 packages / 51s）；安装后隔离 HOME 验证 `--version=1.40.2`、`--help` 含「维护与进阶」、`capabilities --json`（version 1.40.2 / agentVersion 1.5.0 / writesFiles 2）、`check --json` 可解析、包内 readback.py 读旧 raw 样本 count=2；`origin/master` 仍 `ac90220`、tag 86 个最新 `v1.40.2`。(5) **发布身份评估（只评估，不改配置）**：现状 npm 主包/平台包发布依赖 `secrets.NPM_TOKEN`（`gh secret list` 只读查询为空 → token 路径当前会失败），release job 用 Node 22.13（自带 npm 10.x）、无 `id-token: write`、无 provenance；MCP Registry 已是 OIDC（`id-token: write` + `mcp-publisher v1.8.42` + cosign）；对照官方 [Trusted publishing for npm packages](https://docs.npmjs.org/trusted-publishers)（npm CLI ≥11.5.1、Node ≥22.14、`id-token: write`、npmjs.com 配置 Trusted Publisher、GitHub-hosted runner、无 NODE_AUTH_TOKEN、自动 provenance、`repository.url` 匹配）给出差距与迁移顺序（先配置两个包的 Trusted Publisher → 改 workflow 权限/Node/npm → `next` 预发布验证 → 收紧 2FA/吊销 token → 可选 environment/tag 保护）；**未修改** `.github/workflows/*`、`package.json`、`server.json`、`packages/*`、npm 配置、Git 远端/tag，未执行 push/publish/release/workflow dispatch。**边界**：旧格式样本是按既有契约构造的合成夹具（非真实 1.40.2 用户产物）；xlsx 回读只校验行数/结构，txt/md/html 为结构+近似条数；可信发布未在 GitHub Actions 实跑（需 npm/GitHub 设置授权）；只在本机 Windows/Node 24 做 1 次干净前缀安装演练（51s，含网络取包）；未验证 macOS/Linux 安装与 registry 发布后安装；验证：定向 Node 197/197（含 `export_readback_test.py` 10 项/15 subtests 与 `script_stdout_encoding_test`/`cli_envelope_test` 守卫，后者暴露并修正回读脚本的 GBK 字符与手写信封计数）、文档/发布守卫 38/38、`check_readme_commands` 0 处不符；全量 Node **1899 项：1887 pass / 1 fail（既有 `daemon-ipc` Windows EPERM，用户 WIP 未动）/ 11 skipped**；全量 Python **2193 passed / 4 skipped（127 subtests）**；真实数据/付费模型未参与。

**Reason.** 【实测】执行包 6 月要求「完善导出回读与升级回归」并把「合成结果能在仓库外重新读取。失败不覆盖上次成功文件。发布链路有不推送的演练记录。」作为验收。审计发现导出主文件此前几乎全部直接 `writeFileSync`/`open('w')` 覆盖目标——写入失败就会破坏上一次成功产物，而 JSONL 增量在检查点失败时会留下半更新组合；这与"失败不覆盖上次成功文件"直接冲突，故先改原子写并加可复现的失败注入测试（用目录占住 `.tmp` 是最稳的跨平台注入点）。回读侧没有可脱离仓库的验证工具，旧形态（raw 数组 / 无 media 的 JSONL）也没有回归覆盖，故新增只依赖标准库的 `readback.py` 与端到端演练：从合成库导出七种格式、复制到仓库外目录再读回，既证明数据可恢复也证明回读脚本可随包分发。发布身份评估只做只读核对与条件对照：官方文档明确 OIDC 可信发布需要 npm CLI ≥11.5.1 / Node ≥22.14 / `id-token: write` 与 npmjs Trusted Publisher 配置，而仓库当前是 token 门 + Node 22.13 + 无该权限（且无 NPM_TOKEN secret）；这些属于部署身份与发布配置决定，按"未获授权不变更仓库和分发配置"只记录差距与建议，不擅自改 workflow 或 npm 设置。不推送演练（版本/元数据/pack/干净前缀安装/安装后检查/包内回读）则在不触碰远端的前提下验证了发布物的可用性与可回退性（重装已发布 1.40.2 即回到当前线上版本）。

## D-294: 本地阅读器与邮件回归——三宽度/已读不依赖颜色/回退保留/关图与失败占位/减少动画/原文入口（WF27-18）

**Decision.** 【实测】按 2027 执行包 WF27-18（本地阅读器与邮件回归；验收：三宽度、已读、回退、关图、减少动画、原文入口；「已读识别不依赖颜色，图片失败仍能读完」）完成回归，证据归档 `docs/ops/2027-18-reader-mail-regression.md`：(1) **三宽度**：钉住列表页默认 `min(992px,92%)`、≤820、≤640（含容器 `calc(100% - 32px)`、小图 82/64px）、≥1190（`min(1416px,91%)` 双列）与文章页默认 844/880px、≤700、≤768（正文 18px/1.88、顶栏换行）、≥1250 三栏 `minmax(176px,1fr) minmax(0,min(55vw,820px)) minmax(176px,1fr)`（正文行长上限 820px，两侧目录/文章信息 sticky）；(2) **已读不依赖颜色**：回归断言文字（`未读/已读`、`标为未读/标为已读`、`再次阅读/阅读全文`）+ CSS 伪元素图形（未读圆点 7px vs 已读对勾 9×5 border 旋转）+ `.card.read` 轮廓/底色 + 筛选 `aria-pressed` + `localStorage['weflow_read_<date>']`/`storage`/`pageshow` 恢复 + 撤销与同步失败提示；本轮确认既有实现已满足（未改逻辑）；(3) **回退**：文章页顶栏与加载失败兜底均有 `href="./index.html"` 返回；列表点击标题/「阅读全文」先 `markRead`（两条 onclick 路径）再跳转；筛选模式存 `sessionStorage['weflow_unread_<date>']` 并在初始化读回；专题存 `weflow_tab_<date>`；滚动位置在点击前与滚动节流存 `weflow_scroll_<date>`，初始化/`pageshow` 恢复；已读在 `pageshow` 重新应用；在「未读」筛选下已读条目返回后不再列出属筛选语义（文档已说明）；(4) **关图/加载失败**：文章 `prepareImages` 对 qpic 图按「本地缓存→/proxy→本地推导→原 URL」回退，耗尽后替换 `.image-missing`「配图暂不可用 · alt」，`img.loading='lazy'`，正文文本与来源/原文独立；**修复** `scripts/daily/generate_html.py` 列表卡片 `.card-cover` 无失败兜底：init 里对 `.card-cover` 加 `error` 监听与 `complete && naturalWidth===0` 检查，失败/关图时 `dropBrokenCover` 移除小图（标题/来源/摘要/徽章不受影响）；列表小图只接受本地 `data:image/jpeg;base64,`；邮件不含任何 `<img>`/背景图/远程样式，关图可读；(5) **减少动画**：两页 `@media(prefers-reduced-motion:reduce)` 全局关闭 animation/transition/scroll-behavior；`confirmRead`/`unfoldCard`/`inkHeader` 等只在 `no-preference` 下；文章目录跳转按 `matchMedia('(prefers-reduced-motion:reduce)')` 用 `instant`；已读状态仍靠文字+对勾+轮廓；(6) **原文入口**：文章 `composeArticle` 从文首 blockquote 识别来源/时间/可选「原文：阅读原文（链接）」，在 `.edition-info` 渲染 `.publisher`/`.pub-time`/`.open-source`（`target=_blank` + `rel="noopener noreferrer"`），顶栏显示 `.article-source`，缺失原文时不造空链接；邮件标题链接原 URL + 纯文本给 URL + 末尾 `weflow-cli daily-server --date <date> --open` 本地兜底；无 URL 时不输出 `href=""`；(7) **邮件**：`mail.render` 的摘要主题完整条目在 HTML/纯文本均含标题、来源、时间、清洗后的摘要、原文链接；HTML 无 `<img>/<svg>/<script>/<iframe>/<link>/<form>/<object>/<embed>`、无 `background-image`/`url(`/1×1/追踪像素，正文 `max-width:660px`。新增 `test/daily_reader_mail_regression_test.py`（7 项测试 / 2 subtests，合成数据；覆盖上述断言；既有 `daily_reader_*`、`daily_read_edition_test`、`daily_mail*` 测试保持通过）。验证：新回归 7 项/2 subtests + 既有日报相关测试合跑 76 passed/4 subtests；文档/发布守卫 38/38、`check_readme_commands` 0 处不符；全量 Python **2200 passed / 4 skipped（129 subtests）**；全量 Node **1899 项：1887 pass / 1 fail（既有 `daemon-ipc` Windows EPERM，用户 WIP 未动）/ 11 skipped**；`npm run build` 通过（未改 TS）。**边界与未验证**：本轮为生成 HTML/CSS/JS 的静态回归，未在真实浏览器做 390/820/1440px 截图、`prefers-reduced-motion` 仿真或真实手机/平板渲染；未在 Gmail/Outlook/QQ 邮箱真实客户端手动渲染（仅生成 HTML/文本断言）；5 名志愿者试用与公开案例是负责人 WF27-19，未代做；只用合成日报，不含真实数据；未引入浏览器依赖/未联网/未发邮件/未调用付费模型；未改已发布历史，未 push、未发版、未动用户 WIP（`localDaemon.ts`、`daemon-ipc.test.ts`）。

**Reason.** 【实测】执行包 7 月维护项要求把公众号日报阅读与邮件在手机、窄屏桌面和宽屏复核，并把「已读识别不依赖颜色，图片失败仍能读完」作为可自动核对的判据；6 月工作（D-293 导出/回读）后，阅读器已有较完整的前端实现，但现有测试（`daily_reader_test` 仅 notes/preview、`daily_reader_state_test` 仅读态存储、`daily_reader_cover_test` 仅内嵌封面、`daily_mail_test` 偏增量与渲染）没有把这几条 UI 验收面钉住——尤其「已读不只靠颜色」「回退保留筛选/滚动」「关图/失败占位」「减少动画」「原文入口」完全可能在某次改版里无声回退。因此新增单文件回归用合成数据直接检查生成页的 CSS 断点、伪元素形状、localStorage/sessionStorage 键与 JS 分支、配图回退占位、邮件无图与链接；过程中发现列表卡片小图确实缺 error 兜底（文章页有、列表页没有），按最小改动补上并加断言。真实浏览器像素级与 5 人试用按计划属于负责人 WF27-19，只做可重复的自动化回归并在文档里明确未验证边界，不把静态断言写成"真机已验证"。

## D-295: 偏好与账号隔离回归——用户拒绝记忆的落盘闸门（`save_memory` + 自动抽取），记忆切换/授权变更/多入口一致性回归（WF27-21）

**Decision.** 【实测】按 2027 执行包 WF27-21（偏好与账号隔离回归；回放记忆切换、授权变更和多入口一致性；验收：无跨账号内容，拒绝后不落盘）完成审计、修复与回归，证据归档 `docs/ops/2027-21-preference-account-isolation.md`：(1) **修复「拒绝后不落盘」记忆缺口**：`src/services/assistantMemory.ts` 新增 `memoryWriteRefused(text)` 识别常见拒绝句式（「不要/别/不用/不必/无需/不准/不许/禁止」+ 可选「再/把/帮我/替我」+ 可选「把/将」+ ≤16 字 + `记`（负向前瞻排除「记错/记混/记得」）或 `保存/存进/存入/写进/写入`；以及「我不想/不希望/不愿意/不要你/不希望你 … 记住/记下来/记下/记录/保存」），先洗掉「别忘记/不要忘记/别忘了/不要忘了/别忘」（肯定式不误判）；`saveMemoryTool`（`assistantToolReceipts.ts`）在 `ctx.userText` 命中拒绝时写 `refused` 回执并返回「用户已明确表示不要记下来，未保存」，**不调用 `addFact`**（内存/磁盘不动）；`extractFactsIfNeeded` 把被拒用户轮从送抽取模型的 `recent` 中过滤，并在对账证据 `userText` 中排除被拒用户轮（`userText` 仍覆盖整个工作窗口的用户轮——修复过程中一度缩小到最近 N 条，既有「抽取对账」测试立刻抓出更早轮次事实被误丢，已改回并加拒绝过滤）；`sourceQuote` 取过滤后最后一条用户轮，溯源不指向被拒原话。`agentVersion` 1.5.0→1.6.0。(2) **回归**：新增 `test/assistant-isolation-regression.test.ts`（7 项，合成数据 + 隔离 HOME + 假消息通道/假 LLM + 真实回环面板）：用户拒绝记忆时 `save_memory` 拒绝且内存/磁盘不写、「别忘记/不要记错」不误判、正常请求仍落盘；自动抽取跳过被拒轮次（prompt 不含被拒内容、对账只留正常事实）；两账号 facts/working/检索互不可见、新实例读回仍隔离、清空 A 不影响 B；服务级切换时 system prompt 只注入当前账号事实、「清空记忆」只清当前账号事实/窗口/会话提权而 B 的提权与事实保留；面板桶解析随白名单/显式配置切换并如实说明是否共用；授权变更运行中即时生效——白名单移除后 `wxid_a` 立即被拒（不回复/不调模型/不扣配额/不写记忆/留 `DENY_DIRECT_NOT_WHITELISTED`，即使消息里写「记住：A 的新秘密」也不落盘）、新加入 `wxid_b` 立即可用且提示不含 A 的事实；群白名单与 @ 门槛运行中切换（`DENY_GROUP_MENTION_REQUIRED`→放行→`DENY_GROUP_NOT_WHITELISTED`）；多入口一致性——CLI `prepareCliEntry` 解析唯一白名单桶 `wxid_a`、面板 `/api/ask`/`/api/memory` 用服务端桶（`?bucket=wxid_b` 无效）且提示只含当前账号事实、CLI/面板/微信共享同桶记忆；MCP 工具面不含 `save_memory`，`mcp` 桶 `search_memory` 读不到 `wxid_a` 桶且反向亦然，`entrySharedFor('mcp')` 为 memory/scenes false、助手三入口 true。既有 memory 合并/多进程/归档/落盘失败、`assistant-service`、`assistant-tools*`、`assistant-harness-write-receipts`（待办歧义拒绝零写入）、`assistant-orchestration-parity`、`assistant-loop`（初始白名单/群门槛/配额）、`panel-server`（`/api/memory` 401/405/桶不可指定）、`panel-memory`、`mcp-protocol`/`mcp-dual-era`/`mcp-tool-naming` 等回归通过；定向 355/355；`agent-version`/`assistant-skills`/守卫等定向 283 项（282 pass / 1 skip）；文档/发布守卫 38/38；`check_readme_commands` 0 处不符；`npm run build` 0 错误；全量 Node **1906 项：1894 pass / 1 fail（既有 `daemon-ipc` Windows EPERM，用户 WIP 未动）/ 11 skipped**；全量 Python **2200 passed / 4 skipped（129 subtests）**。**边界**：微信通道为假通道（未登录真实微信/无真实多账号数据）、LLM 为桩（未调付费模型）；「多入口」覆盖 CLI/面板/微信/MCP 的记忆与权限语义，跨日/跨设备真人交叉试用是负责人 WF27-20（6 名志愿者）未代做；场景定义为全局提示词预设（绑定/上次使用按 userId，非跨账号聊天内容）；记忆桶隔离不等于数据源隔离（`readVisibility` 等独立生效）；未验证 macOS/Linux/OS 多用户隔离；未 push、未发版、未改已发布历史、未动用户 WIP（`localDaemon.ts`、`daemon-ipc.test.ts`）。

**Reason.** 【实测】执行包 8 月维护项把「偏好与账号隔离」列为 P0：回放记忆切换、授权变更与多入口一致性，验收「无跨账号内容，拒绝后不落盘」。审计既有实现发现：记忆按 userId 分桶、跨进程按用户合并、面板 `/api/memory` 桶由服务端决定、白名单每条消息重新读配置、入口策略表与待办拒绝已有较扎实的测试；但「用户明确拒绝记忆」这条否定式表达没有任何代码闸门——`save_memory` 只看内容，自动抽取会把整段窗口（含被拒原话）送给模型并把「用户说过」当对账依据，模型换个通路仍可把用户刚说「不要记」的内容落盘，正好违反「拒绝后不落盘」与 AGENT.md「只在用户明确要求时保存」的承诺。故以最小改动加两道闸（工具拒绝 + 抽取过滤/对账排除），并用肯定式反例（别忘记/不要记错）钉住不误伤；同时把记忆切换、清空单账号、运行中白名单/群门槛变更、CLI/面板/微信/MCP 同桶与独立桶、被拒不写记忆等行为补成端到端回归，防止后续改动把这些边界改回去。没有引入配置隔离/账号系统的大改：记忆桶隔离不等于数据源隔离，这一既有边界如实保留并写入文档，不把回归通过写成多租户保证。

## D-296: Python 升级与支持范围复核——3.10 退出、3.12 为主、3.13 原生依赖与全量验证、3.11 退出步骤；修复 setup 在 Linux 回滚时的 venv 符号链接删除缺陷（WF27-22）

**Decision.** 【实测】按 2027 执行包 WF27-22（Python 升级与支持范围复核；口径：3.12 为主、3.13 测原生依赖、说明 3.11 退出步骤；验收：受支持平台有安装和回滚记录，无证据标未验证）完成复核与调整，证据归档 `docs/ops/2027-22-python-support-review.md`：(1) **3.10 退出**——上游维护 2026-10-01 结束，且锁文件 `numpy==2.3.5` 的 `Requires-Python` 为 `>=3.11`（pip 按 cp310/win_amd64 解析完整 Windows 锁实测 `No matching distribution found for numpy==2.3.5`）；安装脚本 `(3, 10)→(3, 11)`、Windows 提示改 `Python.Python.3.12`，`src/utils/python.ts` 新增单一来源 `MIN_PYTHON={3,11}` / `pythonVersionSupported()`，`setupVenv.findCreator()` 拒绝低于 3.11 的解释器；`REQUIRES.python`、`ntCore`/`diagnosticReport`/`init`/`setup` 与 README/SETUP/DOWNSTREAM/EMBEDDING/KEY_AND_INIT/llms.txt 全部改为 `>=3.11`（推荐 3.12）。(2) **3.12 为主**——Windows 3.12.13 与 Linux 3.12.3 干净 venv 全量均 0 failed（Windows 2186 passed/11 skipped，Linux 2162 passed/11 skipped，各 129 subtests）；CI 的 `node`/`node24`/`node26-preview`/`windows`/`python`/`linux-write-path`/`macos` 与 `release.yml` 全部主用 3.12。(3) **3.13 测原生依赖**——用 uv 把 CPython 3.13.14 装到工作区/临时目录（不改系统全局），干净 venv 安装平台锁：Windows 11 与 Ubuntu 24.04 上 `sqlcipher3-wheels`/`sqlcipher3-binary`、`pymem`、`cryptography`、`html2text`、`zstandard`、`scrapling`、`numpy`、`pycryptodome`、`pillow`、`requests`、`pyzipper` 全部导入成功，sqlcipher 合成加密库建表/读写往返通过；全量 pytest Windows **2186 passed / 11 skipped / 0 failed**（114.92s）、Linux **2162 passed / 11 skipped / 0 failed**（129.90s）；CI 新增 `python313-preview`（非阻塞，Linux 首次运行待 push）与 `python311-legacy`（3.11 旧环境阻塞全量，退出前保留）。(4) **安装/回滚**——Windows：3.13 创建自管 venv 装 11 包成功，`setup --recreate` 回滚到 3.12 后 `check --json` 报 3.12.13 且 required 依赖全 true；Linux：3.13 创建成功（10 包），首次 `--recreate` 暴露 `VENV_INCOMPLETE`——`removeDirQuietly` 用 `statSync` 跟随 venv 的 `lib64 -> lib` 符号链接、`rmdirSync(链接)` 抛 `ENOTDIR` 被吞掉导致残留半棵 venv；改为 `lstatSync` + 符号链接/Windows junction 识别（只删链接本身、单条目失败不拖垮整树），`setupVenv` 删除后复查失败即返回 `VENV_REMOVE_FAILED`，修复后回滚到 3.12.3 成功、`check --json` 依赖通过。(5) **3.11 退出步骤**写入 `docs/SETUP.md` 与证据文档（2027-10-31 上游 EOL 后：`MIN_PYTHON.minor` 11→12、安装脚本 `(3, 11)→(3, 12)`、删除 `python311-legacy`、同步文案/测试/锁头注释、跑 3.12+3.13 全量；回滚用上一版 npm 包或 `setup --recreate`）。(6) 新增 `test/python-support-policy.test.ts` 6 项、`test/setup-cli.test.ts` 链接删除回归；更新 `release-workflow`/`downstream-contract`/`nt-scan-errors` 断言。**边界**：macOS 3.12/3.13 运行时与安装未验证（仅 wheel 可下载核对）；CI 首次运行待 push；3.13 未验证可选依赖（voice/3x）与真实微信数据；WF27-23 三平台真机复查是负责人任务。`agentVersion` 保持 1.6.0（未改提示词/工具/记忆/编排语义）。

**Reason.** 【实测】执行包 9 月维护项把「Python 升级与支持范围复核」列为 P0，口径是「3.12 为主，3.13 测原生依赖，说明 3.11 退出步骤」，验收是「受支持平台有安装和回滚记录，无证据标未验证」。1 月基线只验证了 3.12 依赖与全量，文档仍写“Python 3.10+ 旧环境可运行”；但锁定的 `numpy==2.3.5` 已要求 `>=3.11`，该表述与依赖事实冲突，且 3.11 将于 2027-10 结束维护。按“先实测再定支持口径”的纪律，本轮把最低门槛抬到 3.11、把 3.12 设为主用，并对 3.13 在 Windows 与 Linux 干净 venv 实测原生依赖、全量与真实 `setup` 安装；回滚演练在 Linux 暴露的符号链接删除缺陷说明“只写文档不演练”会漏掉真实故障，故连同 `VENV_REMOVE_FAILED` 明确失败路径一起修复。不把 macOS 无真机、CI 未 push、真实微信数据与可选依赖未覆盖写成已验证。

## D-297: 下游读取与旧版本兼容——两份离线样本（格式读取 / 覆盖缺口）、两个零依赖独立消费者、缺字段保留不确定性、升级与回滚回放（WF27-24）

**Decision.** 【实测】按 2027 执行包 WF27-24（下游读取与旧版本兼容；口径：两个离线样本，分别验证格式读取和覆盖缺口；验收：独立消费者能回读，缺字段时保留不确定性）完成交付，证据归档 `docs/ops/2027-24-downstream-compat.md`：(1) **两份合成离线样本**——`examples/downstream/samples/format-read/`（旧版 `legacy-raw.json` raw 数组、新 `contract-v1.json` `weflow-message/v1` 信封含 coverage/meta、`messages.jsonl`）与 `coverage-gap/`（`partial-v1.json` 含 `meta.coverage=partial`、`shards.failed=1`、warnings、`failure`、`mayHaveMore=true`、缺 `createTime`/`senderUsername`/`parsedContent`+`rawContent`、未知 `localType=9999`；`missing-fields.jsonl`）；全部为 `wxid_example_*`/`联系人A` 等占位，无真实数据。(2) **两个独立消费者示例**——`examples/downstream/consume_export.py`（Python 标准库）与 `consume_export.mjs`（Node 内置模块），零仓库依赖、可复制到仓库外运行，输出归一化消息、`completeness`（complete/partial/unverified）、`coverage`/`meta`/`failure`、`gaps`（缺口码）、`fieldGaps` 与每条 `missingFields`；实现独立但输出逐字段一致。(3) **缺字段保留不确定性**——缺 `createTime`→`time:null,timeKnown:false`+`TIME_BOUNDS_PARTIAL`；缺 `senderUsername`→`sender:"unknown"`，`senderDisplay` 仅展示不推断身份；`parsedContent` 与 `rawContent` 都缺→`content:null,contentKnown:false,contentSource:"missing"`；仅 `rawContent` 时标 `contentSource:"rawContent"`；缺/未知类型→`type:"other",typeKnown:false` 且保留原 `localType`；不补默认值、不丢消息、不把 `coverage.mayHaveMore:false` 单独当作完整证明（旧 raw/JSONL 与无 meta 的 v1 标 `unverified`；partial/严重 warning/分片失败/failure/`mayHaveMore` 标 `partial`）。(4) **`scripts/export/readback.py` 增强**——保持既有格式/字段/错误语义与精确断言不变，新增 `completeness`/`gaps`/`fieldGaps`/`failure`，与消费者同口径；`test/export_readback_test.py` 由 10 项扩到 12 项。(5) **升级与回滚回放**——仓库外清洁目录：旧 raw 由新消费者/回读脚本读成功（unverified）；新 v1 读成功（complete）；写入截断的 `upgrade-failed.json` 被两消费者与 readback 明确拒绝（退 1，`INVALID_JSON`），旧 `export.json` 字节不变且回滚后仍可读；缺 `messages`/未知对象分别 `INVALID_ENVELOPE`/`UNSUPPORTED_SHAPE`；旧版「对象包 `messages`」形态也能按 raw 读。恢复路径写入 `docs/UPGRADING.md`「旧版导出、升级与回滚回放」。(6) 文档同步 `docs/DOWNSTREAM.md` §5、`docs/UPGRADING.md`、`docs/DATA_CONTRACT.md` 兼容规则、`examples/downstream/README.md`；新增 `test/downstream-offline-samples.test.ts` 6 项。验证：Windows 11（Python 3.11.9/Node v24.24.0）与 Linux Ubuntu 24.04（Python 3.12.3/Node v22.22.1）清洁目录跑 5 个样本，Python 与 Node 输出一致、`readback.py` 的 completeness/fieldGaps 一致。**边界**：macOS 未运行消费者；未安装历史 npm 版本生成真机旧导出（旧版样本按契约合成）；未用真实微信导出；两个消费者只读 `.json`/`.jsonl`，CSV/XLSX/文本仍由 `readback.py` 回读。`agentVersion` 保持 1.6.0（未改提示词/工具/记忆/编排）；包版本仍 1.40.2，未 push/未发版。

**Reason.** 【实测】执行包 10 月维护项把「下游读取与旧版本兼容」列为 P1，要求「两个离线样本，分别验证格式读取和覆盖缺口」「独立消费者能回读，缺字段时保留不确定性」，月度口径要求「回放旧版导出、升级及回滚样例；交付两份下游消费示例；清洁环境可读取旧格式和新产物；升级失败时有明确恢复路径；没有验证的组合不写支持」。此前 D-293 已提供 `readback.py` 与原子写，但回读只给格式/条数，不区分“读到了”与“读全了”，缺字段也不报告；下游示例只有子进程调 CLI，没有可脱离仓库运行的离线消费者。本轮用两份合成样本把旧格式、新产物、覆盖缺口与字段缺口变成可重复回放的验收；消费者与 `readback.py` 同口径地显式输出完整度与缺口，避免“读成功=数据完整”的误判。历史 npm 版本、macOS 与真实数据未验证，故不写入“支持”。

## D-298: 年报跨年回归——六套版式同口径、空年、时区边界（修收藏分桶 tz）、资料缺口（补旧 CSS 告警）、海报隐私与合成素材规则（WF27-26）

**Decision.** 【实测】按 2027 执行包 WF27-26（年报跨年回归；口径：六套版式、空年、时区边界、缺口、海报隐私；验收：总数与口径一致，隐藏姓名的真实 HTML 不作为素材）完成回归与修复，证据归档 `docs/ops/2027-26-annual-report-year-boundary.md`：(1) **六套版式同口径**——jsdom 逐一切换 `rich-letter`/`rich-press`/`rich-orbit`/`rich-atlas`/`rich-ink`/`rich-pop` 对应六主题（见字如面/对话年鉴/夜航电台/时间图谱/浮生小记/快乐切片）：封面 162 条消息、发出 62 / 收到 100 / 活跃 12 天 / 最长连续 7 天在六套下一致；切换不改嵌入统计 JSON 与章节；`overview`/`people` 数字同源；公开样例 `docs/showcase/annual-report-sample.html` 嵌入数据与 `scripts/data/annual_report_sample.json` 逐字段一致、`demo=true`、六主题完整。(2) **空年**——真实空统计（`collect_chat_stats_multi([], …)`：0 条、12 月全 0、`daily=[]`、无首尾/峰值）`integrity.ok=true`（0=0 自洽不误报）；六套主题 × 8 正文章节 + 海报 + 故事逐页无 `NaN`/`undefined`、无虚假缺口告警；旧 CSS HTML 亦不出现 NaN 或虚假告警。(3) **时区边界**——四个跨年/年中时刻在 `+08:00`/`Z`/`-05:00` 下 2026 年分别 4/3/2 条（月度/逐日/首末时间一致）；`--since/--until 2026-01-01` 分别 3/2/1 条；`parse_tz` 支持 `+05:45`/`-03:30`/`Z`/`UTC` 并拒绝 `+24:00`/`+08:60`/`bogus`/`EST`；`parse_day` 按所选时区取日界。**修复**：`_collect_favorites_extension` 原硬编码 `tz=TZ`（+08:00）分桶，现接收 `tz` 并由主流程传入——收藏 `update_time=2026-01-31 23:30 UTC` 在 `+08:00` 落 2 月、在 `Z`/`-05:00` 落 1 月。(4) **资料缺口**——rich 六套封面四类告警（完整性失败/分片未读/会话表查询失败/空内容未计）与海报状态（`合计校验未通过` 或 `仅含部分可读记录`）；**修复**旧 CSS `generate_html` 补齐后两类告警与 rich 同口径；`compute_integrity` 缺 `monthly_activity`/`daily` 且 `total_msgs>0` 如实失败。(5) **海报与 HTML 隐私**——jsdom 捕获 Canvas `fillText`：海报打开默认跟随报告隐私、每次重开重置；隐藏时不绘制真实联系人名（仅「联系人 01/02/03」）；海报独立取消勾选只改海报、不改页面隐私；故事卡隐藏不出现真名；`rich` 隐藏姓名原始 HTML 仍含真实数据（测试固定边界并断言「原始 HTML 仍含数据/请勿直接分享」警示）；旧 CSS 隐藏不写真名。(6) **素材规则**——`docs/ANNUAL_REPORT.md` 写明对外只发合成演示（`demo:true`）或人工核对过的图片，**隐藏姓名的真实 HTML 不作为公开素材**；公开样例守卫检查 `demo=true` 同源。(7) **手机静态检查**——viewport、`@media(max-width:860px)` 单列折叠、顶栏/工具栏换行、章节导航横向滚动、控件 `min-height:36px`、无 CDN；真实手机与海报人工检查留负责人 WF27-27。测试：`test/annual_report_test.py` 新增 `CrossYearRegressionTests` 8 项（共 34 项），`test/annual-report-rich.test.ts` 新增 6 项（共 12 项），`mcp-annual-report.test.ts` 1 项通过。`agentVersion` 保持 1.6.0（未改 Agent 提示词/工具/记忆/编排）；包版本仍 1.40.2，未 push/未发版。**边界**：真实手机/真实浏览器布局与海报人工观感未验证（负责人 WF27-27）；真实微信数据未参与；只支持固定偏移不模拟 DST；旧 CSS 主题未逐套真实浏览器截图。

**Reason.** 【实测】执行包 11 月维护项把「年报跨年回归」列为维护 Agent 任务，验收要求「总数与口径一致，隐藏姓名的真实 HTML 不作为素材」，月度口径要求六套主题回归、空数据、跨时区、资料不完整与隐私显示都验证，且「合成样例的总数与口径一致，所有主题显示同一份统计；缺口清晰可见，海报经过人工检查」。既有的六套版式/空数据/缺口测试分散且未验证跨年时区边界与海报 Canvas 实际绘制文本；检查中发现收藏扩展分桶忽略 `--tz`（与聊天/文章/朋友圈口径不一致）、旧 CSS 模板缺两类缺口告警，均在跨年/缺口验收范围内，故一并修复。自动回归能固定版式同口径、时区边界、缺口可见与 Canvas 文本遮罩；真实手机、海报观感与素材更新属于负责人 WF27-27，未写成已验证。

## D-299: 年度发布演练——三处公开版本一致（1.40.2）、本地 34 提交领先不能同号再发、临时候选 1.41.0-rc.1 的打包/清洁安装/MCP/离线年报/回滚、release.yml 补 optionalDependency 版本校验（WF27-28）

**Decision.** 【实测】按 2027 执行包 WF27-28（年度发布演练；口径：核对三处版本与实际安装，保留回滚；验收：达到版本验收条件再建议负责人发布）完成不推送演练，证据归档 `docs/ops/2027-28-annual-release-drill.md`：(1) **三处公开版本（2027-01-01）**——npm 主包/平台包 `dist-tags.latest=1.40.2` 且 `1.40.2` 版本对象可读；GitHub Release Latest `v1.40.2`（`v1.40.2^{commit}=ac90220=origin/master`）；MCP Registry 共 5 个 active 版本（1.38.0/1.38.1/1.39.0/1.40.1/1.40.2），**按 `isLatest=true` 取最新为 1.40.2**（列表首条是旧版 1.38.0，不能按首条判最新）。(2) **本地版本位**——五处（package.json / package-lock 顶层与 root / server.json version 与 packages[0].version / 平台包 package.json）均为 1.40.2，主包 optionalDependencies 平台版本与 lock root 同一字段亦为 1.40.2；但本地 `HEAD=055e49f` 为 `v1.40.2-34-g055e49f`，领先 origin/master **34 个提交**、CHANGELOG 顶部仍 1.40.2 → **不能按 1.40.2 再发**。(3) **候选演练（仅临时副本，版本号 `1.41.0-rc.1` 不作为版本建议，仓库版本未动）**——从 `git archive HEAD` 用 Python `tarfile` 解出干净候选（1146 文件、118 个表情 PNG 齐全；MSYS tar.exe 会解坏中文文件名），npm ci + build 通过；候选副本一致性 8 项（pkg/lock/lockRoot/server/serverPkg/mainOpt/lockRootOpt/wcdb）与身份（serverName/mcpName/package identifier）一致；分发/打包/发布/平台包/agent 版本守卫 27/27；`npm pack` 主包 636 文件 / 6,499,620 B（unpacked 11,639,177，sha256 `fd0b4260…905c`），平台包 10 文件 / 4,485,258 B（unpacked 14,271,206，sha256 `e93cd525…48c8`），敏感文件名命中 0、118 表情 PNG、examples/downstream 10 文件与 docs/ops 15 文件入包。(4) **实际安装**——空 prefix 安装主包 tarball（109s / 432 packages，rc=0）：`--version`=1.41.0-rc.1、`--help` 含「维护与进阶」、`capabilities` version=1.41.0-rc.1/agentVersion=1.6.0、`check --json` success=true 且依赖就绪；已安装 MCP 入口 legacy 47 工具、`wechat.list_topics` 可调；用已安装包合成样例离线生成年报 115,239 B（`privacy_default:true`、无外链）；候选平台 tarball 单独安装 1s（10 文件含 7 DLL），主包可解析 wcdb_api.dll（1,344,512 B）。(5) **回滚**——同 prefix 装回 `weflow-cli@1.40.2`（61s）：`--version`=1.40.2、agentVersion=1.4.0、`check --json` success=true；主包解析到**嵌套的 1.40.2 平台包**且 DLL 存在；单独装过的**顶层**候选平台包 1.41.0-rc.1 是残留、`npm uninstall -g --prefix <P> weflow-cli-wcdb-win32-x64` 清理后主包仍正常；再装回候选（61s → 1.41.0-rc.1/1.6.0）与再次回滚（60s → 1.40.2）均通过；候选 tarball 保留可重复装回。(6) **流水线加固**——`.github/workflows/release.yml` 版本一致性检查新增 `mainOpt`/`lockRootOpt`（主包 optionalDependencies 平台版本与 lock root 同一字段），`test/release-workflow.test.ts` 新增守卫并断言 `docs/RELEASING.md` 写明年度演练/isLatest/平台包残留清理/发布身份门槛（该文件 12 项）；`docs/RELEASING.md` 新增「年度发布演练（2027-12，WF27-28）」含三处核对、候选步骤、回滚与发布门槛。(7) **发布建议**——技术产物达到演练验收（版本位一致、包干净、清洁安装/MCP/离线体验可用、回滚可逆、守卫通过），但**当前不建议直接 push tag/发布**：`gh secret list` 为空 → `NPM_TOKEN` 未配置（release job 会报错），可信发布 OIDC 未迁移（D-293：需 Node ≥22.14/npm ≥11.5.1/id-token: write/Trusted Publisher；当前 release job Node 22.13；Node 22 退出待 WF27-11），下一版本号与 CHANGELOG 未定稿（建议 1.41.0 minor，Python 3.10 退出须在 notes 明示），本地 34 提交未 push，WF27-27（年报素材/手机/海报人工检查）与 WF27-23（三平台真机复查）等负责人项未完成。全程不 push、不打 tag、不 publish、不写 Registry；`agentVersion` 保持 1.6.0，仓库包版本仍 1.40.2。**边界**：未触发 GitHub Actions/真实 registry 发布；候选号仅临时；仅 Windows 11 + Node v24.24.0 + Python 3.11.9 演练，未做 macOS/Linux 安装回滚；未用真实微信数据。

**Reason.** 【实测】执行包 12 月维护项把「年度发布演练」列为 P0，验收是「核对三处版本与实际安装，保留回滚」「达到版本验收条件再建议负责人发布」，月度口径要求「先完成候选发布和一次离线体验演练」「演示页、视频与实际版本一致」并「记录来源和问题」。本地在 1.40.2 发布后又累积 34 个提交（含 MCP SDK v2/结构化结果/HTTP 双代与 Python 3.10 退出），直接推 tag 会发错版本或失败；MCP Registry 搜索首条为旧版 1.38.0，若不按 `isLatest` 取会把「三处版本」判错；release.yml 的版本一致性未显式核对主包 optionalDependencies 的平台版本（只对平台包自身版本）——这些都在演练中发现并处理。实际安装/回滚还暴露单独安装平台候选包后回滚主包会留下顶层残留，故把清理步骤写入 RELEASING。发布身份（NPM_TOKEN/Trusted Publishing）与版本号/CHANGELOG/负责人验收不属于维护 Agent 可代决事项，故给出门槛与建议而不发布。

## D-300: 退出过期运行时——Node 22 退出、最低支持升到 Node 24.0.0、CI/Release/Docker/安装脚本/文档同步，保留最后验证版本与迁移回退说明（WF27-11）

**Decision.** 【实测】按 2027 执行包 WF27-11（退出过期运行时；口径：同步安装说明、CI、安装脚本、镜像与版本策略；验收：推荐环境均在维护期，旧用户有迁移说明），**经负责人明确指示于 2027-01-01 提前执行**（原计划 2027-04、等 Node 22 EOL 2027-04-30 后），证据归档 `docs/ops/2027-11-node22-exit.md`：(1) **最低支持 Node 24.0.0**——`package.json` `engines.node` 与 `src/services/cliContract.ts` `REQUIRES.node` 从 `>=22.13.0` 升到 **`>=24.0.0`**（Node 24 LTS，维护至 2028-04-30）；Node 26 仍为非阻塞前瞻（维护至 2029-04-30）；推荐环境均在维护期。(2) **CI 退出 Node 22**——`ci.yml` 的 `node` job 改为 Node 24 全量 `npm test`（阻塞、失败/跳过 annotation），删除重复的 `node24` 对照 job；`windows`/`python`/`python311-legacy`/`python313-preview`/`release-consistency`/`linux-write-path`/`macos` 的 `node-version` 全部由 `22.13` 改 `24`；`node26-preview`（Node 26、8 文件子集、`continue-on-error`）保留；CI 不再出现任何 `node-version: '22*'`。(3) **Release / Docker / 安装脚本**——`release.yml` 发布 job `node-version: '24'`（自带 npm 11.x；本机 Node 24.24.0 的 `npm` 为 **11.6.2**，满足 D-293 的 npm Trusted Publishing 运行时前置 Node ≥22.14 + npm ≥11.5.1）；`Dockerfile` → `FROM node:24-bookworm-slim`；`scripts/install.sh`/`install.ps1` 的 Node 判断改 `major>=24`，缺/低版本提示与 Ubuntu NodeSource 提示改 Node 24+；Python 门槛仍 `(3, 11)`。(4) **文档与旧用户迁移**——README/README.en/SETUP（新增「Node 支持范围与 22 退出」表）/UPGRADING（新增「Node 22 → Node 24」迁移与回退）/DOWNSTREAM/MCP/DISTRIBUTION/TESTING/KEY_AND_INIT/llms.txt/PROJECT_STATE/RELEASING 同步；历史演练 `2027-runtime-migration.md` 与 `2027-16-...` 加后续注记。(5) **最后验证版本与回退**——Node **22.13.1**（WF27-02 定向 8 文件 76/76；CI run 53006697231/53092641856 中 Node 22 jobs 全绿）、Node **22.22.1**（Linux Ubuntu 24.04 远端运行 Python 全量/下游回读）；最后支持 Node 22 的发布线是 **`weflow-cli@1.40.2`**（`engines >=22.13.0`；npm/GitHub Release/MCP Registry latest 仍 1.40.2）。回退：临时装回 Node 22.13.1 + `npm i -g weflow-cli@1.40.2`（Node 22 已无安全更新，仅过渡）；迁移：装 Node 24（`nvm install 24`）→ `npm i -g weflow-cli@latest`，命令/配置/数据不变。(6) **测试**——更新 `test/release-workflow.test.ts`（安装脚本/Docker/CI Node 24 断言、去 node24 job 边界）与 `test/python-support-policy.test.ts`（job 循环去 node24）；新增 `test/node-support-policy.test.ts` 6 项钉住 engines/文档/安装脚本/CI/Release/Docker/证据/迁移回退/进度表。**未改**：发布鉴权路径（仍 `NPM_TOKEN`，当前 secret 为空；Trusted Publisher 仍待负责人在 npmjs 配置 + `id-token: write`/去 `NODE_AUTH_TOKEN`）、版本号/CHANGELOG（仍 1.40.2，尚未发下一版）、用户 WIP；未 push tag/未发布。**边界**：未用真实 Node 22 二进制执行安装脚本拒绝（静态 + Node 24 实跑）；未本地 `docker build`；macOS/Linux Node 24 全量待 push 后 CI；Node 26 仍非阻塞前瞻；未用真实微信数据。

**Reason.** 【实测】执行包 4 月维护项把「退出过期运行时」列为 P0，验收「推荐环境均在维护期，旧用户有迁移说明」，计划要求 4 月前公布旧版本退出安排、完成 Node 22 退出并留旧环境最后验证版本说明。1 月计划已建立 Node 24 基线与 26 前瞻、D-293 评估指出发布 job 仍用 Node 22.13（npm 10.x）不满足 Trusted Publishing 的 Node ≥22.14/npm ≥11.5.1 前置；负责人指示直接提前执行 WF27-11。本轮把最低支持统一到 Node 24.0.0、去掉 CI 的 Node 22 与重复 node24 对照（Node 24 全量成为主 job）、把 Release/Docker/安装脚本/文档/契约一次同步，并明确最后验证版本 22.13.1/22.22.1、最后支持发布 1.40.2 与回退步骤；OIDC 运行时前置已满足，但 npmjs Trusted Publisher 配置与发布决定仍属负责人/外部设置，未擅自改鉴权或发布。

## D-301: 2027 负责人/真宿主侧 13 项提前执行——真实证据优先、不伪造真人/预算/渠道结果；当前 23 ✅ / 7 🟡 / 0 ⬜（WF27-04/06/07/10/12/17/19/20/23/25/27/29/30）

**Decision.** 【实测】按负责人 2027-01-01 指示提前执行点名事项：WF27-06 记录 Claude Code 2.1.358 与 Codex CLI 0.180.0 的手动/自动 Skill 选择（两宿主均选中，非交互沙箱内命令执行受限已列边界）；WF27-23 复查 Windows 本机 + 腾讯云 Ubuntu 24.04（Node v24.24.0 构建）并明确 macOS 无真机未验证；WF27-25 在仓库公开复现文章（仅合成材料，README/README.en 链接；外部平台未发）；WF27-27 更新年报合成说明/回仓库入口，无头 Edge 390×844 检查与 Agent 海报目检（保留真机/人类签字边界）；WF27-29 生成 35.08s 年报演示视频（取自实际样例截图+Canvas 海报，未上传）；WF27-10/17/30 以 2027-01-01 数据快照完成 Q1/半年/年度复盘（Q1 放行条件 CI 11/20 未达 18/20，决定不扩大功能试点；给出保留/停止/继续验证清单）；WF27-04/07/12/19/20 完成试用登记/观察表/两个入口空环境实测/工具对照离线契约与实验包/5 人与 6 人任务包及公开案例草稿。当前 tracker **23 ✅ / 7 🟡 / 0 ⬜**（维护 Agent 18/18 ✅）。

**Reason.** 【实测】外部真人试用（0 人）、第 22–28 天回访时间窗（2027-01-23～29）、WF27-12 模型预算（0 次付费调用）、真机/人类海报目检与外部渠道发布（0 次发布）不能由 Agent 代为伪造，因此 WF27-04/07/12/19/20/27/29 保持 🟡 并写明缺口；WF27-06/10/17/23/25/30 记 ✅（快照与边界已声明）。发布仍 1.40.2（未打 tag、未发版），发布前负责人门槛（下一版本号+CHANGELOG、NPM_TOKEN 或 Trusted Publishing、真机/人类签字、真实试用回填）不变。

## D-302: 内置助手交接包「现在」批次落地——双语入口/保存说明、专题预览纠错（agent-v1.6.1）与待办旧值回归（T00–T04/T10）

**Decision.** 【实测】按维护者指示执行 weflow-agent-handoff「现在」批次：T01 应用 01 双语入口与保存范围说明（README/README.en/docs/AGENT）；T03 应用 02 专题预览纠错并 bump **agent-v1.6.1**（文本固定 UTC+08:00、旧条目缺读态按未读、截断注明 `仅展示 N/M 条`、空态不推断近期新增、list_topics/get_topic 工具描述同步，新增 2 项回归）；T04 把 rescan 的待办旧值与来源缺口锁为 `topic_space_test.py` 2 项正式夹具（无产品代码改动）；T00/T10 完成基线/探针与不收费内部演练记录（`docs/ops/2027-01-02-agent-handoff-*.md`）。不改「不要记」运行语义（T02 待评审），不实现 T05–T09/T11/T12，不扩工具面/新服务，不发布。
**Reason.** 【实测】02 补丁修正跨日时区误显（原 `2025-12-31 16:05` → `2026-01-01 00:05 UTC+08:00`）、无未读误述与旧读态不一致，探针与交接包 `after.json` 全等；定向 97 文件 1042 项（1041 pass / 1 skip）与全量 Node/Python 通过（唯一 `daemon-ipc` EPERM 为 Windows 环境既有），结构化 `weflow-topic/v1` 未改。兼容风险在文本输出与旧 `read=null` 行为，回退按提交 `git revert`（T04→T03→T01→文档）。T02 明确拒绝扩展与 T11 受限专题试点仍待维护者评审，批准前不自动上新功能或宣称试验通过。

## D-303: 内置助手第三批——面板本机专题只读预览接口、字段投影与草稿交接（直连路线，Agent 仍 1.6.1）

**Decision.** 【实测】按维护者提供的 `weflow-agent-phase3` 交接包，在基于 `f144256` 的独立分支 `review/weflow-agent-phase3` 上走**直连路线**，2027-01-02 快进合入 `master` 并推送（`533cceb`、`9fa0d01`、`3fce2ee`；**未发版**），只应用 `patches/01-topic-api.patch` 与 `patches/02-topic-panel.patch`（13 文件 +657/−3）：新增 `POST /api/local/topics` 与 `src/panel/topicPreview.ts` 只读投影；面板本机模式新增“专题”入口（列表/搜索/全部未读/空态/零未读/截断 100 提示/来源与待核提示/草稿保护/仅空草稿且模型就绪可填入提问框）。接口仅接受本机凭据 + Host/Origin + `X-Weflow-Target: local` + `application/json`；参数只接受 `{}` 或 `{id,unread}`，ID 必须与后端结果一致；响应只经白名单字段投影（不含 ref/why/key/路径/联系人/底层错误）；并发上限 2；不调用模型/记忆桶/远程，不扫描、不传 `--new`、不消费未读；无持久化格式与存储迁移。未应用 `optional/phase2`，也不含本地第二批 T02/T05；Agent 版本保持 **1.6.1**（本批不改 Agent 行为）。

**Reason.** 【实测】公开 `f144256` 尚未合入第二批常规 01–04，按 `IMPLEMENT.md` 选直连路线；`checks/preflight.py` 结果与包内 `results/direct-trees.json` 一致（initial_tree `fc8ace1…` → `ca417cfe…` → `e3c2448…`，match=true），两份补丁无冲突。构建通过；定向 260/260（含 `panel-server` 35/35、`panel-topic-preview` 4/4），`test:focus -- panel` 249/249；全量 Node 1947（1935 pass / 1 既有 `daemon-ipc` Windows 临时目录 EPERM / 11 skip）、全量 Python 2215 OK（skipped=5）。Chromium 回放因本机缺 Python Playwright，改用本机已有 Node Playwright 1.63 + 本地 Chromium 等价移植 `preview_ui.py`/`browser.py`，结果与包内 `offline.json`、`direct-no-model.json`、`p3vis-direct.json` 逐字段一致：6 份合成专题 SHA 前后不变、预览请求 12/14 次且无额外请求/页面错误、隐藏聊天后 4→3 且响应不含隐藏聊天、预览未触发问答/扫描/读态变化/远程转发。未做真实 Electron/平台缩放（QA 22）、真实服务重启与连续撤权（QA 23）及组合路线（QA 05/06）。回退：`git revert 9fa0d01` 后 `git revert 533cceb` 并重建，不改业务数据；已推送未发版。push 后 CI：代码 head `3fce2ee` 首轮 run `53253279886` 为 8/9，`node` job 因本决策/报告误引未合入批次决定号被 `decision-refs` 拦截；文档修复 `fdc48aa` 重推后 run `53254052211`（head `fdc48aa`）**9/9 jobs 全绿**。若之后与本地第二批分支合并，其决策条目编号与本条相撞，需按合入顺序重编号。详见 [第三批交付记录](./ops/2027-01-02-panel-topics-phase3-report.md)。

## D-304: 可靠性审核修复——失败不毁旧成果、导出可用、缺片不推进游标、专题/同步边界（Agent 1.6.2）

**Decision.** 【实测】按独立审核 `weflow-review.md`（针对 `ee36423`；16 项独立复核中 2 项对照通过、14 项待修）的合理项完成修复，分支 `fix/reliability-review` 基于 `ee36423`，合入 `master` 并推送，未发版（Agent 1.6.1→**1.6.2** patch，包版本仍 1.40.2）：① 失败不毁旧成果：空日期只有显式 HTML 才写空日期页（`--media`/md 空日期失败退出且不落盘）；`scripts/fav_server.py` 的笔记/收藏改为锁内读改写+原子替换，损坏状态文件保留并报失败（不再当空数据覆盖），并发保存不丢更新。② 导出可用：分页 HTML ZIP 纳入本次全部分页与同名媒体报告（`ExportResult.files` 新增、`path` 仍首文件）；JSONL 单独 `--retry-media` 只补已有行、不追加/不新建，有检查点时先校验 sha 再同步更新 `fileSha256`；同名显示名的不同会话导出用 `.weflow-export-owners.json`（只存前缀→会话短标识哈希，不入 ZIP）在冲突时追加 `<显示名>_<sha1(talker)[:10]>`，旧无归属文件保守不覆盖；`readback.py` 识别该隐藏记录。③ 缺片：`new-messages`/MCP 保留 `shards`/`truncatedEarly`；已知缺片、提前截断或分片报告不完整时整轮抛 `READ_INCOMPLETE`（CLI `NEW_MESSAGES_INCOMPLETE`）不交付并保留原游标；无分片报告的后端仍交付但标 `coverage.shardReport:"unavailable"`+`warnings:["SHARD_REPORT_UNAVAILABLE"]`；`sync verify` 新增 `read-ok` 与 `recorded-shards-readable`（对照状态里曾读到的分片：消失/读不出/行数变少→失败且 `coverage:"unverified"`，只读；恢复后通过）；`export-batch --all` 改用 `listSessionsDetailed`，读取失败 `READ_FAILED` 非零退出，真实空列表仍成功、`--max` 保留。④ 顺手修：`topic show --new` 文本与 JSON `index` 用完整可见列表序号，与 `dismiss` 对齐（TS `printTopic` 用 `index`）；文章 key 优先稳定链接、无链接退回来源+标题并兼容旧标题哈希（旧 key 记录的链接不同则不吞并）；待办 `when` 兼容 `created_at`（UTC+8）与 `createdAt`；`runSync`/`sync verify` 用 `messageTimeBounds` 循环求极值（同类 `evidenceService`/`qchatImport` 亦改循环）；`md --date` 保留给 Python（单条+批量），`export-batch`/单条 `--zip` 目录从实际产物路径推导；`resolveSince` 支持 `30m` 分钟精确时长并同步错误提示/工具描述。

**Reason.** 【实测】审核在合成数据上复现的 14 项均落地并有回归：全量 Python **2236 tests OK（skipped=5）**；全量 Node 1962 项（1949 pass / 1 既有 Windows `daemon-ipc` 临时目录 EPERM / 11 skip；文档提交前 `decision-refs` 因 `D-304` 尚未写入另计 1 项，写入后通过）；端到端 `read-coverage-cli.test.ts` **11/11**（真实合成 SQLCipher 库：210 条分页 ZIP 三页合计 210 行且旧页不进包、`md --date` 单条/批量成功、`export-batch` 坏库 `READ_FAILED`/真实空列表成功/`--max`、`sync verify` 中间分片消失→失败且 `unverified`→恢复通过、`new-messages` 缺片不交付→恢复 4 条全在、空日期 `--media` 旧页逐字节不变）；live MCP 缺片→报可重试错误、恢复后同 `since` 4 条、传回游标 0 条；150,000 条 `runSync` 无栈溢出；笔记 24 线程/收藏 16 线程并发无丢更新；真实两套合成库同名会话 HTML/Markdown 不互相覆盖；专题同日 3 篇同题不同链接全收录、旧 key 兼容、`show --new` 序号与 `dismiss` 一致、`created_at` 解析正确。squash 前代码 head `a2a9e0b` 的 CI run `53275993692` 与文档回填 head `ecc713c` 的 run `53276461264` 均 **9/9 jobs 全绿**（node 全量 npm test、windows、python、python311-legacy、python313-preview、node26-preview、release-consistency、linux-write-path、macos）；随后本批按维护者指示 squash 为唯一提交并 `--force-with-lease` 推送，squash 前对象见备份 tag `backup-before-rebase-20270102-ecc713c`，squash 后同一文件树的 CI 见最新 master run。未验证真实微信/模型/邮件/Electron/macOS/Linux 本机（交由 CI）；附件 `weflow-checks.py` 未随本次消息提供，按报告描述自建复现。回退：`git revert` 本批唯一提交即可，无数据迁移（squash 前 3 笔在备份 tag `backup-before-rebase-20270102-ecc713c` 可查）；输出目录隐藏归属文件可删（回到旧同名覆盖行为）。若后续合入 `optional/phase2`（其首份补丁同为 Agent 1.6.2）或本地第二批分支（D-303/D-304 同号），需重编号/对齐版本。详见 [可靠性审核修复交付记录](./ops/2027-01-02-reliability-review-fixes-report.md)。

## D-305: 第九期行动包·MCP 首次接入——默认启动改用本机 weflow-cli、内置工具清单去重、五客户端配置与合成验证（Agent 仍 1.6.2）

**Decision.** 【实测】按维护者提供的 `weflow-growth-20270103` 行动包（基线 `0ab49a0`），在独立分支 `review/mcp-first-use-0103` 走**推荐主线路线**，按顺序提交两份补丁并整理为两笔提交（含交付记录共 19 文件 +475/−61，其中补丁 16 文件 +380/−61；已按负责人授权快进合入 `master` 并推送 `0ab49a0..4419695`；**未发布、未打标签、未改外部目录、未联系第三方**；两补丁后源码树 `3a9ba74…` 与包内期望一致）：① `10bab3f` `fix(mcp): use installed CLI and match built-in tool names`：`mcp-config` 默认项由 `npx -y weflow-mcp` 改为 `weflow-cli mcp`（不再让 npx 按同名 npm 包解析；`--source` 保留 `npx tsx mcp-server/index.ts` + `${workspaceFolder}`；`--json-result` 仅输出 JSON/写入结果；写文件仍先 `--dry-run` 再 `--yes`，整体覆盖不合并，提示保留已有服务器与 env）；内置工具清单移除与 `MCP_TOOL_DEFS` 重叠的 6 个人工行（`get_stats` 原本已去重），展示 47 行与实时 47 个唯一工具一致；同步 `docs/MCP.md`、`docs/llms.txt`、分发/配置测试。② `4419695` `docs(mcp): verify the first call and document five clients`（含 02 补丁、交付记录、本决策与 PROJECT_STATE）：双语 README 首屏/接入区、五客户端指南 `docs/MCP-CLIENTS.md`、验证说明 `docs/MCP-VERIFY.md`、`examples/verify-mcp.mjs`（纯合成：stdio 实际握手 2025-06-18、`tools/list` 47 唯一、日报缺口文本、未读专题预览不消费且文件不变、结构化 `status/hasSourceGap/returned=1`）、CI `node` job 新增 `node examples/verify-mcp.mjs` 步骤、`package.json`/`server.json` 描述更新、`docs/AGENT.md`/`docs/COMMANDS.md`/`docs/MCP.md`/`docs/llms.txt` 同步。版本字段保持 **1.40.2**、Agent 版本保持 **1.6.2**（无 Agent 行为变更）；**未执行备用回补线**（1.40.2 只取 01），不并行两种发布方案。

**Reason.** 【实测】包 `SHA256SUMS` 29/29 通过；`checks/verify-patches.py --current` 在本机 Windows 中文路径下因 `GIT_ALTERNATE_OBJECT_DIRECTORIES` 编码报错，改用等价临时索引校验（`GIT_INDEX_FILE` 临时索引 `read-tree HEAD` → 依次 `git apply --cached --whitespace=error` 01、02 → `write-tree` = `3a9ba74…` 与期望一致），两补丁 `git apply --check` 无冲突、无需移植。01 后构建通过、`distribution-manifest`/`config-cli`/`json-error-surface` **46/46**；`mcp-config --json-result` 输出 `weflow-cli mcp`，`--source` 保留，`--dry-run`/`--yes` 写入行为符合，人工清单 47 行无重复。02 后 `examples/verify-mcp.mjs` 在源码树与解包安装均通过；`check_readme_commands.py` 正对照 17/17、命令面 440 条 0 处不符；`distribution-manifest`/`readme-counts`/`python-support-policy`/`node-support-policy` **26/26**。打包与隔离安装：`npm pack --ignore-scripts` 得 **668 文件**、6,738,838 B（包内记录 6,738,805 B，差 33 B 为归档元数据/时间差，文件数一致）；空 prefix `npm install --ignore-scripts`（437 包）后 `checks/check-entry.py`（Windows 直接模式 `node cli.cjs`）**rc=0**：47 行 / 47 工具集合一致且无重复、两项 `outputSchema`、`protocol=2025-06-18`、`textGapWarning`/`unreadPreviewOnly`/`structuredChecked`/`hasSourceGap`/`unreadReturned=1`/`topicFileUnchanged` 均符合，`generatedCommandMatches=true`；`--catalog` 47 项、47 唯一名。全量：`npm run test:full` 的 Node 阶段 1964 项（1952 pass / **1 既有** `daemon-ipc.test.ts:300` Windows 临时目录 EPERM / 11 skip，脚本因该既有失败未续跑 Python），单独全量 Python **2236 tests OK（skipped=5）**。推送后 GitHub Actions run **`53327302031`**（head `4419695`）**9/9 jobs 全绿**：`node` job 新增的 `MCP stdio · list tools and verify synthetic digest and unread preview`（`node examples/verify-mcp.mjs`）步骤 **success**、随后全量 `npm test` 成功；`node26-preview`、`windows`、`python`、`python311-legacy`、`python313-preview`、`release-consistency`、`linux-write-path`、`macos` 全绿。未做/未验：POSIX `--via-path`（脚本仅支持 POSIX）、真实 Windows/macOS/Linux 图形宿主与 CLI 宿主接入、纯净机全安装计时、会话过滤完整矩阵逐入口记录、远端发布与真实发布包重跑；新增 CI 步骤现已在 run `53327302031` 成功（基线 run `53282323797` 9/9 为补丁前记录；本地全量与 GitHub CI 分开陈述）。回退（已推送后按新回退提交、不改写公开历史）：先 `git revert 4419695` 再 `git revert 10bab3f`（02 依赖 01），无数据迁移；用户端仅替换 `weflow` 条目的启动字段、保留其他服务器与 env，不建议回到可能按同名包解析的 `npx weflow-mcp`。待负责人决定：版本（1.40.3 或 1.41.0）、发布/打标签授权、是否做 1.40.2 回补线（推送已按负责人授权完成）。详见 [第九期 MCP 首用交付记录](./ops/2027-01-03-mcp-first-use-report.md)。
