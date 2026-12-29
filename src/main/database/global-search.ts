import { getDatabase } from './connection'
import type {
  GlobalSearchCreatorHit,
  GlobalSearchLocalHit,
  GlobalSearchPlaylistHit,
  GlobalSearchPostHit,
  GlobalSearchResult,
  GlobalSearchTagHit
} from '../../shared/search'

export function runGlobalSearch(rawQuery: string, limitPerGroup = 8): GlobalSearchResult {
  const q = rawQuery.trim()
  if (!q) {
    return { creators: [], posts: [], localVideos: [], playlists: [], tags: [] }
  }
  const db = getDatabase()
  const like = `%${q}%`
  const limit = Math.min(20, Math.max(1, limitPerGroup))

  const creators = db
    .prepare(
      `SELECT id, sec_uid, COALESCE(nickname, '') AS nickname, COALESCE(remark, '') AS remark,
              COALESCE(rating, '') AS rating, COALESCE(downloaded_count, 0) AS downloaded_count
       FROM users
       WHERE nickname LIKE ? OR remark LIKE ? OR sec_uid LIKE ?
       ORDER BY downloaded_count DESC, id DESC
       LIMIT ?`
    )
    .all(like, like, like, limit) as GlobalSearchCreatorHit[]

  const posts = db
    .prepare(
      `SELECT id, aweme_id, sec_uid, COALESCE(nickname, '') AS nickname,
              COALESCE(NULLIF(desc, ''), COALESCE(caption, '')) AS desc,
              COALESCE(aweme_type, 0) AS aweme_type,
              COALESCE(rating, '') AS rating,
              COALESCE(folder_name, '') AS folder_name
       FROM posts
       WHERE desc LIKE ? OR caption LIKE ? OR nickname LIKE ? OR manual_tags LIKE ? OR analysis_tags LIKE ?
       ORDER BY downloaded_at DESC, id DESC
       LIMIT ?`
    )
    .all(like, like, like, like, like, limit) as GlobalSearchPostHit[]

  const localRows = db
    .prepare(
      `SELECT id, title, folder, COALESCE(rating, '') AS rating,
              COALESCE(duration, 0) AS duration, COALESCE(file_missing, 0) AS file_missing
       FROM local_videos
       WHERE title LIKE ? OR folder LIKE ? OR remark LIKE ? OR manual_tags LIKE ? OR analysis_tags LIKE ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(like, like, like, like, like, limit) as Array<{
    id: number
    title: string
    folder: string
    rating: string
    duration: number
    file_missing: number
  }>

  const localVideos: GlobalSearchLocalHit[] = localRows.map((r) => ({
    ...r,
    file_missing: Boolean(r.file_missing)
  }))

  const playlists = db
    .prepare(
      `SELECT p.id, p.name, p.description, COUNT(pi.id) AS item_count
       FROM playlists p
       LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
       WHERE p.name LIKE ? OR p.description LIKE ?
       GROUP BY p.id
       ORDER BY p.updated_at DESC
       LIMIT ?`
    )
    .all(like, like, limit) as GlobalSearchPlaylistHit[]

  const tags = db
    .prepare(
      `SELECT t.name, COUNT(DISTINCT pt.post_id) AS count
       FROM tags t
       LEFT JOIN post_tags pt ON pt.tag_id = t.id
       WHERE t.name LIKE ?
       GROUP BY t.id
       ORDER BY count DESC
       LIMIT ?`
    )
    .all(like, limit) as GlobalSearchTagHit[]

  return { creators, posts, localVideos, playlists, tags }
}
