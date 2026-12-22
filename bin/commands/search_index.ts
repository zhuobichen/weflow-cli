/**
 * index 命令域：本地补充索引（FTS5）管理（生态调研 P1-3）。
 *
 * 索引覆盖微信自带 FTS 漏掉的纯媒体/文件/引用等消息；SQLite FTS5 + 自定义 CJK token，
 * 按分片签名增量更新。索引是本地明文缓存（`~/.weflow-cli/search-index.db`，权限 0600），
 * 不是原库副本；`WEFLOW_INDEX_DIR` 可改目录。
 */
import type { Command } from 'commander'
import { runPythonCli } from '../cliHelpers.js'

export function registerIndexCommands(program: Command): void {
  const indexCmd = program
    .command('index')
    .description('本地补充索引（FTS5，覆盖微信 FTS 漏掉的纯媒体/文件消息；增量更新）')

  indexCmd
    .command('status')
    .description('查看补充索引状态（行数/更新时间/是否过期/跳过的分片）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      await runPythonCli('search_index.py', ['--status', ...(opts.json ? ['--json'] : [])], {
        json: !!opts.json,
        code: 'INDEX_STATUS_FAILED',
        humanLabel: '查看索引状态失败',
        jsonMessage: '查看索引状态失败',
        timeoutMs: 120_000,
      })
    })

  indexCmd
    .command('build')
    .description('建立或增量更新补充索引（按分片 mtime/size/WAL 增量；首次/版本升级/--force 全量）')
    .option('--force', '强制全量重建')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const args = ['--build']
      if (opts.force) args.push('--force')
      if (opts.json) args.push('--json')
      await runPythonCli('search_index.py', args, {
        json: !!opts.json,
        code: 'INDEX_BUILD_FAILED',
        humanLabel: '建立索引失败',
        jsonMessage: '建立索引失败',
        timeoutMs: 900_000,
      })
    })

  indexCmd
    .command('clear')
    .description('删除本地补充索引文件')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      await runPythonCli('search_index.py', ['--clear', ...(opts.json ? ['--json'] : [])], {
        json: !!opts.json,
        code: 'INDEX_CLEAR_FAILED',
        humanLabel: '清除索引失败',
        jsonMessage: '清除索引失败',
        timeoutMs: 60_000,
      })
    })
}
