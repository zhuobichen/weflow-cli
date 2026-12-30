/**
 * E（D-272）：跨进程记忆合并、重置/删除冲突与刷新。
 *
 * 旧实现只按"本进程 dirty 的用户整份覆盖磁盘"来做，于是早启动的实例保存时会把
 * 另一个进程刚写入的偏好整份抹掉。现在按用户做基线与磁盘的三方合并，并在短写锁内
 * 完成读改写；等待模型/工具时绝不持锁。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, unlinkSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'weflow-memory-merge-'))
process.env.HOME = HOME
process.env.USERPROFILE = HOME

const { AssistantMemory } = await import('../src/services/assistantMemory.js')
const memoryFile = join(HOME, '.weflow-cli', 'assistant_memory.json')
let seq = 0
const user = () => 'merge-user-' + (++seq)

test('旧实例保存：不抹掉另一个实例刚写入的偏好，并保留自己新增的窗口', () => {
  const k = user()
  const older = new AssistantMemory()
  const newer = new AssistantMemory()
  assert.equal(newer.addFact(k, '每次答复先给结论'), true)
  older.addTurn(k, 'user', '请概括一下。')
  older.save()
  const loaded = new AssistantMemory()
  assert.ok(loaded.facts(k).some(f => f.content.includes('每次答复先给结论')), '新偏好不能被旧实例覆盖')
  assert.ok(loaded.workingWindow(k).some(t => t.content === '请概括一下。'), '旧实例自己的新增窗口仍要保存')
})

test('两边都改过：合并本地新增事实与窗口，不复活本地已顶掉的旧事实', () => {
  const k = user()
  const base = new AssistantMemory()
  base.addFact(k, '喜欢咖啡')
  base.addFact(k, '项目名是甲')
  const older = new AssistantMemory()
  const newer = new AssistantMemory()
  // older：本地把"喜欢咖啡"顶成更具体的版本（包含关系，比例≥0.5）+ 加了一轮窗口
  older.addFact(k, '喜欢咖啡不加糖')
  older.addTurn(k, 'user', 'older 的追问')
  // newer：另一个进程先写入的偏好
  newer.addFact(k, '用户住在示例市')
  // older 的内存基线里还是旧事实；save 时三方才合并
  older.save()
  const loaded = new AssistantMemory()
  const facts = loaded.facts(k).map(f => f.content)
  assert.ok(facts.some(f => f.includes('用户住在示例市')), '不能覆盖另一个进程新写的偏好')
  assert.ok(facts.some(f => f.includes('喜欢咖啡不加糖')), '本地更具体的偏好要保留')
  assert.ok(facts.some(f => f.includes('项目名是甲')), '无关的旧事实仍在')
  assert.ok(!facts.some(f => f === '喜欢咖啡'), '被本地更具体版本顶掉的旧事实不能在合并时复活')
  assert.ok(loaded.workingWindow(k).some(t => t.content === 'older 的追问'))
})

test('重置与删除冲突：旧实例落盘不能把被别处清空的用户复活，并报告未保存', () => {
  const k = user()
  new AssistantMemory().addFact(k, '旧偏好')
  const older = new AssistantMemory()      // 基线里有旧偏好
  const resetter = new AssistantMemory()
  resetter.reset(k)                        // 磁盘上该用户被清空
  older.addTurn(k, 'user', '旧实例还想写点什么')
  older.save()
  const loaded = new AssistantMemory()
  assert.equal(loaded.facts(k).some(f => f.content.includes('旧偏好')), false, '不能复活已清空的数据')
  assert.equal(loaded.workingWindow(k).length, 0, '旧实例的窗口也不该复活已删除用户')
  assert.ok(older.lastSaveError, '冲突导致本轮未保存，必须报告')
  assert.match(older.lastSaveError!, /清空|冲突|未保存/)
})

test('重置时另一处已更新该用户：保留较新的磁盘版本并报告', () => {
  const k = user()
  new AssistantMemory().addFact(k, '旧偏好')
  const resetter = new AssistantMemory()   // 基线：旧偏好
  const writer = new AssistantMemory()
  writer.addFact(k, '另一处刚写入的新偏好')
  resetter.reset(k)
  const loaded = new AssistantMemory()
  assert.ok(loaded.facts(k).some(f => f.content.includes('另一处刚写入的新偏好')), '保留较新磁盘版本')
  assert.ok(resetter.lastSaveError, '无法确认冲突已解决时必须报告未保存')
  assert.match(resetter.lastSaveError!, /保留磁盘较新版本|清空/)
})

test('refreshUser：开始处理前读到别处的新偏好/重置；不覆盖本进程未保存修改', () => {
  const k = user()
  const svcMem = new AssistantMemory()     // 常驻实例
  assert.equal(svcMem.facts(k).length, 0)
  const other = new AssistantMemory()
  other.addFact(k, '隔天新增的偏好')
  svcMem.refreshUser(k)
  assert.ok(svcMem.facts(k).some(f => f.content.includes('隔天新增的偏好')), 'refresh 应读取磁盘更新')
  // 另一处清空
  other.reset(k)
  svcMem.refreshUser(k)
  assert.equal(svcMem.facts(k).length, 0, '磁盘被清空时本地也跟随，不拿旧快照复活')
  // 未保存的本地修改不被 refresh 覆盖
  svcMem.addTurn(k, 'user', '本地未保存')
  other.addFact(k, '别处又写了一条')
  svcMem.refreshUser(k)
  assert.ok(svcMem.workingWindow(k).some(t => t.content === '本地未保存'), 'dirty 用户不被 refresh 覆盖')
})

test('短写锁被占用时报告未保存且不丢 dirty；释放后重试成功', () => {
  const k = user()
  const mem = new AssistantMemory()
  const lock = `${memoryFile}.lock`
  writeFileSync(lock, '')
  mem.addFact(k, '锁测试偏好')
  assert.ok(mem.lastSaveError, '拿不到写锁必须报告本次未保存')
  assert.match(mem.lastSaveError!, /写锁|未保存/)
  // 内存态还在，dirty 未清
  assert.ok(mem.facts(k).some(f => f.content.includes('锁测试偏好')))
  unlinkSync(lock)
  mem.save()
  assert.equal(mem.lastSaveError, null, '锁释放后重试应成功并清掉错误')
  assert.ok(new AssistantMemory().facts(k).some(f => f.content.includes('锁测试偏好')))
  assert.equal(existsSync(lock), false, '保存结束后锁文件要清掉')
  assert.ok(JSON.parse(readFileSync(memoryFile, 'utf8')).users[k], '磁盘上确有该用户')
})

test('别的用户保留：保存只合并本进程 dirty 的用户', () => {
  const a = user(), b = user()
  const mem = new AssistantMemory()
  mem.addFact(a, 'A 的偏好')
  const other = new AssistantMemory()
  other.addFact(b, 'B 的偏好')
  mem.addFact(a, 'A 的新偏好')
  const loaded = new AssistantMemory()
  assert.ok(loaded.facts(a).some(f => f.content.includes('A 的新偏好')))
  assert.ok(loaded.facts(b).some(f => f.content.includes('B 的偏好')), '另一个用户不能被顺手删掉')
})
