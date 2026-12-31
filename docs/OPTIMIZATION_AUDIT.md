# weflow-cli 优化审计（2026-12-03）

> 基线：1.26.0（`a414ca3`；审计在 1.24.4/`dd8960e` 上做，提交前已对 1.26.0 复核全部引用行号）。
> 状态：**OPT-1/2 已施工、OPT-3 已实测（2026-12-04）**；OPT-4 结论维持"不建议动"。
> 施工记录见文末，证据（测试/实测）随提交。
> 方法：渐进式披露（先索引、按引用定位、只读命中处），不是 6.7 万行逐行通读。
> 纪律：沿用 [TESTING.md](TESTING.md) 的 T1/T2/T3 分档与"先量再决定"（D-091 的做法）；
> 每项给验收标准，施工时按 [NEXT_ACTIONS.md](archive/NEXT_ACTIONS.md) 的交付清单留证据。

## 覆盖范围（诚实声明）

- **已读热点**：`scripts/semantic_search.py`（搜索热路径）、`scripts/nt_decrypt.py`（只读缓存）、
  密钥派生各实现、`bin/weflow-cli.ts` 结构、`docs/archive/NEXT_ACTIONS.md` / `docs/DECISIONS.md` 相关条目。
- **只看结构未深审**：`src/services/assistantTools.ts`（179KB）、`src/core/wcdbCore.ts`（192KB）、
  `src/services/assistantService.ts`（117KB）、`scripts/export_chat_html.py`（143KB）。
  这些是下一轮深审候选，本文不对它们下结论。
- **一个澄清**：全库 grep 到的 226 处 "TODO" 几乎全是 `todos` 命令（待办功能）的误匹配；
  精确匹配大写注释标记为 **0 处**。本仓库用 DECISIONS.md 记取舍，不写 TODO 注释——
  优化点只能靠读结构与实测找，没有现成标记可挖。

## 汇总

| 编号 | 严重度 | 问题 | 证据状态 | 建议 |
| --- | --- | --- | --- | --- |
| OPT-1 | P1 | 库密钥派生公式重复 4–6 份（含 1.24.4 新加的一份） | 代码可证 | 统一走 `nt_common` |
| OPT-2 | P1 | 只读缓存清理"每进程懒扫一次"，长驻进程过期副本不回收（#14 残留） | 代码可证 | 间隔重扫 / 长驻定时 sweep |
| OPT-3 | P2 | 搜索全量读 `vectors.npy` 无 mmap；旧文档记 ~20s/次 | **已实测**：全读 18ms、mmap ~0、整条 0.032s（非 load 造成） | 不改默认；先量 embedding 段 |
| OPT-4 | — | `bin/weflow-cli.ts` 单文件 10,380 行 / 156 命令 | 已查，**不建议动** | 维持渐进抽取（D-091 语境） |

---

## OPT-1 · 库密钥派生公式重复（P1，可维护性）

**证据**（同一套 `PBKDF2-HMAC-SHA512 / 256000 轮 / 32 字节`）：

| 位置 | 性质 |
| --- | --- |
| `scripts/nt_common.py:117`（`derive_database_key`） | **canonical**，注释自书"只此一份" |
| `scripts/biz_daily.py:229` | 重复实现（公众号库钥匙） |
| `scripts/_utils.py:1058`（`biz_message_db`） | 重复实现（同上，另一份） |
| `scripts/dbkey_scan.py:233`（`derive_uncovered`） | **1.24.4 新加的重复**（审计者自己引入，优先收回） |
| `scripts/nt_decrypt.py:1040`、`scripts/linux_capture.py:134` | **校验路径**（派生 + mac_key 比对），另一回事，可另行抽公共 helper |

**风险**：微信改轮数/算法时要改 N 处，漏一处即静默解不开——正是本仓库最贵的那类 bug
（参见 `nt_common.py` 头注释里"原先 nt_decrypt 与 export_chat_html 各有一份"的前科）。
1.26.0 的联系人修复（`de86e15`）已把 contact 密钥查表收进 `nt_common.derive_database_key`——
方向与本项一致，可作先例。

**方案**：
1. 先收 `dbkey_scan.py:233`：`derive_uncovered` 改调 `nt_common` 的派生（注意它已按盐分组，
   而 `derive_database_key` 自己读文件头取盐——抽一个"给定盐派生"的底层 helper 供两边用，
   避免为复用而重复读文件）。
2. 再收 `biz_daily.py:229` 与 `_utils.py:1058`（两者本就是同一把公众号库钥匙，
   `_utils.biz_message_db` 的注释已承认历史上有三份实现）。
3. 校验路径（`nt_decrypt` / `linux_capture`）是否合并另议，不混进本轮。

