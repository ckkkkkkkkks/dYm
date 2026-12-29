import { getDatabase } from './connection'
import { normalizeRating } from '../../shared/rating'
import type { AnalysisChapter, TranscriptSegment } from '../../shared/analysis'
import type { LocalVideoAnalysisStatus } from '../../shared/local-videos'

export interface DbLocalVideoRow {
  id: number
  file_path: string
  title: string
  folder: string
  cover_path: string
  file_size: number
  file_hash: string
  file_missing: number
  duration: number
  width: number
  height: number
  rating: string
  manual_tags: string | null
  remark: string | null
  last_position: number
  play_count: number
  last_played_at: number
  video_codec: string
  audio_codec: string
  pix_fmt: string
  analysis_status: LocalVideoAnalysisStatus
  analysis_error: string | null
  analysis_model: string | null
  analysis_summary: string | null
  analysis_content: string | null
  analysis_category: string | null
  analysis_scene: string | null
  analysis_content_level: number | null
  analysis_tags: string | null
  analysis_chapters: string | null
  analysis_transcript: string | null
  analyzed_at: number | null
  created_at: number
  updated_at: number
}

/** 轻量列表行（跳过大字段 analysis_content / analysis_chapters / analysis_transcript） */
export type DbLocalVideoSummaryRow = Omit<
  DbLocalVideoRow,
  'analysis_content' | 'analysis_chapters' | 'analysis_transcript'
>

export interface CreateLocalVideoInput {
  file_path: string
  title: string
  folder: string
  cover_path?: string
  file_size?: number
  file_hash?: string
  duration?: number
  width?: number
  height?: number
}

export interface SaveLocalVideoAnalysisInput {
  model: string
  summary: string
  content: string
  category: string
  scene: string
  contentLevel: number
  tags: string[]
  chapters: AnalysisChapter[]
  transcript: TranscriptSegment[]
  duration?: number
  width?: number
  height?: number
}

const SUMMARY_COLUMNS = `
  id, file_path, title, folder, cover_path, file_size, file_hash, file_missing,
  duration, width, height, rating, manual_tags, remark, last_position,
  play_count, last_played_at,
  video_codec, audio_codec, pix_fmt,
  analysis_status, analysis_error, analysis_model, analysis_summary,
  analysis_category, analysis_scene, analysis_content_level, analysis_tags,
  analyzed_at, created_at, updated_at
`

export function listLocalVideoSummaryRows(): DbLocalVideoSummaryRow[] {
  return getDatabase()
    .prepare(`SELECT ${SUMMARY_COLUMNS} FROM local_videos ORDER BY created_at DESC, id DESC`)
    .all() as DbLocalVideoSummaryRow[]
}

export function listLocalVideoRows(): DbLocalVideoRow[] {
  return getDatabase()
    .prepare('SELECT * FROM local_videos ORDER BY created_at DESC, id DESC')
    .all() as DbLocalVideoRow[]
}

export function getLocalVideoRowById(id: number): DbLocalVideoRow | undefined {
  return getDatabase()
    .prepare('SELECT * FROM local_videos WHERE id = ?')
    .get(id) as DbLocalVideoRow | undefined
}

export function getLocalVideoRowByPath(filePath: string): DbLocalVideoRow | undefined {
  return getDatabase()
    .prepare('SELECT * FROM local_videos WHERE file_path = ?')
    .get(filePath) as DbLocalVideoRow | undefined
}

