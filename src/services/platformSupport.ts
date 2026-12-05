/**
 * 平台能力矩阵：`capabilities` 里那段 `platform` 的数据源。
 *
 * 为什么要单独一个模块并且是纯函数：`capabilities` 是**给 AI 看的**功能清单
 * （`weflow-capabilities/v1`），它现在只描述"本包能做什么"，不描述"在这台机器上
 * 哪些做不了"。macOS 用户/Agent 照着清单去调 `dbkey` 或 `media-export`，会撞上
 * 平台限制——而且限制有两类：**功能不存在**（Windows 读进程内存）与
 * **尚未标定**（V2 图片密钥推导在 4.2.1 上变了）。这两类必须分开说，不能都写成 false。
 *
 * 三条事实来源（都在 docs/MACOS.md 与 docs/PROJECT_STATE.md 里有真机记录）：
 *  - macOS（2026-12-05，Ventura + 微信 4.2.1）：`dbkey` 两条实现都依赖
 *    `tasklist`/`powershell.exe`；图片 `.dat` 是标准 V2 但密钥推导与 Windows 不同
 *    （414 个候选数字 × 3 种 wxid × 3 公式全部解不出）；进程内存扫描被 Hardened Runtime 拒绝。
 *  - Linux：默认 `dbkey` 走 `/proc` 可用，但 `--scan` 要 `tasklist`，不可用。
 *  - Windows：全可用。
 */

export type PlatformSupportStatus = 'available' | 'unavailable' | 'not-calibrated'

export interface PlatformCapability {
  /** 命令或能力名，与 `--help` 里的写法一致，便于 Agent 直接对照 */
  feature: string
  status: PlatformSupportStatus
  /** 一句话说清"为什么"或"改用什么"，不要只说不行 */
  detail: string
}

export interface PlatformCapabilities {
  name: string
  /** 需要用户自己提供密钥（本平台没有自动提取路径） */
  requiresManualKey: boolean
  capabilities: PlatformCapability[]
}

const MANUAL_KEY_MACOS = 'macOS 上没有自动取密钥的路径：用 `capture-passphrase --write-config`，'
  + '或从 Windows 机器复制 decryptKey 后 `config set decryptKey <64位密钥>`'
const MANUAL_KEY_LINUX = 'Linux 上用 `capture-passphrase`，或 `fav set-key --passphrase <64位hex>`（也可用 WEFLOW_PASSPHRASE 环境变量）'

export function platformCapabilities(platform: string): PlatformCapabilities {
  if (platform === 'darwin') {
    return {
      name: 'darwin',
      requiresManualKey: true,
      capabilities: [
        { feature: 'dbkey', status: 'unavailable', detail: '依赖 tasklist / powershell.exe，macOS 上不存在' },
        {
          feature: 'dbkey --scan',
          status: 'unavailable',
          detail: '依赖 Windows 的 tasklist',
        },
        {
          // 2026-12-05 真机纠正：这条路**是通的**。判据是解出来的 JPEG 带 JFIF/EXIF，
          // 不是"脚本说成功了"。之前写成 not-calibrated 是我自己的探针把解密顺序写错了
          // （它先 AES 后异或，而正确顺序是先按 xor_size 异或整块再 AES）。
          feature: 'media-export（图片解密）',
          status: 'available',
          detail: '已标定（真机 macOS Ventura + 微信 4.2.1 解出 JPEG，带 JFIF/EXIF）',
        },
        {
          feature: '进程内存扫描',
          status: 'unavailable',
          detail: '微信带 Hardened Runtime，未关 SIP 时系统不允许读它的内存',
        },
        { feature: 'capture-passphrase', status: 'available', detail: MANUAL_KEY_MACOS },
        { feature: 'setup', status: 'available', detail: '自建 venv；macOS 上会把 cryptography 钉到 <42（最新版要 Rust 编译）' },
      ],
    }
  }
  if (platform === 'win32') {
    return {
      name: 'win32',
      requiresManualKey: false,
      capabilities: [
        { feature: 'dbkey', status: 'available', detail: 'tasklist + powershell.exe + 注入/等事件' },
        { feature: 'dbkey --scan', status: 'available', detail: '内存扫描（不注入、不等事件）' },
        { feature: 'media-export（图片解密）', status: 'available', detail: 'V2 密钥推导已标定' },
      ],
    }
  }
  return {
    name: platform,
    requiresManualKey: true,
    capabilities: [
      { feature: 'dbkey', status: 'available', detail: '走 /proc 内存扫描（需 root 或 CAP_SYS_PTRACE）' },
      { feature: 'dbkey --scan', status: 'unavailable', detail: '依赖 Windows 的 tasklist' },
      { feature: 'media-export（图片解密）', status: 'available', detail: 'V2 密钥推导已标定' },
      { feature: 'capture-passphrase', status: 'available', detail: MANUAL_KEY_LINUX },
    ],
  }
}
