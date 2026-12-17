/**
 * storage 命令域：微信数据目录磁盘占用盘点（只读，纯文件系统统计）。
 *
 * 补的是一个真实能力缺口（2026-12-13）：同类工具（wxkit）有"盘点磁盘占用"，本仓没有。
 * 用户常问"微信占了多少空间""删了聊天为什么还占地方"——媒体缓存删会话不删文件
 * （issue #19），占用大头往往在 msg/attach、msg/video、msg/file。默认只 stat 文件、不读内容、
 * 不打开数据库、不联网；`--top` 反查会话名时只读打开消息/联系人库（不写）。给出按类别的占用
 * 与（可选）按会话的图片缓存排行。
 */
import type { Command } from 'commander'
import { parseCliInteger, runPythonCli } from '../cliHelpers.js'

export function registerStorageCommands(program: Command): void {
  program
    .command('storage')
    .description('微信数据目录磁盘占用盘点（只读，不写不联网）：按类别统计；--top 列图片缓存最大的会话（反查名字时只读开库）')
    .option('--top <number>', '图片缓存最大的 N 个会话（0=不列）', '0')
    .option('--json', '输出 JSON 格式（weflow-storage/v1）')
    .option('--save <path>', '把本次盘点存成快照 JSON（供下次 --diff 对比）')
    .option('--diff <baseline>', '与一份旧快照对比，输出总量/分类/会话增量（只读）')
    .action(async (opts) => {
      const top = parseCliInteger(opts.top, 'top', 0, 1000, opts.json)
      const args: string[] = []
      if (top > 0) args.push('--top', String(top))
      if (opts.json) args.push('--json')
      if (opts.save) args.push('--save', String(opts.save))
      if (opts.diff) args.push('--diff', String(opts.diff))

      await runPythonCli('storage.py', args, {
        json: !!opts.json,
        code: 'STORAGE_FAILED',
        humanLabel: '磁盘盘点失败',
        jsonMessage: '磁盘占用盘点不可用，请运行 check --json 检查配置',
        timeoutMs: 300_000,
      })
    })
}
