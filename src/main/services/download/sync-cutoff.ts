import { getDatabase, getSetting } from '../../database'

export const SYNC_ONLY_AFTER_LATEST_KEY = 'sync_only_after_latest'

/**
 * 连续遇到这么多条早于起始时间的作品后提前结束翻页。
 * 抖音/快手主页顶部允许置顶 1~3 条旧作品，留出 5 条缓冲可避免被置顶旧视频误杀。
 */
export const OLDER_STREAK_STOP_THRESHOLD = 5

export function isSyncOnlyAfterLatestEnabled(): boolean {
  return getSetting(SYNC_ONLY_AFTER_LATEST_KEY) === 'true'
}

/**
 * 把各平台/历史库里的作品发布时间字符串或时间戳统一解析成秒级 Unix 时间戳。
 * 支持：
 * - 秒级/毫秒级数字或纯数字字符串
 * - polydl 格式：`2024-01-02 03-04-05`
 * - 标准格式：`2024-01-02 03:04:05` / `2024-01-02T03:04:05`
 * - 仅日期：`2024-01-02` / `20240102`
 */
export function parseCreateTimeToUnix(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null
    return raw > 1e11 ? Math.floor(raw / 1000) : Math.floor(raw)
  }

  const text = raw.trim()
  if (!text) return null

  if (/^\d{10,13}$/.test(text)) {
    const n = Number(text)
    if (!Number.isFinite(n) || n <= 0) return null
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n)
  }

  const fullMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2})[-:](\d{2})[-:](\d{2})/.exec(text)
  if (fullMatch) {
    const [, y, mo, d, h, mi, s] = fullMatch.map(Number)
    const ms = new Date(y, mo - 1, d, h, mi, s).getTime()
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
  }

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (dateMatch) {
    const [, y, mo, d] = dateMatch.map(Number)
    const ms = new Date(y, mo - 1, d, 0, 0, 0).getTime()
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
  }

  const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  if (compactMatch) {
    const [, y, mo, d] = compactMatch.map(Number)
    const ms = new Date(y, mo - 1, d, 0, 0, 0).getTime()
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
  }

  const parsed = Date.parse(text)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed / 1000) : null
}

/** 取该创作者已入库作品中发布时间最新的一条（秒级 Unix 时间戳；无已下载作品返回 0） */
export function getLatestDownloadedPostTime(userId: number): number {
  const rows = getDatabase()
    .prepare('SELECT create_time FROM posts WHERE user_id = ?')
    .all(userId) as { create_time: string | null }[]
  let latest = 0
  for (const row of rows) {
    const ts = parseCreateTimeToUnix(row.create_time)
    if (ts !== null && ts > latest) latest = ts
  }
  return latest
}

/**
 * 计算本次同步该创作者的有效起始时间戳（秒；0 表示不限发布时间）：
 * - user.sync_after_time === -1：强制同步全部历史（覆盖全局开关）
 * - user.sync_after_time > 0：仅同步该时间及之后发布的作品
 * - user.sync_after_time === 0（默认）：若全局开启「仅同步新发布作品」，自动取本地最新已下载作品发布时间
 */
export function resolveUserSyncCutoff(user: {
  id: number
  sync_after_time?: number | null
}): number {
  const explicit = Number(user.sync_after_time ?? 0)
  if (explicit === -1) return 0
  if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit)
  if (isSyncOnlyAfterLatestEnabled()) {
    return getLatestDownloadedPostTime(user.id)
  }
  return 0
}
