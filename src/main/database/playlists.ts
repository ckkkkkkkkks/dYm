import { getDatabase } from './connection'
import type {
  PlaylistItemEntry,
  PlaylistItemRef,
  PlaylistItemType,
  PlaylistSummary
} from '../../shared/playlists'

export function listPlaylists(): PlaylistSummary[] {
  return getDatabase()
    .prepare(
      `SELECT
        p.id,
        p.name,
        p.description,
        p.created_at,
        p.updated_at,
        COUNT(pi.id) AS item_count,
        COALESCE(SUM(CASE WHEN pi.item_type = 'post' THEN 1 ELSE 0 END), 0) AS post_count,
        COALESCE(SUM(CASE WHEN pi.item_type = 'local' THEN 1 ELSE 0 END), 0) AS local_count
       FROM playlists p
       LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
       GROUP BY p.id
       ORDER BY p.updated_at DESC, p.id DESC`
    )
    .all() as PlaylistSummary[]
}

export function getPlaylistById(id: number): PlaylistSummary | undefined {
  return getDatabase()
    .prepare(
      `SELECT
        p.id,
        p.name,
        p.description,
        p.created_at,
        p.updated_at,
        COUNT(pi.id) AS item_count,
        COALESCE(SUM(CASE WHEN pi.item_type = 'post' THEN 1 ELSE 0 END), 0) AS post_count,
        COALESCE(SUM(CASE WHEN pi.item_type = 'local' THEN 1 ELSE 0 END), 0) AS local_count
       FROM playlists p
       LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
       WHERE p.id = ?
       GROUP BY p.id`
    )
    .get(id) as PlaylistSummary | undefined
}

export function createPlaylist(name: string, description = ''): PlaylistSummary {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('播单名称不能为空')
  const info = getDatabase()
    .prepare('INSERT INTO playlists (name, description) VALUES (?, ?)')
    .run(trimmed, description.trim())
  return getPlaylistById(Number(info.lastInsertRowid))!
}

export function updatePlaylist(
  id: number,
  patch: { name?: string; description?: string }
): PlaylistSummary | undefined {
  const fields: string[] = []
  const values: unknown[] = []
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim()
    if (!trimmed) throw new Error('播单名称不能为空')
    fields.push('name = ?')
    values.push(trimmed)
  }
  if (patch.description !== undefined) {
    fields.push('description = ?')
    values.push(patch.description.trim())
  }
  if (!fields.length) return getPlaylistById(id)
  fields.push("updated_at = strftime('%s', 'now')")
  values.push(id)
  getDatabase()
    .prepare(`UPDATE playlists SET ${fields.join(', ')} WHERE id = ?`)
    .run(...values)
  return getPlaylistById(id)
}

export function deletePlaylist(id: number): boolean {
  const info = getDatabase().prepare('DELETE FROM playlists WHERE id = ?').run(id)
  return info.changes > 0
}

