#!/usr/bin/env node
/**
 * weflow-cli 入口（WP4）：只负责 Commander 实例初始化、按原顺序注册命令域、
 * 全局 --json/输出格式归一化与交互菜单/解析兜底。业务命令在 bin/commands/*.ts，
 * 跨域 helper 在 bin/cliRuntime.ts，交互菜单在 bin/cliMenu.ts。
 */
// 必须是第一个 import：在命令模块求值前装好机器模式 JSON 错误兜底（WP5，见该文件说明）
import './cliErrorSurface.js'
import { Command } from 'commander'
import chalk from 'chalk'
import {
  normalizeOutputFormatArgs, emitCliJsonError, parseCommander, wantsMachineJson,
} from './cliHelpers.js'
import {
  installPromptCancelGuard, isPromptCancel, promptCancelNotice, PROMPT_CANCEL_EXIT_CODE,
} from './cliShared.js'
import { CLI_VERSION } from './cliRuntime.js'
import { showInteractiveMenu } from './cliMenu.js'
import { registerCapabilitiesCommands } from './commands/capabilities.js'
import { registerSetupCommands } from './commands/setup.js'
import { registerImportqchatCommands } from './commands/importQchat.js'
import { registerInitCommands } from './commands/init.js'
import { registerConfigCommands } from './commands/config.js'
import { registerSessionsCommands } from './commands/sessions.js'
import { registerCacheCommands } from './commands/cache.js'
import { registerLedgerCommands } from './commands/ledger.js'
import { registerAvatarCommands } from './commands/avatar.js'
import { registerSyncCommands } from './commands/sync.js'
import { registerContactsCommands } from './commands/contacts.js'
import { registerExtrasCommands } from './commands/extras.js'
import { registerStorageCommands } from './commands/storage.js'
import { registerProjectGraphCommands } from './commands/project_graph.js'
import { registerMessagesCommands } from './commands/messages.js'
import { registerTopicCommands } from './commands/topic.js'
import { registerAgentCommands } from './commands/agent.js'
import { registerEmojiCommands } from './commands/emoji.js'
import { registerExportCommands } from './commands/export.js'
import { registerExportBatchCommands } from './commands/export_batch.js'
import { registerEvidenceCommands } from './commands/evidence.js'
import { registerDbkeyCommands } from './commands/dbkey.js'
import { registerScanCommands } from './commands/scan.js'
import { registerLogoutWechatCommands } from './commands/logout_wechat.js'
import { registerLoginWechatCommands } from './commands/login_wechat.js'
import { registerWhitelistCommands } from './commands/whitelist.js'
import { registerBlacklistCommands } from './commands/blacklist.js'
import { registerAuditCommands } from './commands/audit.js'
import { registerMediaExportCommands } from './commands/media_export.js'
import { registerSnsCommands } from './commands/sns.js'
import { registerFavCommands } from './commands/fav.js'
import { registerListenCommands } from './commands/listen.js'
import { registerServeCommands } from './commands/serve.js'
import { registerIndexCommands } from './commands/search_index.js'
import { registerDaemonCommands } from './commands/daemon.js'
import { registerKeyProviderCommands } from './commands/key_provider.js'
import { registerSendCommands } from './commands/send.js'
import { registerReportCommands } from './commands/report.js'
import { registerKnowledgeCommands } from './commands/knowledge.js'
import { registerReportsCommands } from './commands/reports.js'
import { registerWereadCommands } from './commands/weread.js'
import { registerSearchCommands } from './commands/search.js'
import { registerAnnualCommands } from './commands/annual.js'
import { registerDecideCommands } from './commands/decide.js'
import { registerWikiMoreCommands } from './commands/wiki_more.js'
import { registerNotesCommands } from './commands/notes.js'
import { registerTodosCommands } from './commands/todos.js'
import { registerDailyCommands } from './commands/daily.js'
import { registerSkillCommands } from './commands/skill.js'
import { registerSceneCommands } from './commands/scene.js'
import { registerAssistantCommands } from './commands/assistant.js'
import { registerPanelCommands } from './commands/panel.js'
import { registerSearchMessagesCommands } from './commands/search_messages.js'
import { registerInsightCommands } from './commands/insights.js'
import { registerDailyServerCommands } from './commands/daily_server.js'
import { registerMcpCommands } from './commands/mcp.js'
import { registerCheckCommands } from './commands/check.js'

