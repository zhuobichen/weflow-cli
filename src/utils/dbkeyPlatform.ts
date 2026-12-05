/**
 * `dbkey` 的平台可用性判定——**纯函数**，因为它的两条实现平台约束不同，而这段逻辑
 * 以前埋在命令的 action 里、无法被测试钉住。
 *
 * 三条事实（其中 macOS 那条是 2026-12-05 真机踩出来的）：
 *
 * 1. 默认那条（注入 DLL、等数据库打开事件）依赖 `tasklist` + `powershell.exe` ⇒ 只有 Windows。
 * 2. Linux 的默认那条另走 `/proc` 扫描（`NtCore.scan`），所以 **Linux 不该被挡**。
 * 3. macOS 上两条都不成立，而以前没有这道门：真机实测 `dbkey` 会**挂住不出声**——
 *    子进程起不来，交互确认又在等 stdin，stdout 被管道化时连提示都不渲染，
 *    用户只会以为 CLI 卡死。
 *
 * `--scan`（`scripts/dbkey_scan.py`）同样依赖 `tasklist` ⇒ 非 Windows 上都不可用。
 */
export function dbkeyUnsupportedReason(platform: string, scan: boolean): string | null {
  if (platform === 'darwin') {
    return 'macOS 上用 `weflow-cli capture-passphrase --write-config`'
      + '（lldb 断在 CCKeyDerivationPBKDF；需临时关 SIP），'
      + '或从 Windows 机器复制 decryptKey 后 `weflow-cli config set decryptKey <64位密钥>`'
  }
  if (scan && platform !== 'win32') {
    return '`--scan` 依赖 Windows 的 tasklist；'
      + (platform === 'linux'
        ? 'Linux 上请用不带 --scan 的 `weflow-cli dbkey`（走 /proc），或 `weflow-cli capture-passphrase`'
        : '这个平台上请改用 `weflow-cli capture-passphrase`')
  }
  return null
}