export function insertLocalVideo(input: CreateLocalVideoInput): DbLocalVideoRow {
  const db = getDatabase()
  const info = db
    .prepare(
      `INSERT INTO local_videos (file_path, title, folder, cover_path, file_size, file_hash, file_missing, duration, width, height)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    )
    .run(
      input.file_path,
      input.title,
      input.folder,
      input.cover_path || '',
      input.file_size || 0,
      input.file_hash || '',
      input.duration || 0,
      input.width || 0,
      input.height || 0
    )
  return getLocalVideoRowById(Number(info.lastInsertRowid))!
}

export function relocateLocalVideo(
  id: number,
  next: { file_path: string; title: string; folder: string; file_size?: number; file_hash?: string }
): DbLocalVideoRow | undefined {
  getDatabase()
    .prepare(
      `UPDATE local_videos
       SET file_path = ?,
           title = ?,
           folder = ?,
           file_missing = 0,
           file_size = CASE WHEN ? > 0 THEN ? ELSE file_size END,
           file_hash = CASE WHEN ? != '' THEN ? ELSE file_hash END,
           updated_at = strftime('%s', 'now')
       WHERE id = ?`
    )
    .run(
      next.file_path,
      next.title,
      next.folder,
      next.file_size ?? 0,
      next.file_size ?? 0,
      next.file_hash ?? '',
      next.file_hash ?? '',
      id
    )
  return getLocalVideoRowById(id)
}

export function updateLocalVideoMeta(
  id: number,
  patch: {
    cover_path?: string
    duration?: number
    width?: number
    height?: number
    file_size?: number
    file_hash?: string
    file_missing?: boolean
    video_codec?: string
    audio_codec?: string
    pix_fmt?: string
  }
): void {
  const fields: string[] = []
  const values: unknown[] = []
  if (patch.cover_path !== undefined) {
    fields.push('cover_path = ?')
    values.push(patch.cover_path)
  }
  if (patch.duration !== undefined) {
    fields.push('duration = ?')
    values.push(patch.duration)
  }
  if (patch.width !== undefined) {
    fields.push('width = ?')
    values.push(patch.width)
  }
  if (patch.height !== undefined) {
    fields.push('height = ?')
    values.push(patch.height)
  }
  if (patch.file_size !== undefined) {
    fields.push('file_size = ?')
    values.push(patch.file_size)
  }
  if (patch.file_hash !== undefined) {
    fields.push('file_hash = ?')
    values.push(patch.file_hash)
  }
  if (patch.file_missing !== undefined) {
    fields.push('file_missing = ?')
    values.push(patch.file_missing ? 1 : 0)
  }
  if (patch.video_codec !== undefined) {
    fields.push('video_codec = ?')
    values.push(patch.video_codec)
  }
  if (patch.audio_codec !== undefined) {
    fields.push('audio_codec = ?')
    values.push(patch.audio_codec)
  }
  if (patch.pix_fmt !== undefined) {
    fields.push('pix_fmt = ?')
    values.push(patch.pix_fmt)
  }
  if (!fields.length) return
  fields.push("updated_at = strftime('%s', 'now')")
  values.push(id)
  getDatabase()
    .prepare(`UPDATE local_videos SET ${fields.join(', ')} WHERE id = ?`)
    .run(...values)
}

export function batchUpdateLocalVideoMissingFlags(
  missingIds: number[],
  presentIds: number[]
): void {
  const db = getDatabase()
  const run = db.transaction(() => {
    const stmt = db.prepare('UPDATE local_videos SET file_missing = ? WHERE id = ?')
    for (const id of missingIds) stmt.run(1, id)
    for (const id of presentIds) stmt.run(0, id)
  })
  run()
}

export function setLocalVideoRating(id: number, rating: string): DbLocalVideoRow | undefined {
  const normalized = normalizeRating(rating)
  getDatabase()
    .prepare(
      "UPDATE local_videos SET rating = ?, updated_at = strftime('%s', 'now') WHERE id = ?"
    )
    .run(normalized, id)
  return getLocalVideoRowById(id)
}

export function batchSetLocalVideoRating(ids: number[], rating: string): number {
  if (!ids.length) return 0
  const normalized = normalizeRating(rating)
  const placeholders = ids.map(() => '?').join(',')
  const info = getDatabase()
    .prepare(
      `UPDATE local_videos SET rating = ?, updated_at = strftime('%s', 'now') WHERE id IN (${placeholders})`
    )
    .run(normalized, ...ids)
  return info.changes
}

function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const t = String(raw || '').trim()
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out
}

export function setLocalVideoManualTags(id: number, tags: string[]): DbLocalVideoRow | undefined {
  const cleaned = cleanTags(tags)
  getDatabase()
    .prepare(
      "UPDATE local_videos SET manual_tags = ?, updated_at = strftime('%s', 'now') WHERE id = ?"
    )
    .run(JSON.stringify(cleaned), id)
  return getLocalVideoRowById(id)
}

export function batchAddLocalVideoManualTags(ids: number[], addTags: string[]): number {
  const toAdd = cleanTags(addTags)
  if (!ids.length || !toAdd.length) return 0
  const db = getDatabase()
  const selectStmt = db.prepare('SELECT id, manual_tags FROM local_videos WHERE id = ?')
  const updateStmt = db.prepare(
    "UPDATE local_videos SET manual_tags = ?, updated_at = strftime('%s', 'now') WHERE id = ?"
  )
  let changed = 0
  const run = db.transaction(() => {
    for (const id of ids) {
      const row = selectStmt.get(id) as { id: number; manual_tags: string | null } | undefined
      if (!row) continue
      let existing: string[] = []
      try {
        existing = row.manual_tags ? (JSON.parse(row.manual_tags) as string[]) : []
      } catch {
        existing = []
      }
      const merged = cleanTags([...existing, ...toAdd])
      updateStmt.run(JSON.stringify(merged), id)
      changed++
    }
  })
  run()
  return changed
}

export function setLocalVideoRemark(id: number, remark: string): DbLocalVideoRow | undefined {
  getDatabase()
    .prepare(
      "UPDATE local_videos SET remark = ?, updated_at = strftime('%s', 'now') WHERE id = ?"
    )
    .run(remark.trim(), id)
  return getLocalVideoRowById(id)
}

export function setLocalVideoLastPosition(id: number, seconds: number): void {
  const normalized = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  getDatabase()
    .prepare('UPDATE local_videos SET last_position = ? WHERE id = ?')
    .run(normalized, id)
}

export function recordLocalVideoPlay(id: number): { play_count: number; last_played_at: number } {
  const now = Math.floor(Date.now() / 1000)
  const db = getDatabase()
  db.prepare(
    'UPDATE local_videos SET play_count = COALESCE(play_count, 0) + 1, last_played_at = ? WHERE id = ?'
  ).run(now, id)
  const row = db
    .prepare('SELECT play_count, last_played_at FROM local_videos WHERE id = ?')
    .get(id) as { play_count: number; last_played_at: number } | undefined
  return row ?? { play_count: 1, last_played_at: now }
}

export function setLocalVideoAnalysisStatus(
  id: number,
  status: LocalVideoAnalysisStatus,
  error: string | null = null
): void {
  getDatabase()
    .prepare(
      `UPDATE local_videos
       SET analysis_status = ?, analysis_error = ?, updated_at = strftime('%s', 'now')
       WHERE id = ?`
    )
    .run(status, error, id)
}

export function saveLocalVideoAnalysis(id: number, input: SaveLocalVideoAnalysisInput): void {
  const now = Date.now()
  getDatabase()
    .prepare(
      `UPDATE local_videos
       SET analysis_status = 'done',
           analysis_error = NULL,
           analysis_model = ?,
           analysis_summary = ?,
           analysis_content = ?,
           analysis_category = ?,
           analysis_scene = ?,
           analysis_content_level = ?,
           analysis_tags = ?,
           analysis_chapters = ?,
           analysis_transcript = ?,
           duration = CASE WHEN ? > 0 THEN ? ELSE duration END,
           width = CASE WHEN ? > 0 THEN ? ELSE width END,
           height = CASE WHEN ? > 0 THEN ? ELSE height END,
           analyzed_at = ?,
           updated_at = strftime('%s', 'now')
       WHERE id = ?`
    )
    .run(
      input.model,
      input.summary,
      input.content,
      input.category,
      input.scene,
      input.contentLevel,
      JSON.stringify(input.tags),
      JSON.stringify(input.chapters),
      JSON.stringify(input.transcript),
      input.duration ?? 0,
      input.duration ?? 0,
      input.width ?? 0,
      input.width ?? 0,
      input.height ?? 0,
      input.height ?? 0,
      now,
      id
    )
}

export function resetStaleLocalVideoAnalysis(): void {
  getDatabase().exec(
    "UPDATE local_videos SET analysis_status = 'idle' WHERE analysis_status = 'analyzing'"
  )
}

export function deleteLocalVideoRows(ids: number[]): DbLocalVideoRow[] {
  if (!ids.length) return []
  const placeholders = ids.map(() => '?').join(',')
  const db = getDatabase()
  const rows = db
    .prepare(`SELECT * FROM local_videos WHERE id IN (${placeholders})`)
    .all(...ids) as DbLocalVideoRow[]
  db.prepare(`DELETE FROM local_videos WHERE id IN (${placeholders})`).run(...ids)
  return rows
}

/** 文件夹重命名后，把该目录及其所有子目录下记录的 folder 和 file_path 原子批量替换成新前缀 */
export function renameLocalFolderRows(oldPath: string, newPath: string, sepChar: string): number {
  const db = getDatabase()
  const rows = listLocalVideoSummaryRows()
  const oldLower = oldPath.toLowerCase()
  const prefixLower = oldLower + sepChar.toLowerCase()

  const affected = rows.filter((row) => {
    const folderLower = row.folder.toLowerCase()
    return folderLower === oldLower || folderLower.startsWith(prefixLower)
  })
  if (affected.length === 0) return 0

  const updateStmt = db.prepare(
    `UPDATE local_videos
     SET file_path = ?, folder = ?, updated_at = strftime('%s', 'now')
     WHERE id = ?`
  )
  const deleteStmt = db.prepare('DELETE FROM local_videos WHERE id = ?')
  const findByPathStmt = db.prepare('SELECT id FROM local_videos WHERE file_path = ?')

  const affectedIds = new Set(affected.map((r) => r.id))

  const run = db.transaction(() => {
    for (const row of affected) {
      const nextFolder = newPath + row.folder.slice(oldPath.length)
      const nextFilePath = row.file_path.toLowerCase().startsWith(prefixLower)
        ? newPath + row.file_path.slice(oldPath.length)
        : row.file_path
      const conflict = findByPathStmt.get(nextFilePath) as { id: number } | undefined
      if (conflict && !affectedIds.has(conflict.id)) {
        deleteStmt.run(conflict.id)
      }
      updateStmt.run(nextFilePath, nextFolder, row.id)
    }
  })

  run()
  return affected.length
}
