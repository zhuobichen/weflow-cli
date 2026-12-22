/**
 * daemon 命令域（P1-1）：本地常驻 Python daemon 的 start/stop/status。
 *
 * daemon 只做白名单里的只读脚本（默认 read_image.py）并保持模块/媒体索引缓存；
 * 状态文件在 `~/.weflow-cli/daemon.json`（含令牌，0600，不打印）；`WEFLOW_DAEMON=0` 可全程关闭。
 */
import type { Command } from 'commander'
import { daemonStatus, ensureDaemon, stopDaemon } from '../../src/services/localDaemon.js'

export function registerDaemonCommands(program: Command): void {
  const daemon = program
    .command('daemon')
    .description('本地常驻 daemon（P1-1）：复用 Python 模块与媒体索引缓存；只执行白名单只读脚本')

  daemon
    .command('start')
    .description('启动本地 daemon（后台常驻；已在运行则直接返回）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const res = await ensureDaemon({ timeoutMs: 8000 })
      if (!res.ok) {
        const err = { success: false, code: 'DAEMON_START_FAILED', error: res.error || '启动失败' }
        if (opts.json) console.log(JSON.stringify(err))
        else console.error(err.error)
        process.exit(1)
      }
      const payload = {
        success: true,
        action: 'daemon.start',
        alreadyRunning: res.started === false,
        running: true,
        ...(res.status || {}),
      }
      if (opts.json) {
        console.log(JSON.stringify(payload))
      } else if (res.started === false) {
        console.log(`daemon 已在运行（pid ${res.status?.pid ?? '?'}）`)
      } else {
        console.log(`daemon 已启动（pid ${res.status?.pid ?? '?'}）`)
      }
    })

  daemon
    .command('stop')
    .description('停止本地 daemon（发送 shutdown 并等待退出）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const res = await stopDaemon()
      if (!res.ok) {
        const err = { success: false, code: 'DAEMON_STOP_FAILED', error: res.error || '停止失败' }
        if (opts.json) console.log(JSON.stringify(err))
        else console.error(err.error)
        process.exit(1)
      }
      const payload = { success: true, action: 'daemon.stop', stopped: res.stopped }
      if (opts.json) console.log(JSON.stringify(payload))
      else console.log(res.stopped ? 'daemon 已停止' : 'daemon 未在运行')
    })

  daemon
    .command('status')
    .description('查看本地 daemon 状态（pid/版本/缓存计数；不输出令牌）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const status = await daemonStatus()
      const payload = { success: true, action: 'daemon.status', ...status }
      if (opts.json) {
        console.log(JSON.stringify(payload))
      } else if (!status.running) {
        console.log('daemon 未运行')
      } else {
        console.log(`daemon 运行中（pid ${status.pid ?? '?'}，版本 ${status.version ?? '?'}，`
          + `媒体缓存 ${status.mediaCache?.entries ?? 0} 项）`)
      }
    })
}