**验收标准**：
- 派生公式（算法/轮数/输出长度）在 `scripts/` 下只有一处定义；其余位置是调用。
- 立一条**静态守卫**（AST 扫 `pbkdf2_hmac('sha512', …, 256000`，白名单只留 canonical 与校验路径），
  并做变异检查：在任一非白名单文件里加一份派生立刻变红。
- 既有 T1 测试（`dbkey_scan_test.py` 23 条、`dbkey_map_test.py` 等）全绿；
  T3-维护者机器复跑 `dbkey --scan` 仍 26/26。

## OPT-2 · 只读缓存"每进程懒扫一次"（P1，资源；issue #14 残留）

**现状**（比 issue 原状已好很多，先说清）：
- 有 TTL（默认 3600s）与容量上限（默认 2048MB），`scripts/nt_decrypt.py:784-785`，
  可用 `WEFLOW_RO_TTL_SECONDS` / `WEFLOW_RO_MAX_MB` 调；
- 副本按"库+sidecar 的大小与 mtime"内容寻址（`_ro_cache_key`），命中续期；
- `sweep_readonly_cache` 会删过期、超容量按最旧删、永远保留最新一份。

**残留缺口**（代码可证，1.26.0 复核仍在）：
- sweep 只在 `_ro_copy` 里触发，且 `_SWEPT` 是进程级一次性标志（`scripts/nt_decrypt.py:886-891`）
  → **TTL 与容量只在 sweep 跑的那一刻生效**；
- 长驻入口不调 sweep：`src/panel/`、`mcp-server/` 全目录 grep `sweep|cleanup_tmp|ro_cache` **零命中**
  → 活几天的 panel/MCP 进程里，过期副本不回收，直到进程重启；
- 单次运行复制多个大库时，先复制后（下一次进程才）清扫，瞬时占用可超上限。

**方案**（二选一或组合，施工时定）：
1. `_SWEPT` 改成"上次 sweep 时间戳"，距上次超过间隔（如 TTL/4）就重扫——短进程行为不变，
   长驻进程自然周期清扫；
2. 长驻入口（panel server）起一个低频定时 sweep。
方案 1 改动面最小且对所有入口生效，倾向它。

**验收标准**：
- T1：伪造时间戳/小容量，断言"第二次 `_ro_copy` 距上次超过间隔会重扫"（现有
  `sweep_readonly_cache` 测试不回归）；
- 长驻场景用合成库副本验证过期回收，不依赖真实微信目录；
- `WEFLOW_RO_CACHE=off` 与 `WEFLOW_TMPDIR` 的既有行为不变（PR #15 的约定）。

## OPT-3 · 搜索全量读 vectors.npy（P2，性能；**先量再动**）

**证据与保留**：
- `scripts/semantic_search.py:1738`（热路径）与 `:786` 均为 `np.load(VECTORS_FILE)`，无 `mmap_mode`；
- [NEXT_ACTIONS.md](archive/NEXT_ACTIONS.md) P2 节记过实测"一次检索约 20 秒，几乎全花在把 62MB
  `vectors.npy` 读进内存"（2026-10-15，16,027 条索引）。
- **不照搬该结论**：审计本机无索引可复测；且 `np.dot(vectors, query_vec)` 本就要触达每一行，
  mmap 省的是预分配+拷贝与跨次运行的 OS 页缓存，**未必是 20s 的主因**——
  embedding API 网络往返、meta JSON 解析都可能是大头。62MB 顺序读在 SSD 上应远小于 20s，
  旧读数本身值得复核。

**方案（按顺序）**：
1. **先量**：建索引后对一次真实检索分解计时（`np.load` / meta 解析 / embedding API / dot+argsort），
   把读数记进本文或 DECISIONS；
2. 若 load 确占大头：`np.load(VECTORS_FILE, mmap_mode='r')`（低风险，注意 `:1747` 的
   `vectors[:rows]` 截断在 memmap 上仍是视图，语义不变；`:786` 那处同改）；
3. 若 API 占大头：本文不提案改默认重排/嵌入策略（NEXT_ACTIONS 已有边界：评估集证明收益前不动默认）。

**验收标准**：
- 有一份分解耗时读数（环境、索引条数、冷/热缓存各一次）；
- 若改 mmap：`recall_eval.py` 合成评估集不回归；检索结果逐条一致（同索引同查询）。

**实测记录（2026-12-04，施工方补）**：

合成索引 16,000 条 × 1024 维（vectors 65.5MB / meta 4.1MB），numpy 最快值与均值：

