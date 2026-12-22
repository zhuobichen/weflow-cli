/**
 * key-provider 命令域（P1-5）：取钥 provider 插件的查看与显式执行。
 *
 * - `status`：只看配置里的 provider 列表/可用性（不执行、不回显 command/args）。
 * - `resolve`：显式运行 provider 链取主消息库密钥；**必须 --yes 确认**（会执行用户配置的
 *   本地命令并写配置）；`--dry-run` 只预览。成功时密钥用 configService 加密写入
 *   ntKey/ntSalt，输出**不回显密钥**；失败不把 provider 的 stdout/stderr 带出来。
 */
import type { Command } from 'commander'
import { existsSync } from 'node:fs'
import chalk from 'chalk'
import { configService } from '../../src/services/configService.js'
import { parseKeyProviders, providerStatus, resolveProviderKey } from '../../src/services/keyProviderService.js'
import { detectWechatClient } from '../../src/services/wechatClient.js'

function fail(opts: { json?: boolean }, code: string, error: string): never {
  if (opts.json) console.log(JSON.stringify({ success: false, code, error }))
  else console.log(chalk.red(error))
  process.exit(1)
}

export function registerKeyProviderCommands(program: Command): void {
  const kp = program
    .command('key-provider')
    .description('取钥 provider 插件层（P1-5）：配置在 keyProviders（默认空）；仅本地、显式调用')

  kp
    .command('status')
    .description('查看已配置的 keyProviders（不执行、不显示 command/args）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const status = await providerStatus()
      if (!status || typeof status !== 'object') {
        fail(opts, 'KEY_PROVIDER_STATUS_FAILED', '取钥 provider 状态获取失败')
      }
      if (opts.json) {
        console.log(JSON.stringify({ action: 'key-provider.status', ...status }))
        return
      }
      const providers = status.providers || []
      const invalid = status.invalid || []
      if (!providers.length && !invalid.length) {
        console.log(chalk.gray('未配置 keyProviders（在 config.json 里设置，例如 weflow-cli config set keyProviders \'[...]\'）'))
        return
      }
      console.log(chalk.cyan(`keyProviders：${providers.length} 个可用${invalid.length ? `，${invalid.length} 个无效` : ''}`))
      for (const item of providers) {
        const platforms = (item.platforms || []).join(',') || '任意平台'
        const versions = (item.wechatVersions || []).join(',') || '任意版本'
        const found = item.commandFound ? '命令存在' : '命令未找到'
        console.log(`  ${item.id}  ${platforms} / ${versions}  ${found}`)
      }
      for (const item of invalid) {
        console.log(chalk.yellow(`  ${item.id || '(无 id)'}：${item.reason}`))
      }
    })

  kp
    .command('resolve')
    .description('显式运行 keyProviders 链，取主消息库密钥并加密写入配置（需要 --yes；不回显密钥）')
    .option('--dry-run', '只预览（不执行 provider、不写配置）')
    .option('--yes', '确认执行（会运行你在 keyProviders 里配置的本地命令并写入配置）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const dbPath = String(configService.get('ntDbPath') || configService.get('dbPath') || '')
      const parsed = parseKeyProviders(configService.get('keyProviders'))
      if (opts.dryRun) {
        const payload = {
          success: true,
          dryRun: true,
          action: 'key-provider.resolve',
          providers: parsed.valid.length,
          invalidProviders: parsed.invalid.length,
          databaseConfigured: Boolean(dbPath),
          databaseExists: Boolean(dbPath && existsSync(dbPath)),
        }
        if (opts.json) console.log(JSON.stringify(payload))
        else if (!parsed.valid.length) console.log(chalk.gray('未配置 keyProviders，没有可执行的 provider'))
        else console.log(chalk.cyan(`将依次尝试 ${parsed.valid.length} 个 provider（dry-run，未执行）`))
        return
      }
      if (!dbPath) fail(opts, 'NO_DATABASE', '没有配置数据库路径（先运行 weflow-cli init）')
      if (!existsSync(dbPath)) fail(opts, 'NO_DATABASE', '配置的数据库文件不存在（先检查配置/微信是否迁移）')
      if (!parsed.valid.length) fail(opts, 'NO_PROVIDER', '配置里没有可用的 keyProviders（keyProviders 为空或条目无效）')
      if (!opts.yes) {
        fail(opts, 'CONFIRMATION_REQUIRED', '需要 --yes 确认执行（会运行你在 keyProviders 里配置的本地命令并写入配置）')
      }
      const client = await detectWechatClient()
      const resolved = await resolveProviderKey({ dbPath, version: client.version || '' })
      if (!resolved.success || !resolved.key || !resolved.salt) {
        fail(opts, resolved.code || 'PROVIDER_FAILED', resolved.error || '没有 provider 返回有效密钥')
      }
      configService.set('ntKey', resolved.key)
      configService.set('ntSalt', resolved.salt)
      const payload = {
        success: true,
        action: 'key-provider.resolve',
        providerId: resolved.providerId,
        db: 'message',
        saved: true,
      }
      if (opts.json) {
        console.log(JSON.stringify(payload))
      } else {
        console.log(chalk.green(`✓ 已通过 provider ${resolved.providerId || '?'} 取到密钥并加密写入配置（密钥不回显）`))
        console.log(chalk.gray('  接下来可运行 weflow-cli check --json 查看逐库覆盖'))
      }
    })
}