// 交互提示被取消（Ctrl+C / stdin 不是终端）时给一句话而不是整段堆栈，见 cliShared.isPromptCancel
installPromptCancelGuard()

const program = new Command()

/**
 * CLI 包装的 talker 解析 (wxid / 昵称 / 备注名 / 序号)。
 * 委托给 src/utils/talkerUtils 的核心实现，外加 chalk 友好输出。
 */

/**
 * 较新微信版本派生模式: 内存中不再有 x'<key><salt>' 文本, 内存扫描匹配不到密钥。
 * 各库密钥改为从全库 passphrase 派生, 逻辑见 src/services/initKeyService.ts。
 */

program
  .name('weflow-cli')
  .description('WeFlow CLI - 微信聊天记录命令行查询与导出工具')
  .version(CLI_VERSION)
  .option('--format <format>', '全局输出格式：json 或 text（json 等价于给命令加 --json；也可用 WEFLOW_OUTPUT_FORMAT；默认 text）')

// B2：帮助首屏先按「首次连接 → 查询与导出 → 知识与问答」给入口，完整命令表仍由 Commander
// 原样列在下方（`Commands:` 段与 `Usage:` 行不动，避免破坏 README 检查与命令发现脚本）。
// WP4 可见性分层：低频的维护/探针/内部评测/迁移入口单独归入「维护与进阶」分组，只降认知噪音，
// 不删命令、不改路径；它们仍完整出现在下方命令表里。
// 注意：这一段里不要出现行首的 `Usage: weflow-cli` 或 `Commands:`，否则按这两个锚点解析
// 帮助的工具（scripts/check_readme_commands.py、scripts/json_surface_probe.mjs、test/cli-menu.test.ts）
// 会把这段说明当成命令表。决策记录见 docs/DECISIONS.md 的「启动开销」条目（B2）。
// 这里不写 D-编号字面量：本仓库 test/decisions-consistency.test.ts 只登记带冒号的旧格式标题，
// 新增的无冒号标题不会被它的 known 集合收录。
program.addHelpText('before', `按任务选入口（完整命令表见下方，子命令路径用 \`weflow-cli <命令> --help\` 或 \`weflow-cli help <命令>\`）：

  想找原话           weflow-cli search-messages -q "最终版" --since 30d
  想核对答应过的事    weflow-cli promises --days 30
  想继续关注一件事    weflow-cli topic --help
  已有外部助手        weflow-cli mcp-config
  想直接在终端对话    weflow-cli agent --dry-run --json

快速开始（首次连接 / 查询与导出 / 知识与问答）：

首次连接
  weflow-cli setup → init → check --json      建 Python 环境、取密钥、确认就绪
  weflow-cli config show · capabilities --json

查询与导出
  weflow-cli sessions                         看会话列表
  weflow-cli messages "联系人A" -n 5 --json     最小读取；回执看 meta.coverage
  weflow-cli export "联系人A" html             导出；--json 回执同样带 meta
  weflow-cli search-messages · sync · new-messages · export-batch

知识与问答
  weflow-cli ask "上个月我答应过谁什么"         问一句，每条结论挂原话；当前只实现 promises / search_chats / stats（未实现路由返回 verdict=unimplemented 并给替代命令）
  weflow-cli search · chat · daily · wiki · vault · topic · agent · mcp-config

维护与进阶（低频 / 内部评测 / 探针 / 迁移，日常无需关注；路径与命令表不变）
  weflow-cli project-graph · contact-schema · media · storage · cache · index · search-index · import
  weflow-cli replay · serve · daemon · key-provider · assistant eval · assistant rsi

可能调用模型/联网：awaiting · draft · decide · timeline --ai · report · review · search · chat · agent/assistant/daily（有 AI 时）；daily 生成与 get_daily 读取不同，search_knowledge 本地未命中且配了 dashscopeApiKey 时会外发查询词。详见 docs/COMMANDS.md。

机器可读：任意命令加 --json（或 --format json，或设 WEFLOW_OUTPUT_FORMAT=json）。messages / export 的回执带
meta.coverage / shards / warnings：只有 complete 才算完整读完；unverified 或 partial 时按 meta.next 排查，别当全量。
交互菜单：直接运行 weflow-cli。
`)

