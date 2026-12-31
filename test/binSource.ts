/**
 * 命令行源码的**全量**读法：`bin/weflow-cli.ts` + `bin/commands/*.ts`。
 *
 * 为什么要有这个：方向 3 把命令按域搬进了 `bin/commands/`，而一批守卫是"读源码、按
 * `.command('x')` 切块、检查块里声明了什么"的写法。它们只读单文件时，命令一搬家就静默
 * 变成"找不到这个命令块"——报错文字看着像命令被删了，实际只是判据没跟上。
 *
 * 用法：`const src = binSource()`，之后照旧 `indexOf(".command('x')")` 切块。拼接后的文本
 * 与原单文件在"块 × 块"层面等价（域文件之间没有交叉的命令块）。
 *
 * 注意：这个文件不是 `*.test.ts`，`node --test` 不会把它当测试跑。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const BIN_ENTRY = join(process.cwd(), 'bin', 'weflow-cli.ts')
export const BIN_COMMANDS_DIR = join(process.cwd(), 'bin', 'commands')
/** WP4：入口旁新增的共享运行时/菜单文件（原入口内容按原顺序迁出）。 */
export const BIN_EXTRA_FILES = [
  join(process.cwd(), 'bin', 'cliRuntime.ts'),
  join(process.cwd(), 'bin', 'cliMenu.ts'),
]

/** `bin/weflow-cli.ts` 与 `bin/commands/*.ts` 按文件名顺序拼起来（域文件缺目录时只回主文件）。 */
export function binSource(): string {
  let src = readFileSync(BIN_ENTRY, 'utf8')
  if (existsSync(BIN_COMMANDS_DIR)) {
    for (const file of readdirSync(BIN_COMMANDS_DIR).sort()) {
      if (!file.endsWith('.ts')) continue
      src += `\n// ---- bin/commands/${file} ----\n` + readFileSync(join(BIN_COMMANDS_DIR, file), 'utf8')
    }
  }
  for (const extra of BIN_EXTRA_FILES) {
    if (existsSync(extra)) src += `\n// ---- ${extra} ----\n` + readFileSync(extra, 'utf8')
  }
  return src
}

/** 每个 `.ts` 源码文件（含 `bin/commands/` 下的）：给"全仓不许出现 X"这类扫描用。 */
export function binFiles(): string[] {
  const files = [BIN_ENTRY]
  for (const extra of BIN_EXTRA_FILES) if (existsSync(extra)) files.push(extra)
  if (existsSync(BIN_COMMANDS_DIR)) {
    for (const file of readdirSync(BIN_COMMANDS_DIR).sort()) {
      if (file.endsWith('.ts')) files.push(join(BIN_COMMANDS_DIR, file))
    }
  }
  return files
}
