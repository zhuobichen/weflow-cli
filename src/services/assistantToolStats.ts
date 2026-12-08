/**
 * `get_stats` 的会话计数（从 `assistantTools` 的 `case 'get_stats'` 里抽出来的纯函数）。
 *
 * 为什么要拆出来：`assistantTools.ts` 有"只许变小"的行数守卫，而这段逻辑
 * （"群聊"到底怎么算）本身值得单测——两条判据都得认：
 *
 * - `type === 1`：`chatService.listSessions` 在多数调用点会给这个字段；
 * - 用户名带 `@chatroom`：另一些调用点只给用户名（实测同一次运行里两种都出现过）。
 *
 * 只认第一条会漏数（"我有几个群"答成 0），只认第二条会在 3.x 的私聊昵称里误判，
 * 所以两条一起用：任一成立即群。
 */
export interface SessionBreakdown {
  total: number
  groups: number
  privates: number
}

export function sessionBreakdown(sessions: Array<{ type?: unknown; username?: unknown }>): SessionBreakdown {
  const total = sessions.length
  const groups = sessions.filter(s => s?.type === 1 || String(s?.username ?? '').includes('@chatroom')).length
  return { total, groups, privates: total - groups }
}
