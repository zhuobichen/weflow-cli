/**
 * Read-side chat visibility (issue #31).
 *
 * The existing whitelist/blacklist have **send** semantics: a blacklisted chat
 * can never be sent to, and an empty whitelist means "send to nobody". Read
 * visibility is opt-in via `readVisibility` so enabling it never silently
 * changes what can be sent or what existing users see:
 *
 *   off        no read filtering (default; exact old behaviour)
 *   blacklist  hide chats in blacklist; everything else visible
 *   whitelist  show only chats in whitelist, except chats in blacklist
 *              (blacklist always wins; empty whitelist shows nothing)
 *
 * Matching is by canonical wxid only. Display names / remarks are resolved to
 * the canonical talker before this layer sees them, so aliases and substrings
 * cannot bypass the filter.
 */
import { configService } from './configService.js'

export type ReadVisibilityMode = 'off' | 'blacklist' | 'whitelist'

export interface ReadVisibilityState {
  mode: ReadVisibilityMode
  allowed: Set<string>
  blocked: Set<string>
}

export function normalizeReadVisibilityMode(value: unknown): ReadVisibilityMode {
  const v = String(value ?? '').trim().toLowerCase()
  if (v === 'blacklist' || v === 'block' || v === 'deny') return 'blacklist'
  if (v === 'whitelist' || v === 'allow') return 'whitelist'
  return 'off'
}

function wxidSet(entries: Array<{ wxid?: string } | string> | string[] | undefined): Set<string> {
  const out = new Set<string>()
  for (const item of entries || []) {
    const id = typeof item === 'string' ? item : item?.wxid
    const clean = String(id || '').trim()
    if (clean) out.add(clean)
  }
  return out
}

export function getReadVisibilityState(): ReadVisibilityState {
  const mode = normalizeReadVisibilityMode(configService.get('readVisibility'))
  if (mode === 'off') return { mode, allowed: new Set(), blocked: new Set() }
  return {
    mode,
    allowed: wxidSet(configService.getWhitelistEntries()),
    blocked: wxidSet([...configService.getBlacklistEntries(), ...configService.getBlacklist()]),
  }
}

export function isTalkerVisible(talker: string, state: ReadVisibilityState = getReadVisibilityState()): boolean {
  if (state.mode === 'off') return true
  const id = String(talker || '').trim()
  // A missing talker is not a conversation; the caller's own existence checks
  // decide how to report it. Do not pretend a hidden chat exists.
  if (!id) return true
  if (state.blocked.has(id)) return false
  if (state.mode === 'whitelist') return state.allowed.has(id)
  return true
}

export function filterVisible<T>(
  items: T[] | undefined,
  getTalker: (item: T) => string | undefined,
  state: ReadVisibilityState = getReadVisibilityState(),
): T[] {
  if (!items || !items.length || state.mode === 'off') return items || []
  return items.filter(item => isTalkerVisible(String(getTalker(item) || ''), state))
}

/** One-line description for docs / diagnostics (never includes chat names). */
export function describeReadVisibility(state: ReadVisibilityState = getReadVisibilityState()): string {
  if (state.mode === 'off') return 'off（不按名单过滤）'
  return `${state.mode}（allow=${state.allowed.size}, block=${state.blocked.size}）`
}
