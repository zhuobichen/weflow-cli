# weflow-cli 项目结构版本记录

本文件记录**目录结构的版本快照**。每次做"文件/目录大变更"（移动、重命名、新增顶层目录、收口根目录、改分层约定）时：

1. 先把**变更前**的结构快照追加到本文（标 `layout-vN`，含日期与变更摘要）；
2. 明确了版本号规则（见下），变更提交信息里带上 `layout-vN`；
3. 不要删除历史快照——它是回滚与理解"为什么文件在这里"的依据。

## 版本号规则

- 格式：`layout-vN`（N 递增整数，从 1 开始）。
- **何时 +1**：任何影响"文件在哪一层/叫什么/如何分层"的变更——新增或删除顶层目录、移动文件跨目录、重命名模块目录、改变分层约定、收口根目录。
- **何时不变**：只在某目录内新增/修改普通文件（加一个工具、加一个测试、改文档内容），不算结构变更。
- 版本号写进：本文的快照标题、变更提交信息、必要时 `ARCHITECTURE.md` 的相应段落。

---

## layout-v1 — 2026-11-27（基线：变更前的旧结构）

> 这是本项目第一次记录目录结构。**变更摘要**：此前无版本记录；本次建立制度并做首次整理
> （清理测试临时目录 `weflow-ro-*`、`sns_probe.db` 等；不改变任何 git 跟踪文件的位置）。

### 顶层（git 跟踪的正式文件）

```
AGENTS.md                 仓库规则（Working Rules / Verification / Documentation Protocol）
ARCHITECTURE.md           模块边界与数据流
CHANGELOG.md              用户可见发布说明
CLAUDE.md                 快速维护入口
CONTRIBUTING.md
IMPLEMENTATION_PLAN.md    早期规划文档（历史）
LICENSE
OPERATIONS.md             操作与排障
README.md / README.en.md  门户
SECURITY.md
cli.cjs                   npm bin 入口（转发到 dist）
package.json / package-lock.json
tsconfig.json
requirements*.txt         Python 依赖（3 份）
logo.png / weflow-cli图标.png / weflow-cli架构图.png   资源
plan.md                   早期规划文档（历史）
```

### 顶层目录

```
bin/            CLI 命令定义与接线（weflow-cli.ts）
src/            TypeScript 源码
  core/         数据库、密钥、原生库、微信客户端集成
  services/     配置、聊天、导出、助手、隐私、白名单、消息工作流
  panel/        本机面板（守护进程 UI、球/气泡）
  utils/        日期区间、文本、路径等纯函数
  types.ts / lz4.d.ts
scripts/        Python 工作流（NT 数据库、日报、知识处理、报告、搜索/RAG、评测）
mcp-server/     stdio MCP server
test/           Node 内置回归测试（143 个 .test.ts 平铺；另有 Python *_test.py）
                ※ 2026-11-27 加 agent-version.test.ts 后为 144（此快照保留当时数值）
docs/           文档（AGENT.md / DECISIONS.md / PROJECT_STATE.md / LINUX.md / ...）
deploy/         CI/部署
examples/       示例
resources/      资源
dist/           TypeScript 编译产物（gitignore）
models/         本地模型（gitignore）
output/         运行产物：biz-daily / article-notes / chat-notes / wechat-vault(Wiki+Sources) / .semantic_index 等（gitignore）
logs/           日志（gitignore）
```

### git 忽略但重要的运行目录

```
output/wechat-vault/Wiki/Concepts/   wiki 概念页 ~48k
output/wechat-vault/Sources/         原文存档（文章/聊天两条线）
output/article-notes/                知识卡 ~18k
output/.semantic_index/              RAG 向量+BM25 混合索引
output/biz-daily/                    公众号日报归档
```

### 已知临时产物（gitignore 覆盖，运行时产生）

```
weflow-ro/          只读副本测试夹具（test/readonly_copy_cache_test.py 用）
weflow-ro-*/        测试在系统临时目录不可写时回退到 cwd 建的只读副本（进程退出不删）
tmp_* / tmp[0-9a-z_]*/  测试临时目录
output/.cache/ 等  各类缓存
```

### 当时对照的行业建议（触发本次整理的 4 条）

1. GEOFlow 项目结构：根只放入口、CLI 收口 `bin/`、数据/日志/文档各归其位——临时目录已清、正式文件未动。
2. larkcli 的 AGENTS.md：stdout 只放数据、stderr 放其它；路径校验；错误消息 AI 可解析——抽样 3 个 `--json` 命令输出均为纯 JSON，已符合。
3. survivalgan 的 .gitignore：数据/产物排除 + `.keep` 保目录——本项目用时 `mkdirSync(recursive)` 创建，不依赖预存目录，已符合。
4. Python src layout：core/services/utils 职责 + tests 镜像——本项目是 TypeScript，`src/core|services|utils` 已分层；tests 平铺 `test/`（移动风险大于收益，暂不变）。

