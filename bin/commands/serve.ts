/**
 * serve 命令域：本地只读 HTTP API + SSE（生态调研 P1-2）。
 *
 * 与 MCP HTTP 传输同一套边界：必须令牌（≥24 字符）、只绑回环、Host/Origin 白名单。
 * 只预览（--dry-run）也会校验 host/token 并打印路由，但不读配置、不启动服务。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { API_DEFAULT_PORT, API_ROUTES, startApiServer } from '../../src/services/httpApi.js'
import { LOOPBACK_HOSTS, MIN_TOKEN_CHARS } from '../../mcp-server/httpConfig.js'
import { installGracefulShutdown } from '../../src/core/localHttp.js'
import { configService } from '../../src/services/configService.js'
import { parseCliInteger } from '../cliHelpers.js'

export function registerServeCommands(program: Command): void {
  program
    .command('serve')
    .description('本地只读 HTTP API + SSE（必须令牌；只绑回环；默认端口 8791）')
    .option('--port <number>', '监听端口（1-65535，默认 8791）', String(API_DEFAULT_PORT))
    .option('--host <host>', '只允许回环地址：127.0.0.1 / localhost / ::1', '127.0.0.1')
    .option('--token <token>', `Bearer 令牌（至少 ${MIN_TOKEN_CHARS} 个字符；或环境变量 WEFLOW_API_TOKEN）`)
    .option('--interval <seconds>', 'SSE 轮询新消息的间隔秒数（1-300，默认 5）', '5')
    .option('--dry-run', '只预览地址与路由，不启动、不读取数据')
    .option('--json', '输出机器可读 JSON')
    .action(async (opts) => {
      const port = parseCliInteger(opts.port, 'port', 1, 65535, !!opts.json)
      const interval = parseCliInteger(opts.interval, 'interval', 1, 300, !!opts.json)
      const token = String(opts.token || process.env.WEFLOW_API_TOKEN || '')
      const fail = (code: string, message: string): never => {
        if (opts.json) console.log(JSON.stringify({ success: false, code, error: message }))
        else console.log(chalk.red(message))
        process.exit(1)
      }
      if (!LOOPBACK_HOSTS.includes(String(opts.host))) {
        fail('NON_LOOPBACK_HOST', '只允许绑定回环地址（127.0.0.1 / localhost / ::1）')
      }
      if (token.length < MIN_TOKEN_CHARS) {
        fail('API_TOKEN_REQUIRED', `必须提供至少 ${MIN_TOKEN_CHARS} 个字符的令牌：--token 或环境变量 WEFLOW_API_TOKEN`)
      }
      if (opts.dryRun) {
        const shownHost = opts.host === '::1' ? '[::1]' : opts.host
        const base = `http://${shownHost}:${port}`
        if (opts.json) {
          console.log(JSON.stringify({
            success: true,
            dryRun: true,
            action: 'weflow-cli-api',
            url: base,
            routes: API_ROUTES.map(route => route.path),
          }))
        } else {
          console.log(chalk.cyan(`本地 HTTP API（dry-run）：${base}`))
          for (const route of API_ROUTES) {
            console.log(chalk.gray(`  ${route.method} ${route.path}  — ${route.description}`))
          }
          console.log(chalk.gray('  所有端点都要带 Bearer 令牌；SSE 可用 ?token=。'))
        }
        return
      }
      if (!configService.isConfigured()) {
        fail('NOT_INITIALIZED', '还没配置：先运行 weflow-cli init')
      }
      let server: Awaited<ReturnType<typeof startApiServer>>
      try {
        server = await startApiServer({ host: opts.host, port, token }, { sseIntervalMs: interval * 1000 })
      } catch (error: any) {
        fail('SERVE_FAILED', error?.message ? String(error.message).slice(0, 200) : '启动失败')
        return
      }
      if (opts.json) {
        console.log(JSON.stringify({
          success: true,
          action: 'weflow-cli-api',
          url: server.url,
          routes: API_ROUTES.map(route => route.path),
        }))
      } else {
        console.log(chalk.green(`✓ 本地 HTTP API 已启动：${server.url}`))
        for (const route of API_ROUTES) {
          console.log(chalk.gray(`  ${route.method} ${route.path}  — ${route.description}`))
        }
        console.log(chalk.gray('  令牌只在本机使用；不要把它写进公开日志/截图。Ctrl+C 停止。'))
      }
      await new Promise<void>((resolve) => {
        installGracefulShutdown(async () => {
          await server.close().finally(() => resolve())
        }, { onRepeat: () => process.exit(130) })
      })
    })
}
