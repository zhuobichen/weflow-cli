/**
 * mcp 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { existsSync, writeFileSync } from 'fs'

export function registerMcpCommands(program: Command): void {
// ==================== MCP 服务入口（等价于 weflow-mcp bin） ====================
// Official MCP Registry 的 npm 入口（`npx -y weflow-cli mcp`）与“一条命令起服务”用；
// 与 mcp-entry.mjs 一样只调 startServer（stdio 默认；--http --token=… 走本机 HTTP）。
program
  .command('mcp')
  .description('启动 MCP Server（默认 stdio；加 --http --token=<随机串> 走本机流式 HTTP）')
  .allowUnknownOption(true)
  .action(async () => {
    const { startServer } = await import('../../mcp-server/index.js')
    await startServer()
  })

// ==================== Interactive Menu (no arguments) ====================
program
  .command('mcp-config')
  .description('输出 MCP Server 配置，粘贴到 .mcp.json 即可让 AI 操作本工具')
  .option('-o, --output <file>', '写入文件', '')
  .option('--dry-run', '仅预览文件写入，不修改文件')
  .option('--yes', '确认写入配置文件')
  .option('--json-result', '写入模式输出 JSON 结果，不返回本地路径')
  .option('--source', '生成源码开发模式配置（npx tsx mcp-server/index.ts）；默认是 npm 安装模式')
  .action(async (opts) => {
    const { writeFileSync } = await import('fs')
    // 默认走 npm 安装模式：`weflow-mcp` 这个 bin 直接启动编译产物，不需要 devDependency 的
    // tsx，也不依赖 cwd 指向源码目录——旧配置对 `npm i -g weflow-cli` 的用户根本跑不起来
    // （`npx -y weflow-cli` 无参数启动的是交互菜单，不是 MCP server）。
    // `--source` 保留原来的源码开发模式给仓库内开发用。
    const config = opts.source
      ? {
          mcpServers: {
            weflow: {
              command: 'npx',
              args: ['tsx', 'mcp-server/index.ts'],
              cwd: '${workspaceFolder}',
            },
          },
        }
      : {
          mcpServers: {
            weflow: {
              command: 'npx',
              args: ['-y', 'weflow-mcp'],
            },
          },
        }
    const json = JSON.stringify(config, null, 2)
    if (opts.output) {
      const preview = { success: true, dryRun: true, action: 'mcp-config.write', overwrite: existsSync(opts.output) }
      if (opts.dryRun) {
        if (opts.jsonResult) console.log(JSON.stringify(preview))
        else console.log(chalk.cyan(`MCP 配置写入预览：${preview.overwrite ? '将覆盖现有文件' : '将创建新文件'}`))
        return
      }
      if (!opts.yes) {
        if (opts.jsonResult) {
          console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', action: 'mcp-config.write', overwrite: preview.overwrite }))
          process.exit(1)
        }
        const { confirmed } = await prompt([{
          type: 'confirm',
          name: 'confirmed',
          message: `${preview.overwrite ? '覆盖' : '创建'} MCP 配置文件？`,
          default: false,
        }])
        if (!confirmed) {
          console.log(chalk.gray('已取消'))
          return
        }
      }
      writeFileSync(opts.output, json, 'utf-8')
      if (opts.jsonResult) {
        console.log(JSON.stringify({ success: true, action: 'mcp-config.write', changed: true, overwrite: preview.overwrite }))
        return
      }
      console.log(chalk.green(`✓ 已写入 ${opts.output}`))
      console.log(chalk.gray('AI 助手现在可以使用以下工具：'))
    } else {
      console.log(json)
      // 机器模式到这里就结束：下面那段工具清单与"复制以上 JSON…"是**给人看的**，原来无条件打在
      // stdout 上 ⇒ `mcp-config --json-result | jq` 断在第 14 行（2026-10-12 由只读驱动扫描发现；
      // 写路径本来就早退发 JSON，所以只有读路径这一处漏）。
      if (opts.jsonResult) return
    }
    console.log(chalk.cyan('\n可用的 MCP 工具：'))
    const STATIC_TOOLS: Array<[string, string]> = [
      ['wechat.search_articles', '搜索知识库文章'],
      ['wechat.get_daily', '获取公众号日报(完整版)'],
      ['wechat.get_review', '获取 AI 学习日报'],
      ['wechat.get_stats', '统计概览(知识库+微信数据)'],
      ['wechat.get_concepts', '概念图谱索引'],
      ['wechat.get_concept', '读取概念 Wiki 页'],
      ['wechat.format_article', 'Markdown 转公众号排版'],
      ['wechat.list_themes', '排版主题列表'],
      ['wechat.fetch_article', '抓取公众号文章'],
      ['wechat.search_public', '搜索全网公众号文章'],
      ['wechat.export_messages', '按稳定数据契约读取会话消息'],
      ['wechat.read_image', '按会话+消息编号读取单张聊天图片'],
      ['wechat.read_attachment', '按会话+消息编号读取单条附件（图片/语音/文件/视频）'],
      ['wechat.storage_overview', '微信数据目录磁盘占用盘点'],
      ['wechat.bonds', '关系温度（谁在冷却/变热）'],
      ['wechat.promises', '欠账清单（承诺与后续证据）'],
      ['wechat.leads', '线索雷达（报价/采购/合作信号）'],
      ['wechat.get_new_messages', '按时间窗跨会话取新消息（带续传游标）'],
      ['wechat.annual_report', '年度报告结构化统计（只读、不调用 AI）'],
    ]
    const { MCP_TOOL_DEFS } = await import('../../src/services/assistantTools.js')
    const all = [
      ...STATIC_TOOLS,
      ...MCP_TOOL_DEFS.filter(t => t.function.name !== 'get_stats')
        .map(t => [`wechat.${t.function.name}`, t.function.description.split(/[。(]/)[0]] as [string, string]),
    ]
    for (const [n, d] of all) {
      console.log(chalk.white('  ' + n.padEnd(28)) + chalk.gray(d))
    }
    console.log()
    if (opts.output) {
      console.log(chalk.gray(`配置已写入 ${opts.output}，重启 AI 编辑器即可生效`))
    } else {
      console.log(chalk.gray('复制以上 JSON 到你的 .mcp.json 文件即可'))
    }
  })
}
