/**
 * 朋友圈（SNS）工具的分域实现：`get_sns` 的 timeline / users / stats / comments / media 五种模式。
 *
 * 为什么单独一个文件：`assistantTools.ts` 有"只许变小"的行数守卫（见 test/assistant-tools-split.ts），
 * 新代码按域放到分文件里。这里只依赖 `chatService`，不碰 god-file 的内部函数。
 *
 * **路径不外泄**：`media` 模式能拿到本机绝对路径（含账号目录名），而工具回话会进模型/外部客户端，
 * 所以这里只报"几张、多大、多长"，要看文件本身请走 CLI `sns media --tid <id> --out <目录>`。
 */
import { chatService } from './chatService.js'

const NL = String.fromCharCode(10)

function fontSize(w?: number, h?: number): string {
  return w && h ? ` ${w}x${h}` : ''
}

export async function handleSnsTool(args: Record<string, unknown>): Promise<string> {
  const mode = String(args.mode || 'timeline')

  if (mode === 'users') {
    // 谁常发朋友圈：本地把最近的时间线按发帖人聚合。**不新增出境**——数据本来就在这一条工具里。
    const r = await chatService.getSnsTimeline({ limit: 200 })
    if (!r.success || !r.timeline?.length) {
      return r.error ? `(朋友圈查询失败: ${r.error})` : '(朋友圈暂无缓存数据)'
    }
    const byAuthor = new Map<string, number>()
    for (const post of r.timeline) {
      const who = String(post.nickname || post.username || '未知')
      byAuthor.set(who, (byAuthor.get(who) ?? 0) + 1)
    }
    const ranked = [...byAuthor.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
    return `最近 ${r.timeline.length} 条朋友圈里，发得最多的：`
      + ranked.map(([who, n]) => `${NL}· ${who}：${n} 条`).join('')
  }

  if (mode === 'stats') {
    const r = await chatService.getSnsExportStats()
    if (!r.success) return `(朋友圈统计失败: ${r.error})`
    const d = r.data!
    return `朋友圈统计: 总动态 ${d.totalPosts} 条, 发布过动态的好友 ${d.totalFriends} 人`
      + `${d.myPosts != null ? `, 用户自己发过 ${d.myPosts} 条` : ''}`
  }

  if (mode === 'comments' || mode === 'media') {
    // 这一条动态的 tid：给了就用，没给就取时间线最新一条。
    let tid = String(args.tid || '').trim()
    if (!tid) {
      const latest = await chatService.getSnsTimeline({ limit: 1 })
      if (!latest.success || !latest.timeline?.length) {
        return latest.error ? `(朋友圈查询失败: ${latest.error})` : '(朋友圈暂无缓存数据)'
      }
      tid = String(latest.timeline[0].tid || '')
    }
    if (!tid) return '(缺少动态 id：先 timeline 模式拿到 tid)'

    if (mode === 'media') {
      const r = await chatService.getSnsMedia({ tid })
      if (!r.success) return `(媒体查询失败: ${r.error})`
      if (!r.total) return `这条动态没有媒体（tid ${tid}）`
      const kinds = (r.media || []).map((m: any) => {
        if (m.kind === 'video') {
          return `视频${m.resolved ? '' : '(未定位缓存)'}${m.video_duration ? ` ${m.video_duration}s` : ''}`
        }
        if (m.kind === 'image') {
          return `图片${fontSize(m.width, m.height)}${m.resolved ? '' : '(未定位缓存)'}`
        }
        return `其它(type ${m.type})`
      })
      return `动态 ${tid} 的媒体 ${r.resolved}/${r.total} 已定位：${NL}`
        + kinds.map(k => '· ' + k).join(NL)
        + `${NL}（要看文件本身，用 CLI: weflow-cli sns media --tid ${tid} --out <目录>）`
    }

    const r = await chatService.getSnsComments({ tid, limit: boundedLimit(args.limit) })
    if (!r.success) return `(评论查询失败: ${r.error})`
    const feed = (r.feeds || [])[0]
    if (!feed) return `这条动态没有缓存的评论或点赞（tid ${tid}）`
    const lines = (feed.comments || []).map((c: any) =>
      `· ${c.from_nickname || c.from_username}: ${String(c.text || '').slice(0, 60)}`)
    const likes = (feed.likes || []).map((l: any) => l.from_nickname || l.from_username).filter(Boolean)
    return [`动态 ${tid}：评论 ${feed.comment_count} 条，赞 ${feed.like_count} 个`, ...lines,
            likes.length ? `赞的人：${likes.slice(0, 15).join('、')}` : ''].filter(Boolean).join(NL)
  }

  const limit = boundedLimit(args.limit, 10, 20)
  const r = await chatService.getSnsTimeline({ limit })
  if (!r.success || !r.timeline?.length) {
    return r.error ? `(朋友圈查询失败: ${r.error})` : '(朋友圈暂无缓存数据)'
  }
  return `最新 ${r.timeline.length} 条朋友圈:${NL}` + r.timeline.slice(0, limit).map((p: any) => {
    const content = (p.content || '').replace(/\s+/g, ' ').slice(0, 100)
    return `· [${timeOf(p.create_time)}] ${p.nickname || p.username}: ${content}`
      + `${p.media_count ? ` [${p.media_count}图]` : ''}`
  }).join(NL)
}

/** 与 god-file 里 `boundedToolInteger` 同口径（那里是导出的，这里保留一份以免跨文件依赖内部实现） */
function boundedLimit(value: unknown, fallback = 20, maximum = 50): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(Math.floor(n), maximum)
}

function timeOf(ts: number): string {
  const d = new Date((Number(ts) || 0) * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
