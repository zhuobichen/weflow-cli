/**
 * 把脚本拷进自己仓库（vendored snapshot）时需要带走的最小文件集。
 *
 * 2026-12-08 调研发现：`WeChatAgent` / `WeChatAgent-MI` / `WhaleStart` 三个下游都在
 * `components/weflow-cli/scripts/` 里只拷了 `nt_decrypt.py` + `nt_common.py` 的**旧快照**——
 * 那时依赖只有这两个文件；现在 `nt_decrypt.py` 还 import `_cli` / `_utils` / `database_cache` /
 * `key_cache`，只拷两个会直接 ImportError。所以这份清单必须机器可读，并由测试对着真实
 * import 闭包钉住（`test/vendored_scripts_test.py`）：我们哪天加一条本地 import，测试会红。
 *
 * 2026-12-31（WP4）：`_utils.py` 的纯函数簇拆到 `scripts/common/`，所以清单里多出 4 个文件
 * （包本身 + 三个模块）。**子目录结构要原样拷**（`scripts/common/formatting.py` 不能拍平成
 * `scripts/formatting.py`），否则 `_utils` 的 `from common.formatting import …` 仍然失败。
 */
export const VENDORED_SCRIPTS = [
  'scripts/nt_decrypt.py',
  'scripts/nt_common.py',
  'scripts/_cli.py',
  'scripts/_utils.py',
  'scripts/database_cache.py',
  'scripts/key_cache.py',
  'scripts/common/__init__.py',
  'scripts/common/formatting.py',
  'scripts/common/paths.py',
  'scripts/common/io_atomic.py',
] as const

/**
 * 下游契约的**单一事实源**：退出码、JSON schema 名、运行时要求。
 *
 * 为什么单独一个模块：这些值是外部程序（MCP 客户端、子进程封装、CI）用来判分支的，
 * 散落在 `process.exit(1)` 与各命令的成功/失败信封里时，没人能回答"文档和实现对得上吗"。
 * `capabilities --json` 与 `docs/DOWNSTREAM.md` 都从这里取，测试再钉住两边一致。
 */

/**
 * 退出码语义。**不要**为了"更细"而新增 —— 下游是按这三档写分支的。
 *
 * 2026-12-08 审核纠正了原先的措辞：不是所有"缺前置条件"都退 2。实测 `messages` 未初始化
 * 退的是 **1**（信封 code=`NOT_INITIALIZED`）。2 只在**特定命令**里出现（如 `decide` /
 * 评测类"模型没配"），含义是"这条命令根本没执行"。下游的分支策略应是：
 * **先看退出码（0 继续 / 非 0 停），再按信封 `code` 决定怎么处理**。
 */
import { WECHAT_VERIFIED } from './wechatCompat.js'

export const EXIT_CODES = {
  '0': 'ok',
  '1': 'failed',          // 跑了但失败：参数/配置/数据；具体原因看信封 code
  '2': 'not-executed',    // 这条命令没有执行（例如 decide / 评测未配置模型）；不是通用"缺前置"
} as const

/** 对外承诺的 JSON schema（`schema` 字段的取值），以及引入它的版本。 */
export const CONTRACTS = {
  capabilities: { schema: 'weflow-capabilities/v1', path: 'capabilities --json' },
  messages: {
    schema: 'weflow-message/v1',
    path: 'export <talker> json --contract weflow-v1',
    note: '不传 --contract 时仍是旧的裸数组/对象，老下游不受影响',
  },
  check: { schema: 'weflow-check/v1', path: 'check --json' },
  readiness: { schema: 'weflow-check-readiness/v1', path: 'check --json → readiness' },
  syncState: { schema: 'weflow-sync/v1', path: 'sync status --json' },
  job: { schema: 'weflow-job/v1', path: 'sync run --json / evidence --json' },
  cursorProbe: { schema: 'weflow-cursor-probe/v1', path: 'sync cursor-probe --json' },
  // 场景状态文件（`scene list --json` 读它、`scene <…> --yes` 写它）；不是一条独立命令的输出
  scenes: { schema: 'weflow-scenes/v1', path: 'scene list --json（状态文件格式）' },
  // HTML 导出的资产清单（写在 `<输出>/.assets/manifest.json` 旁边），没有单独的 --manifest 旗标
  agent: { schema: 'weflow-agent/v1', path: 'agent "…" --json' },
  snsTimeline: { schema: 'weflow-sns-timeline/v1', path: 'sns timeline --json' },
  snsComments: { schema: 'weflow-sns-comments/v1', path: 'sns comments --json' },
  snsMedia: { schema: 'weflow-sns-media/v1', path: 'sns media --tid <id> --json' },
  mediaManifest: { schema: 'weflow-media-manifest/v2', path: 'export <talker> html（产出的资产清单）' },
} as const

/** 运行时要求。下游装之前先看这一块，省一次失败的安装。 */
export const REQUIRES = {
  node: '>=22.13.0',
  python: '>=3.11（推荐 3.12；3.13 已测 Windows 原生依赖；NT/解密类命令需要；脚本不会自动装）',
  // **从 WECHAT_VERIFIED 取**，不手写：D-130 规定它是单一事实源（2026-12-08 审核指出的双源问题）。
  // `windowsAlsoReads` 是"也读得动"的旧版本，不是验证版本。
  wechat: { windowsVerified: WECHAT_VERIFIED.version, windowsAlsoReads: '4.1.15.56' },
} as const
