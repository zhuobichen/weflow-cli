/**
 * 最小下游示例（Node）：把 weflow-cli 当子进程，读 `--json`，按退出码分支。
 *
 *   node examples/downstream/read_messages.mjs "联系人A" --limit 5
 *
 * 与 read_messages.py 同一套规矩（docs/EMBEDDING.md）：只要 JSON、按退出码分支、失败读信封。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const EXIT_NOT_RUN = 2

// 允许 WEFLOW_CLI="node cli.cjs"：没装全局包时也能跑（CI / 本地开发）
const [cliCmd, ...cliPrefix] = (process.env.WEFLOW_CLI || 'weflow-cli').split(' ')

async function run(...args) {
  try {
    const { stdout } = await execFileAsync(cliCmd, [...cliPrefix, ...args], { maxBuffer: 32 * 1024 * 1024 })
    return { code: 0, payload: parseJson(stdout) }
  } catch (error) {
    const code = typeof error.code === 'number' ? error.code : 1
    return { code, payload: parseJson(error.stdout || '') }
  }
}

// CLI 的输出是**美化过的多行 JSON**：先整体解析，失败再截取 `{`…`}` 之间那段
function parseJson(text) {
  const raw = String(text || '').trim()
  try {
    return JSON.parse(raw)
  } catch {}
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1))
    } catch {}
  }
  return {}
}

const [talker, ...rest] = process.argv.slice(2)
if (!talker) {
  console.error('用法: node examples/downstream/read_messages.mjs <会话> [--limit N]')
  process.exit(2)
}

const { code, payload } = await run('messages', talker, '--json', ...rest)
// 未初始化退的是 1（信封 code=NOT_INITIALIZED）；2 只表示"命令根本没执行"（如未配模型）
if (code === EXIT_NOT_RUN) {
  console.error('这条命令没有执行（通常是没配置模型）：按提示去配置')
  process.exit(EXIT_NOT_RUN)
}
if (code !== 0 || !payload.success) {
  console.error(`失败 [${payload.code || `exit ${code}`}]: ${payload.error || ''}`)
  process.exit(1)
}

for (const msg of payload.messages || []) {
  const who = msg.senderDisplay || msg.senderUsername || '?'
  console.log(`[${msg.createTime}] ${who}: ${String(msg.parsedContent || '').slice(0, 80)}`)
}
