/**
 * media_export 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { getPythonCommand } from '../../src/utils/python.js'
import { parseCliInteger } from '../cliHelpers.js'
import { resolvePackageRoot, resolveTalkerQuiet } from '../cliShared.js'
import { join } from 'path'

export function registerMediaExportCommands(program: Command): void {
  // ==================== media-export (本地缓存媒体解密导出) ====================
  // 与 `media`（用 hardlink.db 做 md5 精确匹配）分工不同：
  // 这个命令真的把 `msg/attach` 下的 .dat 解成图片、把 `msg/video` 的 mp4 复制出来。
  program
    .command('media-export')
    .description('解密本地缓存的图片（.dat V2）并复制视频；只读、不联网')
    .option('--since <YYYY-MM>', '起始月份')
    .option('--until <YYYY-MM>', '结束月份')
    .option('--out <dir>', '输出目录（默认 output/media）')
    .option('--workers <n>', '并发数', '6')
    .option('--limit <n>', '最多处理多少个 .dat（0=不限）', '0')
    .option('--no-video', '只导出图片，不复制视频')
    .option('--no-wxam', '不解码 WxAM 原图（只解明文缩略图）')
    .option('--talker <name-or-id>', '只导出这一个会话的图片缓存（昵称/备注/wxid/群 id）。'
      + '聊天已删但图片缓存还在时，用它找回残留图片；视频无法按会话归属，此模式只导图片。'
      + '只读你自己机器上未清理的缓存，不恢复已彻底删除的文件、不触碰他人数据')
    .option('--ffmpeg <path>', 'ffmpeg 路径（默认取环境变量 WEFLOW_FFMPEG 或 PATH）')
    .option('--dry-run', '只统计，不落盘')
    .option('--json', '输出 JSON')
    .action(async (opts) => {
      const { spawn } = await import('child_process')
      const script = join(resolvePackageRoot(), 'scripts', 'media_export.py')
      const args = [script]
      if (opts.talker) {
        // 会话可能已被删除：wxid/群 id 直接放行（不查库）；昵称/备注走联系人解析
        // （删聊天不删联系人，所以多数情况仍能按名字找到）。解析不到就提示直接给 id。
        const resolved = await resolveTalkerQuiet(String(opts.talker))
        if (!resolved.ok || !resolved.talker) {
          const msg = `无法解析会话「${opts.talker}」：${resolved.error || '未找到'}`
          if (opts.json) console.log(JSON.stringify({ success: false, code: 'TALKER_NOT_FOUND', error: msg }))
          else {
            console.error(chalk.red(msg))
            console.error(chalk.gray('聊天已删时可直接给 wxid 或群 id（contacts 里通常还查得到）：media-export --talker wxid_xxx'))
          }
          process.exit(1)
        }
        args.push('--talker', resolved.talker)
      }
      if (opts.since) args.push('--since', opts.since)
      if (opts.until) args.push('--until', opts.until)
      if (opts.out) args.push('--out', opts.out)
      args.push('--workers', String(parseCliInteger(opts.workers, 'workers', 1, 32, !!opts.json)))
      if (opts.limit && opts.limit !== '0') {
        args.push('--limit', String(parseCliInteger(opts.limit, 'limit', 1, 100000, !!opts.json)))
      }
      if (opts.video === false) args.push('--no-video')
      if (opts.wxam === false) args.push('--no-wxam')
      if (opts.ffmpeg) args.push('--ffmpeg', String(opts.ffmpeg))
      if (opts.dryRun) args.push('--dry-run')
      if (opts.json) args.push('--json')
      const child = spawn(getPythonCommand(), args, { stdio: 'inherit', windowsHide: true })
      child.on('exit', (code) => process.exit(code || 0))
    })
}
