import { getDatabase } from './connection'
import type { MediaBookmark, MediaBookmarkItemType } from '../../shared/bookmarks'

export function listMediaBookmarks(
  itemType: MediaBookmarkItemType,
  itemId: number
): MediaBookmark[] {
  return getDatabase()
    .prepare(
      `SELECT id, item_type, item_id, time_sec, label, created_at
       FROM media_bookmarks
       WHERE item_type = ? AND item_id = ?
       ORDER BY time_sec ASC, id ASC`
    )
    .all(itemType, itemId) as MediaBookmark[]
}

export function addMediaBookmark(
  itemType: MediaBookmarkItemType,
  itemId: number,
  timeSec: number,
  label = ''
): MediaBookmark {
  const safeSec = Number.isFinite(timeSec) && timeSec >= 0 ? Math.round(timeSec * 10) / 10 : 0
  const info = getDatabase()
    .prepare(
      `INSERT INTO media_bookmarks (item_type, item_id, time_sec, label)
       VALUES (?, ?, ?, ?)`
    )
    .run(itemType, itemId, safeSec, label.trim())
  return getDatabase()
    .prepare(
      'SELECT id, item_type, item_id, time_sec, label, created_at FROM media_bookmarks WHERE id = ?'
    )
    .get(Number(info.lastInsertRowid)) as MediaBookmark
}

export function deleteMediaBookmark(id: number): boolean {
  const info = getDatabase().prepare('DELETE FROM media_bookmarks WHERE id = ?').run(id)
  return info.changes > 0
}