---

## layout-v2 — 2026-12-04（变更前快照：bin 单文件 + 助手工具单文件）

> **变更摘要**：按 `output/review/CODE-DIRECTION-20261204.md` 的方向 1/3/4/5 施工，
> 新增三个分层目录/文件族：`bin/commands/`（按域拆命令）、`src/services/assistantTool*.ts`
> （按工具组拆 god-file）、`src/types/pythonOutputs.ts`（Python 输出的 TS 契约），
> 以及 Python 侧共享信封 `scripts/_cli.py`。**旧文件都还在**，只是内容被搬出去一部分。

### 变更前（本快照要记住的样子）

```
bin/
  weflow-cli.ts            10,528 行、157 个命令，全部注册与实现都在这一个文件里
  weflow-cli-electron.cjs  Electron 入口
src/
  services/assistantTools.ts   3,257 行：TOOL_DEFS（40 个工具声明）+ executeTool（40 个 case）
                               + 概念页/文本/抓取等 helper，全在一处
  services/assistantToolArgs.ts  （已存在：参数校验）
  types.ts                       仅 12 个 interface/type；Python 脚本的输出形状没有类型契约
scripts/
  （82 个脚本各自 print(json.dumps(...))、各自 sys.exit；无共享信封模块）
```

### 变更后

```
bin/
  weflow-cli.ts            10,060 行（命令注册 + 未拆的域）
  cliHelpers.ts            共享层：参数校验三件套 + runPythonCli/runPythonCliJson + 失败信息
  commands/cache.ts        cache 域（registerCacheCommands）
  commands/insights.ts     insights 域：bonds/today/network/promises/ask/leads/media/replay/timeline
src/
  types/pythonOutputs.ts   Python 输出的 TS 契约（17 个 interface）
  services/assistantTools.ts     2,053 行：executeTool + 可用性判断
  services/assistantToolDefs.ts  TOOL_DEFS 声明表 + ToolDef 类型
  services/assistantToolText.ts  文本/HTML/抓取簇（含 SSRF 边界 isSafeUrl）
  services/assistantToolWiki.ts  知识库/概念簇（两条线目录解析、概念子图与邻居）
  services/assistantToolSkills.ts 技能组实现（list/read/check skills）
scripts/
  _cli.py                  共享 JSON 信封：ok / fail / emit / is_json_mode（44 个脚本已采用）
```

### 拆分时的两条硬规矩（守卫钉着）

1. **搬实现不搬登记**：`HANDLED_TOOL_NAMES.add(...)` 仍留在 `executeTool` 的 case 里，
   注册表守卫（声明↔实现双向一致）才继续有效。
2. **守卫跟着搬家**：命令分文件后，所有"扫源码"的守卫都要把扫描范围扩到
   `bin/commands/*.ts`（以及实现被委托出去的分域文件）：
   `architecture-counts`（`.command(` 计数）、`json-surface`（叶子命令必须有 `--json`）、
   `tool-param-consistency`（参数读取扫描）、`python_bridge_drift`（已迁移命令必须走桥接）。
   判据一条都没放松，只是扫描范围跟上；漏一条的表现是"搬完就红"，而不是"搬完就静默失效"
   —— 后者才是真危险，所以每条守卫都要带正对照（`cli_envelope_test` 里的做法）。
   `sync_architecture_counts.py` 与计数测试**必须同口径**，否则两边各自"对"、合起来在骗人。

---

## layout-v3 — 2026-12-31（变更前快照：WCDB 原生库随主包 resources/）

> **变更摘要**：WP3 npm 发布包瘦身（D-280）。新增顶层 `packages/`（平台包目录，**不用** npm workspaces：workspace 链接会让非 Windows 的 `npm ci` 报 EBADPLATFORM），
> 把 `resources/wcdb/win32/x64/*.dll` 移到 `packages/wcdb-win32-x64/resources/wcdb/win32/x64/`，
> 作为可选平台包 `weflow-cli-wcdb-win32-x64`（`os: ["win32"]`、`cpu: ["x64"]`，由主包
> `optionalDependencies` 携带）单独发布；主包不再带 `resources/wcdb`。同时收紧主包 `package.json`
> 的 `files`：去掉 `src/`、`bin/`、`mcp-server/` 源码、宽泛的 `resources/` 与 `docs/*.md`/图片，
> 以及 `dist/` 的 `.d.ts`/`.map`；开发用长文（DECISIONS/TESTING/RELEASING/ROADMAP/ARCHIVE 等）
> 与 `logo.png` 不再进 npm 包，仅仓库保留。

