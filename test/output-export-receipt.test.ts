/**
 * A2（weflow-output-handoff）：单条导出"主文件成功、ZIP 失败"必须回执失败。
 *
 * 组合两层证据：
 *  1. 真实 `runOneExport`：主文件写出后，把 Python 指向一个跑不了 `archive_zip.py`
 *     的替身解释器，并预先放一个同名旧 ZIP；返回必须是 `zip:null` + error，
 *     旧 ZIP 不被当成产物，主文件不被删除/重导出。
 *  2. 真实 `renderSingleExportOutcome`（action 实际调用的回执分支）：JSON 是一整份
 *     可解析对象（success:false / EXPORT_FAILED / zip:null / path / count 0 按 0 显示），
 *     退出码 1；文本保留主文件路径与 0 条；ZIP 成功时只报告本次 ZIP。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportService } from '../src/services/exportService.js'
import { clearPythonCommandCache, getPythonCommand } from '../src/utils/python.js'
import { runOneExport } from '../bin/cliShared.js'
import { renderSingleExportOutcome } from '../bin/commands/export.js'

const ANSI = /\u001b\[[0-9;]*m/
const TALKER = 'wxid_demo'

interface Save {
  key: string
  own: boolean
  value: unknown
}

function patchExportService(patches: Record<string, unknown>): Save[] {
  const saved: Save[] = []
  for (const [key, value] of Object.entries(patches)) {
    saved.push({ key, own: Object.prototype.hasOwnProperty.call(exportService, key), value: (exportService as any)[key] })
    ;(exportService as any)[key] = value
  }
  return saved
}

function restore(saved: Save[]): void {
  for (const item of saved) {
    if (item.own) (exportService as any)[item.key] = item.value
    else delete (exportService as any)[item.key]
  }
}

/**
 * 把 Python 指向一个"能跑 --version 但不是 Python"的自管 venv 解释器（复制 node 本身），
 * 并清空 PATH 上的候选；`archive_zip.py` 因而必然启动失败。全程只用临时 HOME。
 */
async function withBrokenPython<T>(run: () => Promise<T>): Promise<T> {
  const base = mkdtempSync(join(tmpdir(), 'weflow-broken-python-'))
  const home = join(base, 'home')
  const venvPython = process.platform === 'win32'
    ? join(home, '.weflow-cli', 'venv', 'Scripts', 'python.exe')
    : join(home, '.weflow-cli', 'venv', 'bin', 'python')
  mkdirSync(join(venvPython, '..'), { recursive: true })
  copyFileSync(process.execPath, venvPython)
  if (process.platform !== 'win32') chmodSync(venvPython, 0o755)

  const binDir = join(base, 'bin')
  mkdirSync(binDir, { recursive: true })
  if (process.platform === 'win32') {
    for (const name of ['python.exe', 'python3.exe', 'py.exe']) {
      copyFileSync(process.execPath, join(binDir, name))
    }
  } else {
    for (const name of ['python', 'python3']) {
      const file = join(binDir, name)
      writeFileSync(file, '#!/bin/sh\nexit 1\n', 'utf8')
      chmodSync(file, 0o755)
    }
  }

  const old = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PATH: process.env.PATH }
  process.env.HOME = home
  process.env.USERPROFILE = home
  process.env.PATH = binDir
  // 清掉进程内/临时 HOME 的缓存；必须在恢复真实 HOME 之前清，别动真实目录。
  clearPythonCommandCache()
  try {
    return await run()
  } finally {
    clearPythonCommandCache()
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(base, { recursive: true, force: true })
  }
}

function writeMainStub(dir: string, count = 0) {
  const mainPath = join(dir, `${TALKER}_messages.json`)
  writeFileSync(mainPath, '[]', 'utf8')
  let calls = 0
  return {
    mainPath,
    exportJson: async () => {
      calls += 1
      return { success: true, path: mainPath, count, meta: { coverage: 'complete' } }
    },
    calls: () => calls,
  }
}

