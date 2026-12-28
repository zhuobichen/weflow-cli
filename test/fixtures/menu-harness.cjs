/*
 * A 卡菜单行为夹具：从构建后的 dist 加载入口，用桩替换配置/会话/阅读/进程与解析器，
 * 观察菜单选择是否真的走到命令处理器。仅在隔离临时 HOME 下运行，不读真实数据、
 * 不发消息、不启后台进程（spawn 被桩替换）。
 *
 * 用法：node test/fixtures/menu-harness.cjs <mode> [action]
 * 最后一行输出 `MENU_HARNESS {json}`，由 test/cli-menu.test.ts 解析。
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const mode = process.argv[2] || 'sessions'
const actionArg = process.argv[3] || ''
const req = createRequire(path.resolve('cli.cjs'))
const load = x => import(pathToFileURL(path.resolve('dist/src', x)).href)

// 先替换 child_process.spawn，再加载任何 dist 模块：若先加载的模块触发过
// `import('child_process')`，ESM 对 CJS 内建模块的命名导出会固定为原始函数，之后
// 再改 require('child_process').spawn 就不会影响 `await import('child_process')`。
// 日报路径单独起 python；桩掉 spawn，避免真实子进程。
const cp = req('child_process')
cp.spawn = (...args) => {
  state.spawnCalls.push({
    cmd: String(args[0]),
    argv: Array.isArray(args[1]) ? args[1].map(String) : [],
    options: args[2] && typeof args[2] === 'object' ? { windowsHide: !!args[2].windowsHide, stdio: args[2].stdio } : null,
  })
  return {
    on(event, cb) { if (event === 'exit') setTimeout(() => cb(0), 0) },
    kill() {},
  }
}

const state = {
  mode, action: actionArg || null,
  promptCalls: 0, parseCalls: [], spawnCalls: [], wereadModes: [],
  getAllCalls: 0, listDetailedCalls: 0, listCalls: [], getMessagesCalls: [],
}

const today = (() => {
  const d = new Date()
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
})()

async function main() {
  const tmpBase = process.env.MENU_HARNESS_TMP || os.tmpdir()
  const home = fs.mkdtempSync(path.join(tmpBase, 'wf-menu-'))
  for (const k of Object.keys(process.env)) {
    if (!['PATH', 'SystemRoot', 'SYSTEMROOT', 'LANG', 'TMP', 'TEMP', 'TMPDIR', 'MENU_HARNESS_STUB_PARSE', 'MENU_HARNESS_TMP'].includes(k)) delete process.env[k]
  }
  Object.assign(process.env, {
    HOME: home, USERPROFILE: home, WEFLOW_OUTPUT_DIR: home,
  })

  const { configService } = await load('services/configService.js')
  const { chatService } = await load('services/chatService.js')
  const ui = await load('utils/interactivePrompt.js')
  const { WereadService } = await load('services/wereadService.js')

  const unconfigured = mode === 'uninit-no' || mode === 'uninit-yes'
  const cfg = {
    ntKey: 'synthetic-key',
    wechatOcToken: 'synthetic-token',
    vaultRepo: 'synthetic-repo',
    aiEngine: 'deepseek',
    deepseekApiKey: mode === 'daily-missing-key' ? '' : 'synthetic-ai-key',
  }
  configService.isConfigured = () => !unconfigured
  configService.get = key => cfg[key]
  configService.getAll = () => {
    state.getAllCalls++
    return { readVisibility: 'off' }
  }

  const sessions = [
    { username: '-odd name', displayName: '同名联系人', summary: '第一条' },
    { username: 'wxid_other', displayName: '同名联系人', summary: '第二条' },
  ]
  chatService.listSessionsDetailed = async () => {
    state.listDetailedCalls++
    if (mode === 'messages-error') {
      return { sessions: [], failure: { message: '模拟读取失败', next: 'weflow-cli check --report', detail: 'SYNTHETIC' } }
    }
    if (mode === 'sessions' || mode === 'messages-empty') return { sessions: [] }
    return { sessions }
  }
  chatService.listSessions = async (keyword) => {
    state.listCalls.push(keyword === undefined ? null : keyword)
    if (keyword === '-odd name') return [sessions[0]]
    if (keyword) return sessions.filter(s => s.displayName.includes(keyword) || s.username.includes(keyword))
    return sessions
  }
  chatService.getMessagesDetailed = async (talker, limit, offset) => {
    state.getMessagesCalls.push([talker, limit, offset])
    return {
      messages: [{ createTime: 1760000000, isSend: false, senderUsername: talker, parsedContent: 'hello from odd' }],
      pagination: { limit, offset, returned: 1, mayHaveMore: false },
      shards: { scanned: 1, opened: 1, failed: 0, items: [] },
    }
  }

  WereadService.prototype.readData = async function (modeName) {
    state.wereadModes.push(modeName)
    return { ok: true, data: { totalReadTime: 3600, readDays: 2 } }
  }

  const inquirer = await ui.loadInquirer()
  inquirer.prompt = async (questions) => {
    state.promptCalls++
    const names = questions.map(q => q.name)
    if (names.includes('startInit')) return { startInit: mode === 'uninit-yes' }
    if (names.includes('action')) {
      if (mode === 'dispatch') return { action: actionArg }
      return { action: actionArg || 'sessions' }
    }
    if (names.includes('talker')) {
      if (mode === 'messages-cancel') {
        const err = new Error('User force closed the prompt')
        err.name = 'ExitPromptError'
        throw err
      }
      return { talker: '-odd name' }
    }
    if (names.includes('format')) return { format: 'html' }
    if (names.includes('message')) return { message: mode === 'send-empty' ? '   ' : 'hello -world' }
    if (names.includes('confirmed')) return { confirmed: !(mode === 'cancel-confirm' || mode === 'daily-cancel') }
    throw new Error(`unexpected prompt: ${names.join(',')}`)
  }

  // 观察公开解析：只在 dispatch 模式挡住真实处理器；其它模式走真实 action。
  const { Command } = req('commander')
  const origParseAsync = Command.prototype.parseAsync
  Command.prototype.parseAsync = async function (argv, opts) {
    state.parseCalls.push(Array.from(argv || []))
    if (process.env.MENU_HARNESS_STUB_PARSE === '1') return
    return origParseAsync.call(this, argv, opts)
  }

  process.on('exit', () => {
    console.log('MENU_HARNESS ' + JSON.stringify({ ...state, today }))
  })

  // 直接命令对照走 sessions；其余无参数触发交互菜单。
  if (mode === 'direct-sessions') {
    process.argv = [process.execPath, path.resolve('cli.cjs'), 'sessions']
  } else {
    process.argv = [process.execPath, path.resolve('cli.cjs')]
  }
  req('./cli.cjs')
}

main().catch(e => { console.error('HARNESS_ERROR ' + (e && e.stack || e)); process.exitCode = 1 })
