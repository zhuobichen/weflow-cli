/**
 * F 卡（2026-12-28 审阅）文档/契约防回退：
 *
 * 1. `docs/COMMANDS.md` 索引覆盖**运行时**顶层命令（从 `cli.cjs --help` 采集，不写死 83/203）；
 *    负对照：从副本里删掉一个命令的完整入口 → 检查失败；真实文档通过。
 * 2. 虚构参数/命令会被 `scripts/check_readme_commands.py` 抓住；负对照用隔离夹具证明判据是活的。
 * 3. MCP 写文件清单必须与注解源一致且含 `export_chat` + `topic_scan`；只读对照不得混入；
 *    负对照：只列 `export_chat` 的清单会被判不一致。
 * 4. 同名/近名入口语义差异在文档里写明（ask 已实现路由、search_knowledge 外部兜底、prompts/leads
 *    MCP 专用、get_topic 不消费 vs topic_scan 写盘、export_messages vs export_chat、daily 生成 vs get_daily 读取）。
 * 5. `--help` 的短选路示例保留，完整 `Commands:` 表不被挤掉。
 *
 * 说明：所有计数从运行时/结构化注解派生；测试不写死 83/203/43/47。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { annotatedToolNames, annotationsForTool } from '../mcp-server/toolAnnotations.js'

const ROOT = process.cwd()
const TMP_ROOT = join(ROOT, 'tmp_test')

function run(cmd: string, args: string[], opts: { env?: Record<string, string>; timeout?: number } = {}) {
  return spawnSync(cmd, args, {
    cwd: ROOT, encoding: 'utf8', timeout: opts.timeout ?? 60_000,
    env: { ...process.env, ...(opts.env ?? {}) },
  })
}

function withTmp<T>(fn: (dir: string) => T): T {
  mkdirSync(TMP_ROOT, { recursive: true })
  const dir = mkdtempSync(join(TMP_ROOT, 'guards-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 从运行时 --help 解析顶层命令（与 scripts/check_command_index.mjs 同源，但独立在测试里算一次做对照）。 */
function runtimeTopLevel(): string[] {
  const r = run(process.execPath, ['cli.cjs', '--help'])
  assert.equal(r.status, 0, r.stderr || r.stdout)
  const idx = r.stdout.indexOf('Commands:')
  assert.ok(idx >= 0, '--help 必须保留 Commands: 段')
  const names = [...r.stdout.slice(idx).matchAll(/^ {2}([a-z][a-z0-9-]*)/gm)].map(m => m[1]).filter(n => n !== 'help')
  assert.ok(names.length > 20, `顶层命令只解析到 ${names.length} 个，采集可能失效`)
  return [...new Set(names)]
}

function writersFromAnnotations(): string[] {
  return annotatedToolNames()
    .filter(n => annotationsForTool(n)?.readOnlyHint === false)
    .map(n => n.replace(/^wechat\./, ''))
    .sort()
}

test('高频必读文档行数上限（WP1 防反弹）：超线先归档历史条目，不再无限追加', () => {
  const limits: Array<[string, number]> = [
    ['README.md', 350],
    ['README.en.md', 350],
    ['docs/PROJECT_STATE.md', 350],
    ['OPERATIONS.md', 400],
  ]
  for (const [file, limit] of limits) {
    const lines = readFileSync(join(ROOT, file), 'utf8').split(/\r?\n/).length
    assert.ok(lines <= limit,
      `${file} 现有 ${lines} 行，超过 ${limit} 行上限；请先归档历史条目/移入 docs/archive 或 docs/ops 再追加`)
  }
  // 反空扫：这些文件确实存在且非空（路径写错时不能静默通过）
  for (const [file] of limits) {
    assert.ok(readFileSync(join(ROOT, file), 'utf8').trim().length > 100, `${file} 内容异常`)
  }
})