export function addItemsToPlaylist(playlistId: number, items: PlaylistItemRef[]): number {
  if (!items.length) return 0
  const db = getDatabase()
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM playlist_items WHERE playlist_id = ?')
    .get(playlistId) as { m: number }
  let order = maxRow.m
  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO playlist_items (playlist_id, item_type, item_id, sort_order)
     VALUES (?, ?, ?, ?)`
  )
  const touchStmt = db.prepare(
    "UPDATE playlists SET updated_at = strftime('%s', 'now') WHERE id = ?"
  )
  let added = 0
  const run = db.transaction(() => {
    for (const item of items) {
      if (item.itemType !== 'post' && item.itemType !== 'local') continue
      order += 1
      const res = insertStmt.run(playlistId, item.itemType, item.itemId, order)
      if (res.changes > 0) added += 1
    }
    if (added > 0) touchStmt.run(playlistId)
  })
  run()
  return added
}

export function removeItemsFromPlaylist(playlistId: number, entryIds: number[]): number {
  if (!entryIds.length) return 0
  const placeholders = entryIds.map(() => '?').join(',')
  const db = getDatabase()
  const info = db
    .prepare(`DELETE FROM playlist_items WHERE playlist_id = ? AND id IN (${placeholders})`)
    .run(playlistId, ...entryIds)
  if (info.changes > 0) {
    db.prepare("UPDATE playlists SET updated_at = strftime('%s', 'now') WHERE id = ?").run(
      playlistId
    )
  }
  return info.changes
}

export function getPlaylistsForItem(itemType: PlaylistItemType, itemId: number): number[] {
  const rows = getDatabase()
    .prepare('SELECT playlist_id FROM playlist_items WHERE item_type = ? AND item_id = ?')
    .all(itemType, itemId) as { playlist_id: number }[]
  return rows.map((r) => r.playlist_id)
}

export interface RawPlaylistItemRow {
  id: number
  playlist_id: number
  item_type: PlaylistItemType
  item_id: number
  sort_order: number
  added_at: number
  post_desc: string | null
  post_caption: string | null
  post_nickname: string | null
  post_rating: string | null
  post_duration: number | null
  post_aweme_type: number | null
  post_sec_uid: string | null
  post_folder_name: string | null
  post_exists: number | null
  local_title: string | null
  local_folder: string | null
  local_rating: string | null
  local_duration: number | null
  local_cover_path: string | null
  local_file_path: string | null
  local_file_missing: number | null
  local_exists: number | null
}

export function listPlaylistItemRows(playlistId: number): RawPlaylistItemRow[] {
  return getDatabase()
    .prepare(
      `SELECT
        pi.id,
        pi.playlist_id,
        pi.item_type,
        pi.item_id,
        pi.sort_order,
        pi.added_at,
        p.desc AS post_desc,
        p.caption AS post_caption,
        p.nickname AS post_nickname,
        p.rating AS post_rating,
        p.duration AS post_duration,
        p.aweme_type AS post_aweme_type,
        p.sec_uid AS post_sec_uid,
        p.folder_name AS post_folder_name,
        p.id AS post_exists,
        lv.title AS local_title,
        lv.folder AS local_folder,
        lv.rating AS local_rating,
        lv.duration AS local_duration,
        lv.cover_path AS local_cover_path,
        lv.file_path AS local_file_path,
        lv.file_missing AS local_file_missing,
        lv.id AS local_exists
       FROM playlist_items pi
       LEFT JOIN posts p ON pi.item_type = 'post' AND p.id = pi.item_id
       LEFT JOIN local_videos lv ON pi.item_type = 'local' AND lv.id = pi.item_id
       WHERE pi.playlist_id = ?
       ORDER BY pi.sort_order ASC, pi.id ASC`
    )
    .all(playlistId) as RawPlaylistItemRow[]
}

export function reorderPlaylistItems(playlistId: number, orderedEntryIds: number[]): void {
  if (!orderedEntryIds.length) return
  const db = getDatabase()
  const stmt = db.prepare(
    'UPDATE playlist_items SET sort_order = ? WHERE playlist_id = ? AND id = ?'
  )
  const run = db.transaction(() => {
    orderedEntryIds.forEach((entryId, index) => {
      stmt.run(index + 1, playlistId, entryId)
    })
    db.prepare("UPDATE playlists SET updated_at = strftime('%s', 'now') WHERE id = ?").run(
      playlistId
    )
  })
  run()
}

export function mapRawPlaylistRow(
  row: RawPlaylistItemRow,
  toUrl: (p: string) => string,
  findPostCover: (secUid: string, folderName: string) => string | null
): PlaylistItemEntry {
  if (row.item_type === 'post') {
    const exists = row.post_exists != null
    const coverPath =
      exists && row.post_sec_uid && row.post_folder_name
        ? findPostCover(row.post_sec_uid, row.post_folder_name)
        : null
    return {
      id: row.id,
      playlist_id: row.playlist_id,
      item_type: 'post',
      item_id: row.item_id,
      sort_order: row.sort_order,
      added_at: row.added_at,
      title: exists ? row.post_desc || row.post_caption || '无标题抖音作品' : '（作品已删除）',
      subtitle: exists ? `@${row.post_nickname || '未知作者'}` : '已失效',
      rating: row.post_rating || '',
      duration: row.post_duration || 0,
      aweme_type: row.post_aweme_type ?? 0,
      sec_uid: row.post_sec_uid || undefined,
      folder_name: row.post_folder_name || undefined,
      cover_url_path: coverPath || undefined,
      missing: !exists
    }
  }
  const exists = row.local_exists != null
  return {
    id: row.id,
    playlist_id: row.playlist_id,
    item_type: 'local',
    item_id: row.item_id,
    sort_order: row.sort_order,
    added_at: row.added_at,
    title: exists ? row.local_title || '未命名本地视频' : '（本地记录已移除）',
    subtitle: exists ? row.local_folder || '' : '已失效',
    rating: row.local_rating || '',
    duration: row.local_duration || 0,
    cover_url_path: exists && row.local_cover_path ? toUrl(row.local_cover_path) : undefined,
    file_url_path: exists && row.local_file_path ? toUrl(row.local_file_path) : undefined,
    missing: !exists || Boolean(row.local_file_missing)
  }
}
