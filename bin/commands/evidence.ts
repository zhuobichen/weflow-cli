/**
 * evidence 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { join } from 'path'
import { writeFileSync } from 'fs'
import { configService } from '../../src/services/configService.js'
import { chatService } from '../../src/services/chatService.js'
import { writeEvidencePackage } from '../../src/services/evidenceService.js'
import { parseCliInteger } from '../cliHelpers.js'
import { resolveTalker } from '../cliShared.js'

export function registerEvidenceCommands(program: Command): void {
// ==================== evidence ====================
program
  .command('evidence <talker>')
  .description('整理本地聊天证据包（原始消息、哈希与保全说明）')
  .option('-o, --output <dir>', '证据包输出目录', './output/evidence')
  .option('-n, --limit <number>', '最多包含消息数', '10000')
  .option('--case <note>', '案件或争议说明（仅保存在本地证据包）')
  .option('--json', '输出 JSON 格式')
  .option('--non-interactive', '禁止交互选择；匹配不唯一时返回错误')
  .action(async (talkerInput: string, opts) => {
    if (!configService.isConfigured()) {
      if (opts.json) {
        console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' }))
        process.exit(1)
      }
      console.log(chalk.red('\n❌ 还没配置'))
      console.log(chalk.gray('  运行: weflow-cli init\n'))
      process.exit(1)
    }
    const talker = await resolveTalker(talkerInput, opts.json, opts.nonInteractive || opts.json)
    const limit = parseCliInteger(opts.limit, 'limit', 1, 100000, opts.json)
    const messages = await chatService.getMessages(talker, limit)
    if (messages.length === 0) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NO_MESSAGES', error: '未找到消息' })); return }
      console.log(chalk.gray('未找到消息，未创建证据包'))
      return
    }
    const result = writeEvidencePackage(opts.output, talker, messages, opts.case)
    if (opts.json) {
      console.log(JSON.stringify({ success: true, path: result.path, manifest: result.manifest }, null, 2))
      return
    }
    console.log(chalk.green(`✓ 证据包已创建: ${result.path}`))
    console.log(chalk.gray(`  消息: ${result.manifest.messageCount} 条`))
    console.log(chalk.gray(`  SHA-256: ${result.manifest.messagesSha256}`))
    console.log(chalk.yellow('  注意: 哈希用于证明文件未被改动，不等于证明内容真实或必然具有法律效力。'))
  })

program
  .command('evidence-review <talker>')
  .description('用 AI 整理聊天中的法律争议线索（不提供法律结论）')
  .option('-o, --output <dir>', '分析结果输出目录', './output/evidence-review')
  .option('-n, --limit <number>', '最多分析消息数', '500')
  .option('--allow-cloud', '明确允许将按隐私模式处理后的内容发送到云端 AI')
  .option('--dry-run', '仅预览，不读取聊天、调用 AI 或写入分析结果')
  .option('--yes', '确认读取聊天并生成分析结果')
  .option('--json', '输出机器可读结果，不返回分析正文')
  .action(async (talkerInput: string, opts) => {
    const limit = parseCliInteger(opts.limit, 'limit', 1, 5000, !!opts.json)
    const preview = {
      success: true,
      dryRun: true,
      action: 'evidence-review',
      limit,
      readsLocalChat: true,
      usesAi: true,
      cloudAllowed: Boolean(opts.allowCloud),
      writesLocalResult: true,
    }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify(preview))
      else console.log(chalk.cyan(`预览：将读取最多 ${limit} 条指定会话消息，调用${opts.allowCloud ? '已授权的云端或本地' : '本地'}模型并写入分析结果。`))
      return
    }
    if (!opts.yes) {
      if (opts.json) {
        console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'CONFIRMATION_REQUIRED' }))
        process.exit(1)
      }
      const { confirmed } = await prompt([{
        type: 'confirm',
        name: 'confirmed',
        message: `确认读取指定会话并使用${opts.allowCloud ? '已授权的云端或本地' : '本地'}模型生成争议线索分析吗？`,
        default: false,
      }])
      if (!confirmed) {
        console.log(chalk.gray('已取消'))
        return
      }
    }
    if (!configService.isConfigured()) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' }))
      else {
        console.log(chalk.red('\n❌ 还没配置'))
        console.log(chalk.gray('  运行: weflow-cli init\n'))
      }
      process.exit(1)
    }
    const talker = await resolveTalker(talkerInput, !!opts.json, !!opts.json)
    const messages = await chatService.getMessages(talker, limit)
    if (messages.length === 0) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'NO_MESSAGES', error: '未找到消息，未创建分析结果' }))
      else console.log(chalk.gray('未找到消息，未创建分析结果'))
      return
    }
    const { AssistantService } = await import('../../src/services/assistantService.js')
    const result = await new AssistantService().reviewEvidence(talker, messages, Boolean(opts.allowCloud))
    const { mkdirSync } = await import('fs')
    mkdirSync(opts.output, { recursive: true })
    const outputPath = join(opts.output, `${Date.now()}-${talker.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60)}.md`)
    writeFileSync(outputPath, [
      '# 聊天法律争议线索整理', '',
      `- 会话：${talker}`,
      `- 消息数：${messages.length}`,
      `- 推理方式：${result.localInference ? '本地模型' : '云端模型（已按隐私模式处理）'}`,
      `- 脱敏次数：${result.redactions}`,
      '', result.text, '',
      '---', '',
      '本文件仅供线索整理，不是法律意见，不代表违法认定或法院必然采信。请保留原设备、原始数据和完整上下文，并咨询专业人士。',
    ].join('\n'), 'utf8')
    if (opts.json) {
      console.log(JSON.stringify({
        success: true,
        action: 'evidence-review',
        count: messages.length,
        outputCreated: true,
        localInference: result.localInference,
        redactions: result.redactions,
        cloudAllowed: Boolean(opts.allowCloud),
      }, null, 2))
      return
    }
    console.log(chalk.green(`✓ 分析结果已保存: ${outputPath}`))
    console.log(chalk.yellow(`  ${result.localInference ? '使用本地模型，聊天正文未离开本机' : '已使用云端模型，请确认隐私模式和授权范围'}`))
  })
}
