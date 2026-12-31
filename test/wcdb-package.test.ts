/**
 * WP3：WCDB 原生库拆到可选平台包 `@weflow-cli/wcdb-win32-x64`。
 *
 * 主包不再携带 `resources/wcdb`（14 MB，仅 Windows x64 用）；`getDllPath()` 必须能
 * 从可选包解析到 DLL，同时保留 `WCDB_DLL_PATH` 手工覆盖与旧布局回退。
 * 这里测的是**解析结果**：非 Windows 上跳过"找到 DLL"的断言（可选包按 os 字段不装）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { WcdbCore } from '../src/core/wcdbCore.js'

const ROOT = process.cwd()
const FALLBACK = join(ROOT, 'packages', 'wcdb-win32-x64', 'resources', 'wcdb', 'win32', 'x64', 'wcdb_api.dll')

test('getDllPath：WCDB_DLL_PATH 手工覆盖优先', () => {
  const old = process.env.WCDB_DLL_PATH
  process.env.WCDB_DLL_PATH = FALLBACK
  try {
    const w = new WcdbCore() as any
    assert.equal(w.getDllPath(), FALLBACK)
  } finally {
    if (old === undefined) delete process.env.WCDB_DLL_PATH
    else process.env.WCDB_DLL_PATH = old
  }
})

test('Windows 上 getDllPath 能从可选平台包解析到真实存在的 DLL', { skip: process.platform !== 'win32' }, () => {
  const oldDll = process.env.WCDB_DLL_PATH
  const oldRes = process.env.WCDB_RESOURCES_PATH
  delete process.env.WCDB_DLL_PATH
  delete process.env.WCDB_RESOURCES_PATH
  try {
    const w = new WcdbCore() as any
    const p = w.getDllPath() as string
    assert.ok(existsSync(p), `解析到的 WCDB DLL 不存在：${p}`)
    assert.match(p.replace(/\\/g, '/'),
      /(?:@weflow-cli\/wcdb-win32-x64|packages\/wcdb-win32-x64)\/resources\/wcdb\/win32\/x64\/wcdb_api\.dll$/,
      `应解析到可选平台包里的 wcdb_api.dll，实际：${p}`)
  } finally {
    if (oldDll !== undefined) process.env.WCDB_DLL_PATH = oldDll
    if (oldRes !== undefined) process.env.WCDB_RESOURCES_PATH = oldRes
  }
})
