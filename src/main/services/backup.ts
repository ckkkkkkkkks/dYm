import Database from 'better-sqlite3'
import { app, BrowserWindow, dialog, shell } from 'electron'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import { join } from 'path'
import {
  addTagsToPosts,
  closeDatabase,
  getDatabase,
  getSetting,
  setSetting
} from '../database'
import { normalizeRating } from '../../shared/rating'
import type {
  BackupConfig,
  BackupDatabaseResult,
  MetadataExportResult,
  MetadataImportResult,
  RestoreDatabaseResult
} from '../../shared/backup'

const AUTO_BACKUP_ENABLED_KEY = 'auto_backup_enabled'
const AUTO_BACKUP_DIR_KEY = 'auto_backup_dir'
const AUTO_BACKUP_KEEP_KEY = 'auto_backup_keep'
const AUTO_BACKUP_LAST_AT_KEY = 'auto_backup_last_at'
const AUTO_BACKUP_MIN_INTERVAL_MS = 20 * 60 * 60 * 1000 // 至少间隔 20 小时

interface MetadataSnapshot {
  version: number
  exportedAt: string
  users: {
    sec_uid: string
    nickname: string
    rating: string
    remark: string
    show_in_home: number
    auto_sync: number
    sync_cron: string
    sync_after_time: number
    live_record: number
    live_check_cron: string
  }[]
  posts: {
    aweme_id: string
    rating: string
    manual_tags: string[]
  }[]
  localVideos: {
    file_path: string
    file_hash: string
    file_size: number
    rating: string
    manual_tags: string[]
    remark: string
  }[]
}

function formatTimestamp(d = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function safeParseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((s) => String(s || '').trim()).filter(Boolean)
  } catch {
    return []
  }
}

export function getBackupConfig(): BackupConfig {
  const enabled = getSetting(AUTO_BACKUP_ENABLED_KEY) === 'true'
  const dir = (getSetting(AUTO_BACKUP_DIR_KEY) || '').trim()
  const rawKeep = Number(getSetting(AUTO_BACKUP_KEEP_KEY) || '5')
  const keep = Number.isFinite(rawKeep) ? Math.min(30, Math.max(1, Math.trunc(rawKeep))) : 5
  const rawLast = Number(getSetting(AUTO_BACKUP_LAST_AT_KEY) || '0')
  const lastBackupAt = Number.isFinite(rawLast) && rawLast > 0 ? rawLast : null
  return { enabled, dir, keep, lastBackupAt }
}

export function saveBackupConfig(patch: Partial<Pick<BackupConfig, 'enabled' | 'dir' | 'keep'>>): BackupConfig {
  if (patch.enabled !== undefined) {
    setSetting(AUTO_BACKUP_ENABLED_KEY, patch.enabled ? 'true' : 'false')
  }
  if (patch.dir !== undefined) {
    setSetting(AUTO_BACKUP_DIR_KEY, patch.dir.trim())
  }
  if (patch.keep !== undefined) {
    const safeKeep = Math.min(30, Math.max(1, Math.trunc(Number(patch.keep) || 5)))
    setSetting(AUTO_BACKUP_KEEP_KEY, String(safeKeep))
  }
  return getBackupConfig()
}

