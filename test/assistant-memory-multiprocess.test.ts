/**
 * E（D-272）：两个**独立进程**并发写同一用户的长期记忆。
 *
 * 附件里的双实例测试只能证明同一进程内的合并，不能证明多进程并发安全。这里用两个
 * 真实子进程各自加载 assistantMemory、各写一条偏好；短写锁 + 按用户三方合并必须让
 * 两条都保留，不能后写覆盖先写。只在临时家目录里跑，不接触真实记忆。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

function childWrite(home: string, user: string, fact: string): Promise<{ code: number; stderr: string }> {
  const script = [
    "const { AssistantMemory } = await import('./src/services/assistantMemory.ts')",
    'const mem = new AssistantMemory()',
    `mem.addFact(${JSON.stringify(user)}, ${JSON.stringify(fact)})`,
    'if (mem.lastSaveError) { console.error(mem.lastSaveError); process.exit(3) }',
  ].join('; ')
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          HOME: home, USERPROFILE: home, WEFLOW_AUDIT_DIR: home,
          NODE_NO_WARNINGS: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    let stderr = ''
    child.stderr.on('data', d => { stderr += String(d) })
    const timer = setTimeout(() => { child.kill(); reject(new Error('子进程超时：' + stderr.slice(0, 200))) }, 60_000)
    child.on('error', err => { clearTimeout(timer); reject(err) })
    child.on('close', code => { clearTimeout(timer); resolvePromise({ code: code ?? 1, stderr }) })
  })
}

test('两个独立进程并发写同一用户：两条偏好都保留（不后写覆盖先写）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-mem-mp-'))
  try {
    const user = 'mp-shared-user'
    const [a, b] = await Promise.all([
      childWrite(home, user, '并发偏好甲'),
      childWrite(home, user, '并发偏好乙'),
    ])
    assert.equal(a.code, 0, `子进程甲失败：${a.stderr.slice(0, 300)}`)
    assert.equal(b.code, 0, `子进程乙失败：${b.stderr.slice(0, 300)}`)
    const file = join(home, '.weflow-cli', 'assistant_memory.json')
    assert.ok(existsSync(file), '记忆文件应已落盘')
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    const facts: string[] = (saved.users?.[user]?.facts ?? []).map((f: any) => String(f.content))
    assert.ok(facts.some(f => f.includes('并发偏好甲')), `甲进程的偏好丢了：${facts.join('、')}`)
    assert.ok(facts.some(f => f.includes('并发偏好乙')), `乙进程的偏好丢了：${facts.join('、')}`)
    assert.equal(existsSync(file + '.lock'), false, '写完后锁文件要清掉')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
