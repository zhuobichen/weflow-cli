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
    .description('微信数据目录磁盘占用盘点（只读）；--clean-plan/--clean-execute 可逆清理缓存；--list/--restore 管理隔离区')
    .option('--top <number>', '图片缓存最大的 N 个会话（0=不列）', '0')
    .option('--json', '输出 JSON 格式（weflow-storage/v1）')
    .option('--save <path>', '把本次盘点存成快照 JSON（供下次 --diff 对比）')
    .option('--diff <baseline>', '与一份旧快照对比，输出总量/分类/会话增量（只读）')
    .option('--db-status', '额外输出消息分片深度状态（只读：按库状态/条数/时间范围/解码异常/shard_errors）')
    .option('--clean-plan', '清理预览（只读）：列出超过 --older-than 天的 cache/ 文件（默认 30 天）')
    .option('--clean-execute', '把预览里的文件移入隔离区（可还原）；必须同时给 --yes')
    .option('--older-than <days>', '清理只看超过多少天的缓存（1-3650，默认 30）', '30')
    .option('--include-attach', '同时把 msg/attach 下超过天数的缩略图 _t.dat 纳入')
    .option('--list', '列出隔离区里的可还原记录')
    .option('--restore <id>', '从隔离区还原（latest = 最近一次）')
    .option('--yes', '配合 --clean-execute：确认执行')
    .action(async (opts) => {
      if (opts.cleanPlan || opts.cleanExecute || opts.list || opts.restore) {
        const older = parseCliInteger(opts.olderThan, 'older-than', 1, 3650, opts.json)
        const args: string[] = []
        if (opts.restore) args.push('--restore', String(opts.restore))
        else if (opts.list) args.push('--list')
        else if (opts.cleanExecute) args.push('--execute')
        else args.push('--plan')
        args.push('--older-than', String(older))
        if (opts.includeAttach) args.push('--include-attach')
        if (opts.yes) args.push('--yes')
        if (opts.json) args.push('--json')
        await runPythonCli('storage_clean.py', args, {
          json: !!opts.json,
          code: 'STORAGE_CLEAN_FAILED',
          humanLabel: '缓存清理失败',
          jsonMessage: '缓存清理不可用，请运行 check --json 检查配置',
          timeoutMs: 300_000,
        })
        return
      }
      const top = parseCliInteger(opts.top, 'top', 0, 1000, opts.json)
      const args: string[] = []
      if (top > 0) args.push('--top', String(top))
      if (opts.json) args.push('--json')
      if (opts.save) args.push('--save', String(opts.save))
      if (opts.diff) args.push('--diff', String(opts.diff))
      if (opts.dbStatus) args.push('--db-status')

      await runPythonCli('storage.py', args, {
        json: !!opts.json,
        code: 'STORAGE_FAILED',
        humanLabel: '磁盘盘点失败',
        jsonMessage: '磁盘占用盘点不可用，请运行 check --json 检查配置',
        timeoutMs: 300_000,
      })
    })
}