### 变更前（本快照要记住的样子）

```
resources/
  wcdb/win32/x64/        WCDB.dll / wcdb_api.dll / SDL2.dll / msvcp140*.dll / vcruntime140*.dll（约 14 MB）
  js/ key/ panel/ wechat-emoji/
package.json files: cli.cjs, mcp-entry.mjs, dist/, scripts/**(py,c,ps1,cmd,vbs,sh), scripts/data/,
  mcp-server/, bin/, src/, resources/, examples/, docs/images/, docs/assets/, docs/*.md, logo.png,
  README.md, OPERATIONS.md, ARCHITECTURE.md, CONTRIBUTING.md, SECURITY.md, CHANGELOG.md,
  requirements*.txt, LICENSE, deploy/**/*, server.json, docs/llms.txt, skills/
顶层目录：bin/ src/ scripts/ mcp-server/ test/ docs/ deploy/ examples/ resources/ （无 packages/）
```

### 变更后

```
packages/
  wcdb-win32-x64/       可选平台包 weflow-cli-wcdb-win32-x64（与主包同版本、随 release.yml 发布）
                        ※ 首次发布前由 scoped 名 `@weflow-cli/wcdb-win32-x64` 改为当前无 scope 名：
                          当前 npm 账号（ribiaosu，`weflow-cli` 的 owner）不是 npm org `weflow-cli` 成员，scoped 包发不出去。
    package.json        os: ["win32"], cpu: ["x64"], files: resources/wcdb/**
    LICENSE / README.md
    resources/wcdb/win32/x64/*.dll
resources/              仅 js/ key/ panel/ wechat-emoji/（主包运行时资源；wcdb/ 已移出）
package.json: files 去掉 src/ bin/ mcp-server/ 宽泛 resources/ docs/*.md 大图 dist .d.ts/.map logo.png；
  workspaces: ["packages/*"]；optionalDependencies 增 weflow-cli-wcdb-win32-x64: 1.40.0
src/core/wcdbCore.ts getDllPath(): WCDB_DLL_PATH > WCDB_RESOURCES_PATH > 主包 resources >
  weflow-cli-wcdb-win32-x64/resources > cwd/resources（旧布局回退保留）
```

---

## layout-v4 — 2026-12-31（变更前快照：CLI 巨石入口 + 单类 WCDB/助手 + 单文件 _utils）

> **变更摘要**：WP4 结构治理（D-281）。`bin/weflow-cli.ts` 7,851 行/83 处内联 `.command(` 按原顺序迁入
> `bin/commands/` 新域文件（共 57 个域文件），入口只留 218 行（实例初始化/注册/全局格式/解析兜底）；
> 跨域 helper 到 `bin/cliRuntime.ts`、交互菜单到 `bin/cliMenu.ts`。`src/core/wcdbCore.ts` 4,588 行单类按层拆为
> `wcdbBinding.ts` / `wcdbQuery.ts` / `wcdbMedia.ts` / `wcdbCompat.ts` + 15 行门面 `wcdbCore.ts`。
> `src/services/assistantService.ts` 2,161 行单类拆为 `assistantContext.ts` / `assistantLoop.ts` / `assistantService.ts`。
> `scripts/_utils.py` 1,570 行拆出 `scripts/common/{formatting,paths,io_atomic}.py` 并以 re-export 保留兼容。
> 重型 Python 脚本（export_chat_html / nt_decrypt / biz_daily / semantic_search / generate_html）暂留原路径。

### 变更前

```
bin/
  weflow-cli.ts            7,851 行，83 处内联 .command(，命令与 helper/菜单混在一起
  cliHelpers.ts / cliShared.ts / menuPlan.ts / nextHints.ts / outputReceipts.ts / pipelinePlan.ts
  commands/                33 个域文件（cache/insights/...）
src/core/
  wcdbCore.ts              4,588 行，单类 WcdbCore（字段 + 251 个成员）
src/services/
  assistantService.ts      2,161 行，单类 AssistantService（73 个成员）
scripts/
  _utils.py                1,570 行单文件（配置/引擎/概念路径/格式化/frontmatter）
  *.py                     129 个平铺工作流
```

### 变更后

