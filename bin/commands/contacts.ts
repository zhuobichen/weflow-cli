/**
 * contacts 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { chatService } from '../../src/services/chatService.js'
import { configService } from '../../src/services/configService.js'
import { parseCliInteger, runPythonCli } from '../cliHelpers.js'

export function registerContactsCommands(program: Command): void {
  // ==================== contacts ====================
  // contact-schema：读 contact.db 里**群**的 ext_buffer（本地只读：不联网、不调模型）
  //
  // 只解**实测验证过**的那几个字段（成员 userName/displayName/status/inviter + `#5`）；
  // `#5` 曾经叫"附加参与者 id"，实测是**成员 status 位 11 置位的那批 id**（本机 77/77 集合相等），
  // 所以输出改用 `statusBit11Ids`、不再说"额外参与者"（见 D-070）。
  // 顶层 `#3`/`#4` 的语义在本机被三次证伪（不是成员 id / 房间 id / 消息侧 id），所以脚本把它们
  // 原样放进 `unrecognized`，**不猜名字** —— 拿猜出来的名字写逻辑，就是拿不确定当事实。
  // 结构笔记见 `docs/CONTACT_DB_SCHEMA.md`，取舍见 D-067 / D-068 / D-070。
  //
  // `--contacts`（2026-10-07 加）：同一个命令改读**联系人**的 `contact.extra_buffer`，输出这一轮验证的
  // 三个字段 —— `#5` 国家/地区码（ISO 3166-1 alpha-2）、`#13` = 该行 `biz_info.type`、`#41` = 资料最近更新时间。
  // `#4`/`#9` 已定性为"账号自身资料文本的汇集"，是**内容**不是字段名，**故意不打印**（见 D-088）。
  program
    .command('contact-schema')
    .description('读 contact.db 的 ext_buffer：默认读群（成员 + #5）；--contacts 读联系人（#5 地区码 / #13 服务类型 / #41 更新时间）—— 只解已验证字段，未识别的原样标注（本地、只读）')
    .option('-n, --limit <n>', '最多看几个（群 / 联系人）', '20')
    .option('--room <which>', '只看某个（群 / 联系人 的 username 或 id）')
    .option('--contacts', '改读联系人的 extra_buffer，而不是群')
    .option('--json', '输出机器可读结果')
    .action(async (opts) => {
      const limit = parseCliInteger(opts.limit, 'limit', 1, 100000, !!opts.json)
      const args = ['--limit', String(limit),
                    ...(opts.room ? ['--room', opts.room] : []),
                    ...(opts.contacts ? ['--contacts'] : []),
                    ...(opts.json ? ['--json'] : [])]
      await runPythonCli('contact_schema.py', args, {
        json: !!opts.json,
        code: 'CONTACT_SCHEMA_FAILED',
        humanLabel: '读取失败',
      })
    })

  program
    .command('contacts')
    .description('查看联系人列表')
    .option('-k, --keyword <keyword>', '搜索关键词 (自动扩大搜索范围)')
    .option('-n, --limit <number>', '最大数量', '500')
    .option('--json', '输出 JSON 格式')
    .option('--export <format>', '导出联系人到文件：csv | md | json')
    .option('--out <dir>', '导出的输出目录', './output')
    .action(async (opts) => {
      const limit = parseCliInteger(opts.limit, 'limit', 1, 5000, !!opts.json)
      if (!configService.isConfigured()) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
        {
          const { unconfiguredHint } = await import('../../src/utils/unconfiguredHint.js')
          console.log(chalk.red(unconfiguredHint()))
        }
        process.exit(1)
      }

      // B1：区分「读取失败」与「合法空集合」——旧的 listContacts 数组接口保留给旧调用方，
      // 这里优先用详细结果；隐藏联系人仍表现为空成功，不借提示暴露隐藏状态。
      const detailed = typeof (chatService as any).listContactsDetailed === 'function'
        ? await (chatService as any).listContactsDetailed(opts.keyword, limit)
        : { contacts: await chatService.listContacts(opts.keyword, limit) }
      if (detailed?.failure) {
        const message = String(detailed.failure.message || '读取联系人失败')
        if (opts.json) {
          console.log(JSON.stringify({ success: false, code: 'CONTACTS_FAILED', error: message }))
          process.exit(1)
        }
        console.error(chalk.red(`✗ 联系人读取失败，无法判断是否有匹配：${message}`))
        if (detailed.failure.next) console.error(chalk.yellow(`  下一步：${detailed.failure.next}`))
        process.exit(1)
      }
      const contacts = Array.isArray(detailed?.contacts) ? detailed.contacts : []
      if (contacts.length === 0) {
        if (opts.json) { console.log(JSON.stringify({ success: true, contacts: [] })); return }
        console.log(chalk.gray('本次范围内未找到联系人'))
        return
      }

      if (opts.export) {
        const format = String(opts.export).toLowerCase()
        if (!['csv', 'md', 'json'].includes(format)) {
          const supported = ['csv', 'md', 'json']
          if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_FORMAT', error: '导出格式无效', supported }))
          else console.log(chalk.red(`无效格式: ${format}
可用: ${supported.join(', ')}`))
          process.exit(1)
        }
        // **不导出 wxid**：本仓纪律是本机标识不进产物。部分群的 displayName 直接就是
        // `xxx@chatroom`，所以名字要过 contactDisplayName（太像标识就写「（未命名）」）。
        const { contactRows } = await import('../../src/utils/contactExport.js')
        const rows = contactRows(contacts)
        const dir = String(opts.out || './output')
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
        const stamp = new Date().toISOString().slice(0, 10)
        const base = join(dir, `contacts_${stamp}`)
        const { toCsv } = await import('../../src/utils/csv.js')
        let file = ''
        if (format === 'csv') {
          file = `${base}.csv`
          const width = toCsv(['name', 'remark', 'nickname', 'alias', 'type'],
            rows.map(r => [r.name, r.remark, r.nickname, r.alias, r.type]))
          writeFileSync(file, width, 'utf8')
        } else if (format === 'json') {
          file = `${base}.json`
          writeFileSync(file, JSON.stringify({ success: true, count: rows.length, contacts: rows }, null, 2), 'utf8')
        } else {
          file = `${base}.md`
          const lines = [`# 联系人（${rows.length} 条，${stamp}）`, '']
          lines.push('| 名字 | 备注 | 昵称 | 别名 | 类型 |', '| --- | --- | --- | --- | --- |')
          for (const r of rows) {
            lines.push(`| ${r.name} | ${r.remark} | ${r.nickname} | ${r.alias} | ${r.type} |`)
          }
          writeFileSync(file, lines.join('\n') + '\n', 'utf8')
        }
        if (opts.json) {
          console.log(JSON.stringify({ success: true, path: file, count: rows.length, format }))
        } else {
          console.log(chalk.green(`✓ 已导出 ${rows.length} 个联系人: ${file}`))
        }
        return
      }

      if (opts.json) {
        console.log(JSON.stringify({ success: true, contacts }, null, 2))
        return
      }
      console.log(chalk.cyan(`联系人列表 (${contacts.length} 条):\n`))
      console.log(chalk.gray('序号  用户ID                昵称/备注'))
      console.log(chalk.gray('─'.repeat(60)))

      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i]
        const num = String(i + 1).padStart(3)
        const id = (c.username || '').padEnd(20)
        const name = c.remark || c.displayName || c.nickname || ''
        console.log(`${num}  ${id} ${name}`)
      }
    })
}