// 按原顺序注册：命令树与 --help 顺序与拆分前一致（WP4 零回归要求）
registerCapabilitiesCommands(program)
registerSetupCommands(program)
registerImportqchatCommands(program)
registerInitCommands(program)
registerConfigCommands(program)
registerSessionsCommands(program)
registerCacheCommands(program)
registerLedgerCommands(program)
registerAvatarCommands(program)
registerSyncCommands(program)
registerContactsCommands(program)
registerExtrasCommands(program)
registerStorageCommands(program)
registerProjectGraphCommands(program)
registerMessagesCommands(program)
registerTopicCommands(program)
registerAgentCommands(program)
registerEmojiCommands(program)
registerExportCommands(program)
registerExportBatchCommands(program)
registerEvidenceCommands(program)
registerDbkeyCommands(program)
registerScanCommands(program)
registerLogoutWechatCommands(program)
registerLoginWechatCommands(program)
registerWhitelistCommands(program)
registerBlacklistCommands(program)
registerAuditCommands(program)
registerMediaExportCommands(program)
registerSnsCommands(program)
registerFavCommands(program)
registerListenCommands(program)
registerServeCommands(program)
registerIndexCommands(program)
registerDaemonCommands(program)
registerKeyProviderCommands(program)
registerSendCommands(program)
registerReportCommands(program)
registerKnowledgeCommands(program)
registerReportsCommands(program)
registerWereadCommands(program)
registerSearchCommands(program)
registerAnnualCommands(program)
registerDecideCommands(program)
registerWikiMoreCommands(program)
registerNotesCommands(program)
registerTodosCommands(program)
registerDailyCommands(program)
registerSkillCommands(program)
registerSceneCommands(program)
registerAssistantCommands(program)
registerPanelCommands(program)
registerSearchMessagesCommands(program)
registerInsightCommands(program)
registerDailyServerCommands(program)
registerMcpCommands(program)
registerCheckCommands(program)

// 全局输出格式（P1-6）：--format json|text / WEFLOW_OUTPUT_FORMAT；在 Commander 解析前归一化
const rawCliArgs = process.argv.slice(2)
if (rawCliArgs.length) {
  const normalized = normalizeOutputFormatArgs(rawCliArgs, process.env.WEFLOW_OUTPUT_FORMAT)
  if (normalized.error) {
    emitCliJsonError({ success: false, code: normalized.code || 'INVALID_FORMAT', error: normalized.error })
  }
  process.argv = [process.argv[0], process.argv[1], ...normalized.argv]
}

// 检测是否无参数启动（显示交互式菜单）
const cliArgs = process.argv.slice(2)
if (cliArgs.length === 0) {
  showInteractiveMenu(program).catch((e) => {
    if (isPromptCancel(e)) {
      console.log(promptCancelNotice())
      process.exit(PROMPT_CANCEL_EXIT_CODE)
    }
    console.error(chalk.red(`\n错误: ${e.message}`))
    process.exit(1)
  })
} else {
  // 机器模式下，Commander 的解析错误也必须是一份可解析 JSON（缺参数/未知选项/未知命令/多余参数…）；
  // 普通模式沿用默认行为，帮助/版本始终保持纯文本。
  parseCommander(program, wantsMachineJson(cliArgs))
}