export async function backupDatabaseToDialog(): Promise<BackupDatabaseResult> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: Electron.SaveDialogOptions = {
    title: '导出完整数据库备份',
    defaultPath: `dym_backup_${formatTimestamp()}.db`,
    filters: [
      { name: 'SQLite 数据库备份', extensions: ['db'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  }
  const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (res.canceled || !res.filePath) return { canceled: true }

  await getDatabase().backup(res.filePath)
  const size = existsSync(res.filePath) ? statSync(res.filePath).size : 0
  return { canceled: false, path: res.filePath, size }
}

export async function openAutoBackupDirectory(): Promise<void> {
  const cfg = getBackupConfig()
  if (!cfg.dir) throw new Error('尚未设置自动备份目录')
  if (!existsSync(cfg.dir)) mkdirSync(cfg.dir, { recursive: true })
  const failure = await shell.openPath(cfg.dir)
  if (failure) throw new Error(failure)
}

export async function restoreDatabaseFromDialog(): Promise<RestoreDatabaseResult> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: Electron.OpenDialogOptions = {
    title: '选择要还原的数据库备份文件（.db）',
    properties: ['openFile'],
    filters: [
      { name: 'SQLite 数据库备份', extensions: ['db', 'sqlite', 'sqlite3'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (res.canceled || res.filePaths.length === 0) return { canceled: true }

  const sourcePath = res.filePaths[0]
  if (!existsSync(sourcePath)) throw new Error('所选备份文件不存在')

  // 校验是否为合法的 dYm SQLite 数据库
  let testDb: Database.Database | null = null
  try {
    testDb = new Database(sourcePath, { readonly: true, fileMustExist: true })
    const tables = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[]
    const names = new Set(tables.map((t) => t.name))
    if (!names.has('users') || !names.has('posts') || !names.has('settings')) {
      throw new Error('该文件不是有效的 dYm 数据库备份（缺少核心数据表）')
    }
  } finally {
    if (testDb) testDb.close()
  }

  // 还原前先自动热备一份当前库，防止误选旧库造成损失
  const safetyDir = join(app.getPath('userData'), 'pre-restore-backups')
  if (!existsSync(safetyDir)) mkdirSync(safetyDir, { recursive: true })
  const preRestoreBackupPath = join(safetyDir, `dym-before-restore-${formatTimestamp()}.db`)
  await getDatabase().backup(preRestoreBackupPath)

  const targetPath = join(app.getPath('userData'), 'data.db')
  closeDatabase()

  for (const suffix of ['-wal', '-shm']) {
    const sidecar = targetPath + suffix
    if (existsSync(sidecar)) {
      try {
        unlinkSync(sidecar)
      } catch {
        /* ignore */
      }
    }
  }
  copyFileSync(sourcePath, targetPath)

  setTimeout(() => {
    app.relaunch()
    app.exit(0)
  }, 350)

  return { canceled: false, preRestoreBackupPath }
}

export async function runRollingBackupNow(): Promise<{ path: string; size: number }> {
  const cfg = getBackupConfig()
  if (!cfg.dir) throw new Error('请先选择自动备份目标文件夹')
  if (!existsSync(cfg.dir)) mkdirSync(cfg.dir, { recursive: true })

  const dest = join(cfg.dir, `dym-auto-${formatTimestamp()}.db`)
  await getDatabase().backup(dest)
  setSetting(AUTO_BACKUP_LAST_AT_KEY, String(Date.now()))

  // 滚动清理超出保留数量的旧自动备份
  try {
    const files = readdirSync(cfg.dir)
      .filter((f) => /^dym-auto-\d{8}_\d{6}\.db$/i.test(f))
      .sort()
      .reverse()
    for (const oldFile of files.slice(cfg.keep)) {
      try {
        unlinkSync(join(cfg.dir, oldFile))
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }

  const size = existsSync(dest) ? statSync(dest).size : 0
  return { path: dest, size }
}

export async function maybeRunAutoBackup(): Promise<void> {
  try {
    const cfg = getBackupConfig()
    if (!cfg.enabled || !cfg.dir) return
    if (cfg.lastBackupAt && Date.now() - cfg.lastBackupAt < AUTO_BACKUP_MIN_INTERVAL_MS) return
    if (!existsSync(cfg.dir)) {
      mkdirSync(cfg.dir, { recursive: true })
    }
    const res = await runRollingBackupNow()
    console.log(`[Backup] 自动备份完成：${res.path} (${res.size} bytes)`)
  } catch (error) {
    console.warn('[Backup] 自动备份跳过或失败:', (error as Error).message)
  }
}

export async function exportMetadataToDialog(): Promise<MetadataExportResult> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: Electron.SaveDialogOptions = {
    title: '导出评级与标签元数据（JSON）',
    defaultPath: `dym_metadata_${formatTimestamp()}.json`,
    filters: [{ name: 'JSON 文件', extensions: ['json'] }]
  }
  const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (res.canceled || !res.filePath) {
    return { canceled: true, userCount: 0, postCount: 0, localVideoCount: 0 }
  }

  const db = getDatabase()
  const users = db
    .prepare(
      `SELECT sec_uid, nickname, COALESCE(rating, '') AS rating, COALESCE(remark, '') AS remark,
              show_in_home, auto_sync, COALESCE(sync_cron, '') AS sync_cron,
              COALESCE(sync_after_time, 0) AS sync_after_time,
              live_record, COALESCE(live_check_cron, '') AS live_check_cron
       FROM users
       WHERE sec_uid != ''
         AND (
           (rating IS NOT NULL AND rating != '')
           OR (remark IS NOT NULL AND remark != '')
           OR show_in_home = 0
           OR auto_sync = 1
           OR live_record = 1
           OR COALESCE(sync_after_time, 0) > 0
         )`
    )
    .all() as MetadataSnapshot['users']

  const rawPosts = db
    .prepare(
      `SELECT aweme_id, COALESCE(rating, '') AS rating, manual_tags
       FROM posts
       WHERE aweme_id != ''
         AND (
           (rating IS NOT NULL AND rating != '')
           OR (manual_tags IS NOT NULL AND manual_tags != '' AND manual_tags != '[]')
         )`
    )
    .all() as { aweme_id: string; rating: string; manual_tags: string | null }[]

  const posts = rawPosts.map((p) => ({
    aweme_id: p.aweme_id,
    rating: normalizeRating(p.rating),
    manual_tags: safeParseStringArray(p.manual_tags)
  }))

  const rawLocals = db
    .prepare(
      `SELECT file_path, COALESCE(file_hash, '') AS file_hash, COALESCE(file_size, 0) AS file_size,
              COALESCE(rating, '') AS rating, manual_tags, COALESCE(remark, '') AS remark
       FROM local_videos
       WHERE (rating IS NOT NULL AND rating != '')
          OR (remark IS NOT NULL AND remark != '')
          OR (manual_tags IS NOT NULL AND manual_tags != '' AND manual_tags != '[]')`
    )
    .all() as {
    file_path: string
    file_hash: string
    file_size: number
    rating: string
    manual_tags: string | null
    remark: string
  }[]

  const localVideos = rawLocals.map((lv) => ({
    file_path: lv.file_path,
    file_hash: lv.file_hash,
    file_size: lv.file_size,
    rating: normalizeRating(lv.rating),
    manual_tags: safeParseStringArray(lv.manual_tags),
    remark: lv.remark || ''
  }))

  const snapshot: MetadataSnapshot = {
    version: 1,
    exportedAt: new Date().toISOString(),
    users,
    posts,
    localVideos
  }

  writeFileSync(res.filePath, JSON.stringify(snapshot, null, 2), 'utf-8')
  return {
    canceled: false,
    path: res.filePath,
    userCount: users.length,
    postCount: posts.length,
    localVideoCount: localVideos.length
  }
}

export async function importMetadataFromDialog(): Promise<MetadataImportResult> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: Electron.OpenDialogOptions = {
    title: '选择要导入的元数据备份（JSON）',
    properties: ['openFile'],
    filters: [{ name: 'JSON 文件', extensions: ['json'] }]
  }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (res.canceled || res.filePaths.length === 0) {
    return { canceled: true, usersUpdated: 0, postsUpdated: 0, localVideosUpdated: 0 }
  }

  const raw = readFileSync(res.filePaths[0], 'utf-8')
  const parsed = JSON.parse(raw) as Partial<MetadataSnapshot>
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('无效的备份 JSON 文件')
  }

  const db = getDatabase()
  let usersUpdated = 0
  let postsUpdated = 0
  let localVideosUpdated = 0

  const findUserStmt = db.prepare('SELECT id, rating, remark FROM users WHERE sec_uid = ?')
  const updateUserStmt = db.prepare(
    `UPDATE users
     SET rating = ?, remark = ?, show_in_home = ?, auto_sync = ?, sync_cron = ?,
         sync_after_time = ?, live_record = ?, live_check_cron = ?, updated_at = strftime('%s', 'now')
     WHERE id = ?`
  )

  const findPostStmt = db.prepare('SELECT id, rating FROM posts WHERE aweme_id = ?')
  const updatePostRatingStmt = db.prepare('UPDATE posts SET rating = ? WHERE id = ?')

  const findLocalByHashStmt = db.prepare(
    'SELECT id, rating, remark, manual_tags FROM local_videos WHERE file_size = ? AND file_hash = ? LIMIT 1'
  )
  const findLocalByPathStmt = db.prepare(
    'SELECT id, rating, remark, manual_tags FROM local_videos WHERE file_path = ? LIMIT 1'
  )
  const updateLocalStmt = db.prepare(
    `UPDATE local_videos
     SET rating = ?, remark = ?, manual_tags = ?, updated_at = strftime('%s', 'now')
     WHERE id = ?`
  )

  const pendingPostTags: { postId: number; tags: string[] }[] = []

  db.transaction(() => {
    if (Array.isArray(parsed.users)) {
      for (const u of parsed.users) {
        if (!u?.sec_uid) continue
        const existing = findUserStmt.get(u.sec_uid) as
          | { id: number; rating: string | null; remark: string | null }
          | undefined
        if (!existing) continue
        const nextRating = normalizeRating(u.rating) || normalizeRating(existing.rating)
        const nextRemark = (u.remark || '').trim() || (existing.remark || '')
        updateUserStmt.run(
          nextRating,
          nextRemark,
          u.show_in_home === 0 ? 0 : 1,
          u.auto_sync ? 1 : 0,
          u.sync_cron || '',
          Number(u.sync_after_time) || 0,
          u.live_record ? 1 : 0,
          u.live_check_cron || '',
          existing.id
        )
        usersUpdated++
      }
    }

    if (Array.isArray(parsed.posts)) {
      for (const p of parsed.posts) {
        if (!p?.aweme_id) continue
        const existing = findPostStmt.get(p.aweme_id) as { id: number; rating: string | null } | undefined
        if (!existing) continue
        let touched = false
        const r = normalizeRating(p.rating)
        if (r) {
          updatePostRatingStmt.run(r, existing.id)
          touched = true
        }
        const tags = Array.isArray(p.manual_tags)
          ? p.manual_tags.map((s) => String(s || '').trim()).filter(Boolean)
          : []
        if (tags.length > 0) {
          pendingPostTags.push({ postId: existing.id, tags })
          touched = true
        }
        if (touched) postsUpdated++
      }
    }

    if (Array.isArray(parsed.localVideos)) {
      for (const lv of parsed.localVideos) {
        if (!lv) continue
        let existing:
          | { id: number; rating: string | null; remark: string | null; manual_tags: string | null }
          | undefined
        if (lv.file_hash && lv.file_size > 0) {
          existing = findLocalByHashStmt.get(lv.file_size, lv.file_hash) as typeof existing
        }
        if (!existing && lv.file_path) {
          existing = findLocalByPathStmt.get(lv.file_path) as typeof existing
        }
        if (!existing) continue
        const nextRating = normalizeRating(lv.rating) || normalizeRating(existing.rating)
        const nextRemark = (lv.remark || '').trim() || (existing.remark || '')
        const curTags = safeParseStringArray(existing.manual_tags)
        const incomingTags = Array.isArray(lv.manual_tags)
          ? lv.manual_tags.map((s) => String(s || '').trim()).filter(Boolean)
          : []
        const mergedTags = Array.from(new Set([...curTags, ...incomingTags]))
        updateLocalStmt.run(nextRating, nextRemark, JSON.stringify(mergedTags), existing.id)
        localVideosUpdated++
      }
    }
  })()

  // 写入 post_tags 索引（确保标签筛选立即可查）
  for (const item of pendingPostTags) {
    addTagsToPosts([item.postId], item.tags)
  }

  return { canceled: false, usersUpdated, postsUpdated, localVideosUpdated }
}
