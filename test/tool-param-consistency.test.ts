/**
 * 工具**声明的参数**与 `executeTool` **实际读的参数**必须一致（EXP-029）。
 *
 * 两类漂移，都很安静：
 *   A. 描述里有、代码从不读 → **死参数**：模型以为能控制，实际什么都不会发生。
 *      （本仓明确反对"接受但不生效"——EXP-013 那组 `--phrase` 旗标就是同一个毛病。）
 *   B. 代码读、描述里没有 → **功能不可达**：模型根本不知道能传，永远走默认值。
 *      实测抓到过一处：`get_review` 的 `max_chars`。
 *
 * 工具名和参数名从运行时的 `TOOL_DEFS` 拿（真实数据），只有 `args.xxx` 是从源码文本里
 * 扫的（那是"实现读了什么"，只能看源码）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { TOOL_DEFS } from '../src/services/assistantTools.js'

function declaredParams(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const tool of TOOL_DEFS as any[]) {
    const props = (tool.function?.parameters?.properties ?? {}) as Record<string, unknown>
    out.set(tool.function.name, new Set(Object.keys(props)))
  }
  return out
}

/**
 * 方向 5 之后，有些 case 只剩一行 `return xxxTool(args)`，实现在分域文件里。
 * 这条测试要**跟着委托走**，否则会把"参数没被读"误判成漂移。
 */
function groupBodies(): Map<string, string> {
  const dir = join(process.cwd(), 'src', 'services')
  const out = new Map<string, string>()
  for (const file of readdirSync(dir)) {
    if (!/^assistantTool.+\.ts$/.test(file) || file === 'assistantTools.ts') continue
    const src = readFileSync(join(dir, file), 'utf8')
    // 分域处理器既可能是同步 `(): string`，也可能是异步 `(): Promise<string>`（如 sns 要读库）
    for (const m of src.matchAll(
      // 返回类型不限于 `string` / `Promise<string>`：WF27-14 起 `readTopicToolResult` 返回
      // `Promise<{ text: string; structured: TopicStructuredOutput }>`，`get_topic` → `readTopicTool`
      // → `readTopicToolResult` 的两层委托都要能数到真正读 `args.*` 的那一层。
      /export (?:async )?function (\w+)\(args: Record<string, (?:any|unknown)>[^)]*\): [^{;]*(?:\{[^{}]*\}[^{;]*)? \{/g)) {
      const start = (m.index as number) + m[0].length
      let depth = 1
      let j = start
      while (j < src.length && depth > 0) {
        if (src[j] === '{') depth += 1
        else if (src[j] === '}') depth -= 1
        j += 1
      }
      out.set(m[1], src.slice(start, j - 1))
    }
  }
  return out
}

function usedParams(): Map<string, Set<string>> {
  const src = readFileSync(join(process.cwd(), 'src', 'services', 'assistantTools.ts'), 'utf8')
  const at = src.indexOf('export async function executeTool')
  assert.ok(at >= 0, '找不到 executeTool —— 它改名了？这条测试要跟着改')
  const code = src.slice(at)
  const groups = groupBodies()
  const cases = [...code.matchAll(/case '([a-z_]+)':/g)]
    .map(m => ({ name: m[1], at: m.index as number }))
  const out = new Map<string, Set<string>>()
  for (let i = 0; i < cases.length; i += 1) {
    const stop = i + 1 < cases.length ? cases[i + 1].at : code.length
    let block = code.slice(cases[i].at, stop)
    // 委托可能不止一层：`get_topic` → `readTopicTool(args)` → `readTopicToolResult(args)`
    // （WF27-14 全量回归发现：旧的单层跟随只取到 `return (await readTopicToolResult(args)).text`，
    // 于是把 get_topic 的三个参数误判成"声明了但从没读"）。逐层跟随到真正读 args 的实现为止。
    for (let depth = 0; depth < 6; depth += 1) {
      const delegate = block.match(/return (?:\s*\(\s*)?(?:await\s+)?(\w+)\(args(?:,\s*[^)]+)?\)/)
      if (!delegate) break
      const body = groups.get(delegate[1])
      assert.ok(body, `${cases[i].name} 委托给 ${delegate[1]}，但在分域文件里找不到它`)
      block = body
    }
    const names = new Set(
      [...block.matchAll(/\bargs\.([a-zA-Z_][a-zA-Z_0-9]*)/g)].map(m => m[1]))
    out.set(cases[i].name, names)
  }
  return out
}

test('工具参数没有漂移：声明的都被读，读到的都声明了', () => {
  const declared = declaredParams()
  const used = usedParams()
  assert.ok(declared.size >= 30, `TOOL_DEFS 只解析出 ${declared.size} 个工具，解析器可能坏了`)
  const dead: string[] = []
  const unreachable: string[] = []
  for (const [name, props] of declared) {
    const u = used.get(name)
    if (!u) continue // 没有对应分支的工具（如果真有）由 tool-registry 那条测试管
    for (const p of props) if (!u.has(p)) dead.push(`${name}.${p}`)
    for (const p of u) if (!props.has(p)) unreachable.push(`${name}.${p}`)
  }
  assert.deepEqual(dead, [],
    '这些参数在工具描述里有、但 executeTool 从不读（模型以为能控制，实际无效）：'
    + dead.join('、'))
  assert.deepEqual(unreachable, [],
    '这些参数 executeTool 在读、但工具描述里没声明（模型永远不会传）：'
    + unreachable.join('、'))
})


// ---- EXP-030：boundedToolInteger 的报错必须指明是哪个参数 ----

test('所有 boundedToolInteger 调用都要传第 4 个参数（字段名）', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'services', 'assistantTools.ts'), 'utf8')
  const calls = [...src.matchAll(/boundedToolInteger\(([^()]*)\)/g)]
    .map(m => m[1])
  assert.ok(calls.length >= 15, `只扫到 ${calls.length} 处调用，解析器可能坏了`)
  const missing: string[] = []
  for (const args of calls) {
    // 按逗号切（括号内不算；这里的实参里没有嵌套括号）
    const parts = args.split(',').map(p => p.trim()).filter(Boolean)
    if (parts.length < 4) missing.push(`boundedToolInteger(${args.trim()})`)
  }
  assert.deepEqual(missing, [],
    '这些调用没传字段名，超限报错会一律说「limit 必须是…」，'
    + '而用户实际传的可能是 max_hops / days / max_chars：\n' + missing.join('\n'))
})