test('F1 索引覆盖：docs/COMMANDS.md 覆盖运行时每个顶层命令（删一个入口 → 失败；真实文档 → 通过）', () => {
  const commands = runtimeTopLevel()
  const real = run(process.execPath, ['scripts/check_command_index.mjs', '--json'])
  assert.equal(real.status, 0, `真实 docs/COMMANDS.md 缺入口：\n${real.stdout}\n${real.stderr}`)
  const realJson = JSON.parse(real.stdout)
  assert.equal(realJson.pass, true)
  assert.equal(realJson.runtimeTopLevel, commands.length, '索引守卫应覆盖运行时全部顶层命令')
  assert.deepEqual(realJson.missing, [])

  // 负对照：在副本里把某个命令的全部完整入口删掉（选真实文档里确实出现过的命令）。
  const original = readFileSync(join(ROOT, 'docs', 'COMMANDS.md'), 'utf8')
  const target = commands.find(c => new RegExp(`weflow-cli\\s+${c}(?![a-z0-9-])`).test(original))
  assert.ok(target, '真实文档里应至少有一个完整 weflow-cli <name> 入口（否则索引覆盖没意义）')
  const mutated = original.replace(new RegExp(`weflow-cli\\s+${target}(?![a-z0-9-])`, 'g'), 'weflow-cli __removed__')
  assert.notEqual(mutated, original)
  withTmp(dir => {
    const rel = join('tmp_test', dir.split(/[\\/]/).pop()!, 'commands-missing.md')
    writeFileSync(join(ROOT, rel), mutated, 'utf8')
    const bad = run(process.execPath, ['scripts/check_command_index.mjs', '--file', rel, '--json'])
    assert.equal(bad.status, 1, '删掉一个顶层入口后索引覆盖必须失败')
    const parsed = JSON.parse(bad.stdout)
    assert.equal(parsed.pass, false)
    assert.ok(parsed.missing.includes(target), `遗漏应报告 ${target}，实际 ${parsed.missing.join(',')}`)
  })
})

test('F2 虚构参数/命令：check_readme_commands 抓到未知旗标与不存在的命令（正对照有效）', () => {
  withTmp(dir => {
    const name = dir.split(/[\\/]/).pop()!
    const mk = (body: string) => {
      const rel = join('tmp_test', name, `${body.length}-${Math.random().toString(36).slice(2)}.md`)
      writeFileSync(join(ROOT, rel), '```bash\n' + body + '\n```\n', 'utf8')
      return rel
    }
    const check = (rel: string) => run('python', ['scripts/check_readme_commands.py', '--no-capabilities', '--files', rel], { timeout: 45_000 })

    const good = check(mk('weflow-cli sessions'))
    assert.equal(good.status, 0, `正对照应通过：${good.stdout}\n${good.stderr}`)

    const badFlag = check(mk('weflow-cli sessions --definitely-not-a-real-flag'))
    assert.equal(badFlag.status, 1, '虚构旗标必须让检查失败')
    assert.match(badFlag.stdout + badFlag.stderr, /definitely-not-a-real-flag/)

    const badCmd = check(mk('weflow-cli definitely-not-a-real-command'))
    assert.equal(badCmd.status, 1, '虚构命令必须让检查失败')
    assert.match(badCmd.stdout + badCmd.stderr, /definitely-not-a-real-command/)
  })
})

