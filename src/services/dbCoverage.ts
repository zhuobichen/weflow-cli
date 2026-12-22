/**
 * 逐库密钥/可读性覆盖（P1-5）：`check --json` 的 `coverage` 字段与 `--fix` 的建议依据。
 *
 * 纯函数：只根据传入的配置值、文件是否存在/大小、客户端版本算，不读盘、不调 Python，
 * 也不在结果里包含任何数据库路径或密钥值。状态：
 * - `no_databases`：没配置路径，或配置的库文件不存在
 * - `incomplete_header`：库文件存在但过小（< 4096 字节，尚未完成初始化/写了一半）
 * - `missing_key`：库在但没有可用的密钥（消息/联系人/朋友圈要 key+salt，收藏要 key 或 passphrase）
 * - `stale_key`：密钥格式异常，或配置的微信主版本与当前客户端主版本不一致（可能已过期）
 * - `ready`：路径与密钥都齐，可尝试读取
 */
export type CoverageState = 'ready' | 'missing_key' | 'stale_key' | 'incomplete_header' | 'no_databases'

export type CoverageDbId = 'message' | 'contact' | 'sns' | 'favorites'

export interface DbCoverageInput {
  clientVersion?: string | null
  dataVersion?: string
  providerCount?: number
  dbs: {
    message?: DbEntryInput
    contact?: DbEntryInput
    sns?: DbEntryInput
    favorites?: FavoritesEntryInput
  }
}

export interface DbEntryInput {
  path?: string
  exists?: boolean
  size?: number | null
  key?: string
  salt?: string
  /** 可选：调用方已判断头部不完整 */
  incompleteHeader?: boolean
}

export interface FavoritesEntryInput {
  path?: string
  exists?: boolean
  size?: number | null
  key?: string
  passphrase?: string
  incompleteHeader?: boolean
}

export interface DbCoverageEntry {
  db: CoverageDbId
  state: CoverageState
  note: string
}

const KEY_RE = /^[0-9a-fA-F]{64}$/
const SALT_RE = /^[0-9a-fA-F]{8,64}$/
const ORDER: CoverageDbId[] = ['message', 'contact', 'sns', 'favorites']

function majorOf(version: string | null | undefined): string {
  const m = String(version || '').trim().match(/^(\d+)/)
  return m ? m[1] : ''
}

function inspect(
  db: CoverageDbId,
  cfg: (DbEntryInput | FavoritesEntryInput) | undefined,
  input: DbCoverageInput,
): DbCoverageEntry {
  const entry = cfg || {}
  if (!entry.path) {
    return { db, state: 'no_databases', note: '未配置数据库路径（先运行 weflow-cli init）' }
  }
  if (entry.exists === false) {
    return { db, state: 'no_databases', note: '配置的数据库文件不存在（检查路径或微信是否迁移）' }
  }
  if (entry.incompleteHeader || (typeof entry.size === 'number' && entry.size < 4096)) {
    return { db, state: 'incomplete_header', note: '数据库文件不完整或尚未完成初始化' }
  }
  const hasKey = db === 'favorites'
    ? Boolean(('key' in entry && entry.key) || ('passphrase' in entry && entry.passphrase))
    : Boolean(('key' in entry && entry.key) && ('salt' in entry && entry.salt))
  if (!hasKey) {
    const providers = input.providerCount || 0
    return {
      db,
      state: 'missing_key',
      note: providers > 0
        ? `缺少密钥（已配置 ${providers} 个 keyProviders，可运行 weflow-cli key-provider resolve）`
        : '缺少密钥（运行 weflow-cli init 或 dbkey）',
    }
  }
  if (db !== 'favorites') {
    const key = String(('key' in entry && entry.key) || '').trim()
    const salt = String(('salt' in entry && entry.salt) || '').trim()
    if (key && !KEY_RE.test(key)) {
      return { db, state: 'stale_key', note: '密钥格式异常（重新运行 weflow-cli init / dbkey）' }
    }
    if (salt && !SALT_RE.test(salt)) {
      return { db, state: 'stale_key', note: '盐值格式异常（重新运行 weflow-cli init / dbkey）' }
    }
  } else {
    const key = String(('key' in entry && entry.key) || '').trim()
    if (key && !KEY_RE.test(key)) {
      return { db, state: 'stale_key', note: '密钥格式异常（重新运行 weflow-cli init / dbkey）' }
    }
  }
  if (db === 'message') {
    const configuredMajor = majorOf(input.dataVersion)
    const clientMajor = majorOf(input.clientVersion)
    if (configuredMajor && clientMajor && configuredMajor !== clientMajor) {
      return { db, state: 'stale_key', note: `配置的微信主版本（${configuredMajor}.x）与当前客户端（${clientMajor}.x）不一致，密钥可能已过期` }
    }
  }
  return { db, state: 'ready', note: '路径与密钥已配置' }
}

export function buildDbCoverage(input: DbCoverageInput): DbCoverageEntry[] {
  return ORDER.map(db => inspect(db, input.dbs[db], input))
}