test('A2 ZIP 启动失败且存在同名旧 ZIP：runOneExport 返回 zip:null，主文件与旧 ZIP 都不被当成成功', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-export-receipt-'))
  const outDir = join(dir, 'out')
  mkdirSync(outDir, { recursive: true })
  const stub = writeMainStub(outDir, 0)
  const staleZipPath = join(outDir, `${TALKER}_messages.zip`)
  writeFileSync(staleZipPath, 'STALE_ZIP_FROM_PREVIOUS_RUN', 'utf8')
  const saved = patchExportService({ exportJson: stub.exportJson })
  try {
    const one = await withBrokenPython(() => runOneExport(
      TALKER, 'json', { output: outDir, zip: true, json: true }, 0, undefined, undefined,
    ))
    assert.equal(one.result?.success, true, '主文件确实成功了')
    assert.equal(one.zip, null, '本次 ZIP 没成功，不能给旧 ZIP')
    assert.ok(one.error, '必须带 ZIP 失败原因')
    assert.equal(readFileSync(one.result.path, 'utf8'), '[]', '主文件不能被删除或改写')
    assert.equal(readFileSync(staleZipPath, 'utf8'), 'STALE_ZIP_FROM_PREVIOUS_RUN', '旧 ZIP 不能被冒充成本次产物')
    assert.equal(existsSync(join(outDir, `${TALKER}_assets`)), false)
    assert.equal(stub.calls(), 1, '主文件只导出一次，不能为了 ZIP 重导出')

    // JSON 回执：可以直接 JSON.parse 的单一对象，旧 ZIP 不出现为成功凭据。
    const jsonIo = { log: [] as string[], errorLog: [] as string[] }
    const jsonOutcome = renderSingleExportOutcome(one, 'json', { json: true, zip: true }, {
      log: (line) => jsonIo.log.push(line), errorLog: (line) => jsonIo.errorLog.push(line),
    })
    assert.equal(jsonOutcome.exitCode, 1)
    assert.equal(jsonIo.errorLog.length, 0)
    const stdout = jsonIo.log.join('\n')
    assert.doesNotMatch(stdout, ANSI)
    const body = JSON.parse(stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'EXPORT_FAILED')
    assert.equal(body.zip, null)
    assert.equal(body.path, stub.mainPath)
    assert.equal(body.count, 0, '0 条要按 0 返回，不能变成 null')
    assert.match(String(body.error), /主文件已导出.*ZIP 打包未成功/)
    assert.equal(JSON.parse(stdout).zip === null, true, '旧 ZIP 不得成为本次 zip')

    // 文本回执：保留主文件路径与 0 条，不宣告已打包。
    const textIo = { log: [] as string[], errorLog: [] as string[] }
    const textOutcome = renderSingleExportOutcome(one, 'json', { json: false, zip: true }, {
      log: (line) => textIo.log.push(line), errorLog: (line) => textIo.errorLog.push(line),
    })
    assert.equal(textOutcome.exitCode, 1)
    const text = [...textIo.log, ...textIo.errorLog].join('\n')
    assert.match(text, /ZIP 打包未成功/)
    assert.ok(text.includes(stub.mainPath), `文本要保留主文件路径：${text}`)
    assert.match(text, /0 条/, '0 条必须显示为 0')
    assert.doesNotMatch(text, /已打包|✓ 导出成功/)
    // 主文件仍在，且没有被再导出一次。
    assert.equal(readFileSync(stub.mainPath, 'utf8'), '[]')
    assert.equal(stub.calls(), 1, '回执阶段不能再次调用导出器')
  } finally {
    restore(saved)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A2 ZIP 成功对照：只报告本次 ZIP；未请求 ZIP 时不把旧 ZIP 当结果', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-export-receipt-ok-'))
  const outDir = join(dir, 'out')
  mkdirSync(outDir, { recursive: true })
  const stub = writeMainStub(outDir, 2)
  const saved = patchExportService({ exportJson: stub.exportJson })
  try {
    const probe = spawnSync(getPythonCommand(), ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    if (probe.status !== 0) {
      return t.skip('本机没有可运行的 Python，跳过 ZIP 成功对照')
    }
    // 先放一个旧 ZIP，展示成功必须来自本次 archive_zip 产物。
    const zipPath = join(outDir, `${TALKER}_messages.zip`)
    writeFileSync(zipPath, 'OLD', 'utf8')
    const one = await runOneExport(TALKER, 'json', { output: outDir, zip: true, json: true }, 0, undefined, undefined)
    assert.equal(one.error, undefined, one.error)
    assert.equal(one.result?.success, true)
    assert.ok(one.zip, '对照场景 ZIP 应成功')
    assert.equal(one.zip.path.replace(/\\/g, '/'), zipPath.replace(/\\/g, '/'))
    assert.ok(one.zip.entries >= 1)
    assert.ok(existsSync(zipPath))
    const jsonIo = { log: [] as string[], errorLog: [] as string[] }
    const outcome = renderSingleExportOutcome(one, 'json', { json: true, zip: true }, {
      log: (line) => jsonIo.log.push(line), errorLog: (line) => jsonIo.errorLog.push(line),
    })
    assert.equal(outcome.exitCode, 0)
    const body = JSON.parse(jsonIo.log.join('\n'))
    assert.equal(body.success, true)
    assert.deepEqual(body.zip, one.zip, '成功回执只报告本次 ZIP')

    // 未请求 ZIP：目录里即便有同名旧 ZIP，回执也不得带 zip 字段或宣告已打包。
    const noZip = await runOneExport(TALKER, 'json', { output: outDir, json: true }, 0, undefined, undefined)
    assert.equal(noZip.zip, null)
    const io2 = { log: [] as string[], errorLog: [] as string[] }
    const out2 = renderSingleExportOutcome(noZip, 'json', { json: true }, {
      log: (line) => io2.log.push(line), errorLog: (line) => io2.errorLog.push(line),
    })
    assert.equal(out2.exitCode, 0)
    const body2 = JSON.parse(io2.log.join('\n'))
    assert.equal(body2.success, true)
    assert.equal('zip' in body2, false, '未请求 ZIP 时不能把旧文件报成 zip')
  } finally {
    restore(saved)
    rmSync(dir, { recursive: true, force: true })
  }
})