test('F3 MCP 写文件清单：capabilities 与注解源一致，含 export_chat + topic_scan；只列一项会被判不一致', () => {
  const expected = writersFromAnnotations()
  assert.ok(expected.includes('export_chat'), 'export_chat 会写导出文件，必须列入')
  assert.ok(expected.includes('topic_scan'), 'topic_scan 会写本地专题文件，必须列入')
  assert.ok(!expected.includes('get_topic') && !expected.includes('search_messages'), '只读工具不得混入写文件清单')
  // 负对照：旧 bug 的单项清单不能通过同一比对。
  assert.notDeepEqual(['export_chat'], expected, '只列 export_chat 的清单与注解源不一致，应被抓到')

  const capsRun = run(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', 'capabilities', '--json'])
  assert.equal(capsRun.status, 0, capsRun.stderr || capsRun.stdout)
  const caps = JSON.parse(capsRun.stdout)
  assert.deepEqual([...caps.safety.mcpSurface.writesFiles].sort(), expected,
    'capabilities.writesFiles 必须等于注解里 readOnlyHint=false 的写文件工具（不写死单项）')
  // 注解与只读对照的语义方向
  assert.equal(annotationsForTool('wechat.export_chat')?.readOnlyHint, false)
  assert.equal(annotationsForTool('wechat.topic_scan')?.readOnlyHint, false)
  assert.equal(annotationsForTool('wechat.get_topic')?.readOnlyHint, true)
})

test('F4 --help 短选路示例保留完整 Commands: 表（旧命令发现脚本的锚点不能被挤掉）', () => {
  const r = run(process.execPath, ['cli.cjs', '--help'])
  assert.equal(r.status, 0, r.stderr || r.stdout)
  for (const example of [
    'search-messages -q',
    'promises --days 30',
    'topic --help',
    'mcp-config',
    'agent --dry-run --json',
  ]) {
    assert.ok(r.stdout.includes(example), `--help 缺少选路示例：${example}`)
  }
  // 示例段在 Commands: 之前；完整命令表仍在（数量从运行时算，不写死）。
  const idx = r.stdout.indexOf('Commands:')
  assert.ok(idx > 0)
  assert.ok(r.stdout.indexOf('想找原话') < idx, '选路示例应在完整命令表之前')
  const listed = [...r.stdout.slice(idx).matchAll(/^ {2}([a-z][a-z0-9-]*)/gm)].map(m => m[1])
  assert.ok(listed.includes('sessions') && listed.includes('ask') && listed.includes('mcp-config'), '完整命令表不得被示例挤掉')
})

test('F5 同名/近名入口语义差异在文档中写明（ask / search_knowledge / promises / topic / export / daily）', () => {
  const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8')
  const agent = read('docs', 'AGENT.md')
  const commands = read('docs', 'COMMANDS.md')
  const readme = read('README.md')
  const all = agent + '\n' + commands + '\n' + readme

  // ask 的已实现路由与未实现判据；不能把 success/exit 0 当已回答。
  assert.match(all, /promises[^\n]{0,40}search_chats[^\n]{0,40}stats|search_chats[^\n]{0,40}stats[^\n]{0,40}promises/)
  assert.match(all, /unimplemented/)
  assert.match(all, /verdict|判定/)
  // search_knowledge 本地未命中 + 配置密钥时的外部调用；四态/不冒充阴性。
  assert.match(all, /search_knowledge/)
  assert.match(agent + commands, /dashscope|语义服务|外部|在线兜底/i)
  // promises / leads：MCP 手写工具，内置没有同名专用工具（CLI/ask 路径）。
  assert.match(agent + commands, /promises[^\n]{0,80}(MCP|手写|没有同名|内置)/)
  assert.match(agent + commands, /leads[^\n]{0,80}(MCP|手写|没有同名|内置)/)
  // topic：get_topic 预览不消费未读；topic_scan 写本地专题文件；show --new 才消费。
  assert.match(agent + commands, /get_topic/)
  assert.match(agent + commands, /topic_scan/)
  assert.match(agent + commands, /(不消费|不改变未读|保留未读|预览)[^\n]{0,80}(--new|get_topic|读)|(--new|未见)[^\n]{0,40}消费/)
  // export_messages（返回数据）vs export_chat（写文件）。
  assert.match(all, /export_messages/)
  assert.match(all, /export_chat/)
  assert.match(agent + commands, /export_chat[^\n]{0,80}(写|文件)|(写文件|写本地)[^\n]{0,80}export_chat/)
  // daily 生成 vs get_daily 读取；--no-ai 仍可能联网。
  assert.match(commands + readme, /get_daily/)
  assert.match(commands + readme, /daily[^\n]{0,80}(生成|抓取|AI)|(生成|抓取)[^\n]{0,80}daily/)
  assert.match(all, /--no-ai[^\n]{0,80}(联网|抓取|网络)|(联网|抓取|网络)[^\n]{0,80}--no-ai/)
  // awaiting / draft 等可能调用模型，不得留在"纯离线/不调模型"分组里。
  assert.match(all, /awaiting/)
  assert.match(all, /draft/)
})
