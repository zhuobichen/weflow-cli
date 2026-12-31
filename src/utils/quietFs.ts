/**
 * 「安静地删掉」——一条文件系统纪律的落点。
 *
 * ## 为什么不能直接用 `rmSync` / `rmdirSync(recursive)`
 *
 * 2026-11-19 在本机（Windows + 沙箱）实测：
 *
 * | 调用 | 结果 |
 * | --- | --- |
 * | `rmSync(file, { force: true })` | 不抛错，**文件还在原处** |
 * | `rmSync(dir, { recursive: true, force: true })` | 不抛错，**目录还在原处** |
 * | `rmdirSync(dir, { recursive: true })` | 不抛错，**目录还在原处** |
 * | `unlinkSync(file)` | 真的删掉 |
 * | `rmdirSync(空目录)` | 真的删掉 |
 *
 * 后果不是"多留个垃圾文件"那么轻：删除失败会让**上面的语义**全错。真事两件——
 * `stopDaemon()` 报"已停止"却留着 pid 文件；记忆文件原子写失败后退化路径留 `.tmp`，
 * 下一条用例读到的是旧内容。两处都表现为"测试红了，但红的原因和被测逻辑无关"。
 *
 * ## 所以
 *
 * 生产代码里要删东西，一律走这里：单文件用 `unlinkSync`，目录按"先清空、再非递归 rmdir"
 * 手工递归。`test/no_rm_sync_test.ts` 会拦住 `src/` 里新写的 `rmSync` / `rmdirSync`。
 *
 * 删不掉不抛错：这些都是"收尾"，收不掉不该盖住调用方真正要处理的问题。确实需要知道
 * 删没删掉的场合，自己 `existsSync` 复查。
 */
import { existsSync, lstatSync, readdirSync, realpathSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** 删一个文件。不存在也算成功。 */
export function removeFileQuietly(path: string): void {
  try { if (existsSync(path)) unlinkSync(path) } catch { /* 收不掉不影响正确性 */ }
}

/** 删一棵目录树。不存在也算成功。 */
export function removeDirQuietly(path: string): void {
  try {
    // **必须用 lstat 而不是 stat**（WF27-22 / D-296，Linux 回滚演练实测）：
    // venv 在 POSIX 上有 `lib64 -> lib`、`bin/python -> 解释器` 这类符号链接。
    // stat 会跟随链接把 `lib64` 当成目录递归，最后 `rmdirSync(链接)` 抛 ENOTDIR，
    // 被外层 catch 吞掉后整棵树只删了一半——`setup --recreate` 随即命中
    // VENV_INCOMPLETE。lstat 不跟随：链接一律 unlinkSync（只删链接本身，不碰目标）。
    const st = lstatSync(path)
    let link = st.isSymbolicLink()
    if (!link && process.platform === 'win32' && st.isDirectory()) {
      // Windows junction 在 Node 24 的 lstat 里报 isDirectory=true、isSymbolicLink=false，
      // readlinkSync 也 EINVAL；但 realpathSync.native 会解析到真实目标。普通目录的
      // native realpath 恰好等于「父目录 realpath + 自身名」，junction 则不等。
      try {
        const own = realpathSync.native(path)
        const expected = join(realpathSync.native(dirname(path)), basename(path))
        link = own.toLowerCase() !== expected.toLowerCase()
      } catch { link = false }
    }
    if (link) {
      // 链接/junction 一律只删链接本身：Windows junction / 目录符号链接用非递归 rmdirSync
      // （不会进入目标）；其余符号链接用 unlinkSync。
      let targetIsDir = st.isDirectory()
      if (!targetIsDir && process.platform === 'win32') {
        try { targetIsDir = statSync(path).isDirectory() } catch { targetIsDir = false }
      }
      if (targetIsDir) rmdirSync(path)
      else unlinkSync(path)
      return
    }
    if (!st.isDirectory()) { unlinkSync(path); return }
    for (const name of readdirSync(path)) {
      // 单个条目删不掉不应中断其余条目；最后 rmdir 会失败并保持目录，由调用方复查。
      try { removeDirQuietly(join(path, name)) } catch { /* 见文件头 */ }
    }
    rmdirSync(path)
  } catch { /* 见文件头：收尾失败不向上抛（含 ENOENT） */ }
}