| 步骤 | 最快 | 平均 |
| --- | --- | --- |
| `np.load` 全读 | 0.018 s | 0.019 s |
| `np.load(mmap_mode='r')` | ~0 s | ~0 s |
| meta 解析（4.1MB） | 0.013 s | 0.014 s |
| `dot + argsort`（16k×1024） | 0.002 s | 0.003 s |
| 整条（全读） | 0.031 s | 0.032 s |
| 整条（mmap） | 0.019 s | 0.019 s |

结论与取舍：

- **旧读数"20 秒/次"没有被复现**，也解释不了：65MB 顺序读在本机（页缓存热）只要 18ms，
  冷读 SSD 量级也只有 0.1–0.3s。这个 20s 更像 embedding API 往返或当时的磁盘/冷启动，
  **不是 `np.load`**。
- mmap 只省约 **12ms/次**（整条 0.032 → 0.019s）。收益真实但很小；
  按审计"若 load 不占大头不动默认"的口径，**本轮不改代码**，把读数留在这里。
- 真正的变量是 embedding API：本机没在这条链路上量到（需要 key 与网络），
  下一步若要提速，先量那一段。
- `top-10` 在 mmap 与全读下逐条一致（同索引同查询），所以将来真上 mmap 不会改变结果。

**同节顺带记录（旧文档已列、仍未做，本轮不展开）**：
- 搜索结果里同一篇文章因多号转载重复出现（去重未做）；
- 重排降级在 JSON 里不可见（无 `reranked`/`degraded` 字段，CLI 不转发子进程 stderr 的 WARN）。

## OPT-4 · bin 单文件（已查，不建议动）

`bin/weflow-cli.ts` 10,380 行、156 个 `.command(`。D-091 已用源码扫描量过 114 个命令块并
**否掉**了推广式改造；纯函数已在渐进抽往 `src/services`（如 `messageQuery.ts`）。
**结论：不提案大爆炸拆分**，维持现有渐进抽取。列在这里是为了记住"查过了、别再试一遍"。

---

## 施工顺序建议

| 顺序 | 项 | 理由 |
| --- | --- | --- |
| 1 | OPT-1 第 1 步（收回 `dbkey_scan.py` 的重复） | 审计者自己引入的债，改动最小、测试现成 |
| 2 | OPT-1 第 2 步 + 静态守卫 | 一次把派生收口，守卫防回潮 |
| 3 | OPT-2 方案 1（间隔重扫） | 对所有入口生效，改动面小 |
| 4 | OPT-3 第 1 步（分解计时） | 量完才决定改不改；读数本身就有价值 |

每项独立可评审、可回滚；合并前按 NEXT_ACTIONS 的交付清单更新
PROJECT_STATE / DECISIONS / CHANGELOG（若用户可见）。

## 施工记录（2026-12-04）

| 项 | 提交 | 做了什么 | 证据 |
| --- | --- | --- | --- |
| OPT-1 | `f6a8c4f` | 派生收进 `nt_common.derive_key_from_salt`，四处改调用（含 1.24.4 自己加的那份）；新增 AST 守卫 | `pbkdf2_single_source_test.py` 4 条（含正/负对照）；`dbkey_scan_test.py` 27 条；Python 全量 1678 |
| OPT-2 | `2e11ab9` | `_SWEPT` 布尔 → `_SWEPT_AT` 时间戳，距上次超过 `TTL/4`（下限 60s）重扫 | `readonly_copy_cache_test.py` 9 条（含"超过间隔必须重扫"） |
| OPT-3 | `9473180` | 分解计时并写回本文 | 65.5MB 索引：`np.load` 18ms、mmap ~0、meta 13ms、dot+argsort 2ms，整条 0.032s |
| 决策 | `db4ab61` | D-219 记两条取舍与理由 | 决策一致性测试（编号/理由格式）通过 |

施工中顺带修的一处：`nt_decrypt` 现在模块级 import 同目录的 `nt_common`，
而 `python -c "import nt_decrypt"` 这类调用的 cwd 不一定是 `scripts/`——
显式 `sys.path.insert(0, 脚本目录)`，否则只会在一部分调用方式下炸（测试先抓到了）。

T3-维护者机器复跑：`contacts`/`sessions` 昵称正常；`search-messages` 命中且覆盖 100%；
`dbkey --scan` 24/24（本机当前数据目录是 24 个库，非 26；扫描路径走的是改过的 `derive_uncovered`）。

## 下一轮深审候选（本文未覆盖，不下结论）

- `src/services/assistantTools.ts`（179KB）与 `assistantService.ts`（117KB）：助手工具面，
  涉及隐私边界与确认协议，审计需对照 [AI_INTERFACE.md](AI_INTERFACE.md)；
- `src/core/wcdbCore.ts`（192KB）：WCDB 原生绑定，性能与句柄生命周期值得专项看；
- `scripts/export_chat_html.py`（143KB）：导出热路径，媒体匹配逻辑的历史重复区。