```
bin/
  weflow-cli.ts            218 行：import/installPromptCancelGuard/program 初始化 → 按原顺序注册 57 个域 → 全局处理
  cliErrorSurface.ts       机器模式(--json)进程级 JSON 错误兜底（WP5，必须是入口第一个 import）
  cliRuntime.ts            跨域 helper（resolveAiKey / 管线临时文件 / runConfirmedPythonMutation / tryReadWeFlowKey /
                           scanKeysViaMemory / applyScannedKeys / runPythonCmd / runPython / CLI_VERSION）
  cliMenu.ts               交互菜单（showInteractiveMenu(program) / runMenuArgv / formatMenuDate）
  commands/                57 个域文件（原 33 + 新 capabilities/init/config/export_batch/evidence/dbkey/blacklist/
                           sns/report/knowledge/reports/weread/search/annual/decide/wiki_more/notes/todos/daily/
                           assistant/panel/search_messages/mcp/check）
src/core/
  wcdbCore.ts              15 行门面：export class WcdbCore extends WcdbCompat
  wcdbBinding.ts  (1,481)  wcdbQuery.ts (1,254)  wcdbMedia.ts (1,417)  wcdbCompat.ts (500)
src/services/
  assistantContext.ts (772)  assistantLoop.ts (545)  assistantService.ts (979，re-export 公共类型/函数)
scripts/
  _utils.py                1,085 行兼容层（re-export scripts/common/*），配置/密钥/引擎等仍在此
  common/__init__.py · formatting.py (183) · paths.py (273) · io_atomic.py (81)
```

---

## layout-v5 — 2026-12-31（变更前快照：重型 Python 脚本平铺在 scripts/ 顶层）

> **变更摘要**：WP4 收尾（D-285）。按领域建立 `scripts/daily/`、`scripts/search/`、`scripts/export/`，
> 把 4 个 >2,000 行的重型脚本移入：`generate_html.py`、`biz_daily.py` → `daily/`；`semantic_search.py` → `search/`；
> `export_chat_html.py` → `export/`。原路径（`scripts/*.py`）保留**薄转发壳**：`python scripts/X.py …` 直接执行实现，
> `import X` / `from X import …` 返回实现模块本身（`sys.modules[__name__]` 别名），monkeypatch 与外部脚本不破。
> `nt_decrypt.py` **留在顶层**：它是 `VENDORED_SCRIPTS` 钉住的下游拷贝入口，迁走会让 vendored 拷贝集超过 10 个文件
> （`test/vendored_scripts_test.py` 的上限），不符合「超过 10 个就该改推荐子进程」的约定。
> `scripts/db/`、`scripts/wiki/`、`scripts/eval/` 本轮未创建；后续有 >2,000 行脚本迁入时再建。

### 变更前（本快照要记住的样子）

```
scripts/
  _utils.py                1,085 行兼容层（re-export scripts/common/*）
  common/                  __init__.py · formatting.py · paths.py · io_atomic.py
  export_chat_html.py      3,291 行
  nt_decrypt.py            2,911 行（同时是 vendored 下游入口）
  biz_daily.py             2,578 行
  semantic_search.py       2,253 行
  generate_html.py         2,163 行
  bench-startup.py         同机启动基准（D-284）
  *.py                     其余平铺工作流（顶层共 130 个 .py）
```

### 变更后

```
scripts/
  _utils.py                1,085 行兼容层（re-export scripts/common/*）
  common/                  __init__.py · formatting.py · paths.py · io_atomic.py
  export/
    export_chat_html.py    实现（原 scripts/export_chat_html.py 内容；SCRIPTS_DIR/emoji 路径按新层级修正）
  daily/
    biz_daily.py           实现（原 scripts/biz_daily.py；SCRIPT_DIR 改为向上三级 = 仓库根）
    generate_html.py       实现（原 scripts/generate_html.py；SCRIPTS_DIR 改为 scripts/，PROJECT_ROOT 仍为仓库根）
  search/
    semantic_search.py     实现（原 scripts/semantic_search.py；sys.path 插入 scripts/）
  export_chat_html.py      薄转发壳 → export/export_chat_html.py
  biz_daily.py             薄转发壳 → daily/biz_daily.py
  generate_html.py         薄转发壳 → daily/generate_html.py
  semantic_search.py       薄转发壳 → search/semantic_search.py
  nt_decrypt.py            仍在顶层（vendored 契约：拷贝集 ≤10 文件）
  bench-startup.py         同机启动基准（D-284）
  *.py                     其余平铺工作流（顶层 .py 数不变：移动脚本在原路径都有壳）
```

跨文件约定：CLI/文档/外部脚本继续引用原路径（壳）；测试的 `spec_from_file_location` 改指实现路径
（`scripts/<domain>/<name>.py`）；`import <name>` 仍可用（返回实现模块）。扫描 `scripts/` 源码的守卫
（依赖声明、缺 import、`from __future__`、stdout 编码、静默 except、config 键、`_cli` 信封、bizKey、
只读连接、默认主题兜底、TOPIC_ORDER 副本）全部改为递归 `scripts/**/*.py`，`scripts/project_graph.py`
的 Python 扫描也纳入领域子包（同名实现取代顶层壳成为节点）。