function zipNames(zipPath: string): string[] {
  const r = spawnSync(getPythonCommand(), [
    '-c', 'import sys, zipfile; print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))', zipPath,
  ], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  return r.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
}

test('A2 分页 HTML ZIP：打包本次全部分页 + 媒体报告，不夹带旧页', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-export-zip-pages-'))
  const outDir = join(dir, 'out')
  mkdirSync(outDir, { recursive: true })
  const pages = [1, 2, 3].map(n => join(outDir, `${TALKER}_part${n}.html`))
  pages.forEach((p, i) => writeFileSync(p, `<p>page ${i + 1}</p>`, 'utf8'))
  // 上次留下的旧页与别的会话：都不属于本次产物，不能被打进 ZIP。
  writeFileSync(join(outDir, `${TALKER}_part4.html`), 'STALE PAGE', 'utf8')
  writeFileSync(join(outDir, '旧会话.html'), 'OLD CONVERSATION', 'utf8')
  const mediaReport = join(outDir, `${TALKER}_media.json`)
  writeFileSync(mediaReport, '{}', 'utf8')
  const saved = patchExportService({
    exportHtml: async () => ({
      success: true, path: pages[0], files: pages, count: 210, meta: { coverage: 'complete' },
    }),
  })
  try {
    const probe = spawnSync(getPythonCommand(), ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    if (probe.status !== 0) return t.skip('本机没有可运行的 Python，跳过 ZIP 成功对照')
    const one = await runOneExport(TALKER, 'html', { output: outDir, zip: true, json: true }, 0, undefined, undefined)
    assert.equal(one.error, undefined, one.error)
    assert.equal(one.result?.success, true)
    assert.equal(one.result.path, pages[0], '主路径仍是首个文件（旧调用方兼容）')
    assert.deepEqual(one.result.files, pages, '本次全部分页随结果传出')
    assert.ok(one.zip, '分页 HTML 的 ZIP 应成功')
    assert.equal(one.zip.path.replace(/\\/g, '/'), join(outDir, `${TALKER}.zip`).replace(/\\/g, '/'))
    const names = zipNames(one.zip.path)
    assert.deepEqual(names.sort(), [
      `${TALKER}_media.json`, `${TALKER}_part1.html`, `${TALKER}_part2.html`, `${TALKER}_part3.html`,
    ].sort(), '三页与媒体报告都在，旧页/旧会话不在')
    assert.equal(one.zip.entries, 4)
  } finally {
    restore(saved)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A2 省略 -o 时 ZIP 从实际产物路径取目录（批量默认目录不再因 opts.output 为空失败）', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-export-zip-defaultdir-'))
  const outDir = join(dir, 'out')
  mkdirSync(outDir, { recursive: true })
  const mainPath = join(outDir, `${TALKER}_messages.json`)
  writeFileSync(mainPath, '[]', 'utf8')
  const saved = patchExportService({
    exportJson: async () => ({ success: true, path: mainPath, count: 2, meta: { coverage: 'complete' } }),
  })
  try {
    const probe = spawnSync(getPythonCommand(), ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    if (probe.status !== 0) return t.skip('本机没有可运行的 Python，跳过 ZIP 成功对照')
    // 关键：opts 里没有 output（批量导出未传 -o 的真实形态）。
    const one = await runOneExport(TALKER, 'json', { zip: true, json: true }, 0, undefined, undefined)
    assert.equal(one.error, undefined, one.error)
    assert.ok(one.result?.success)
    assert.ok(one.zip, '省略 -o 也应能打包')
    assert.equal(one.zip.path.replace(/\\/g, '/'), join(outDir, `${TALKER}_messages.zip`).replace(/\\/g, '/'))
    assert.deepEqual(zipNames(one.zip.path), [`${TALKER}_messages.json`])
  } finally {
    restore(saved)
    rmSync(dir, { recursive: true, force: true })
  }
})
