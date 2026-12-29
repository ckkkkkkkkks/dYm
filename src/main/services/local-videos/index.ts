import { app, BrowserWindow, dialog, shell } from 'electron'
import { createHash } from 'crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  statSync,
  type Dirent,
  type Stats
} from 'fs'
import { copyFile, rename, rm, unlink } from 'fs/promises'
import { basename, dirname, extname, join, parse, resolve, sep } from 'path'
import {
  batchAddLocalVideoManualTags,
  batchSetLocalVideoRating,
  batchUpdateLocalVideoMissingFlags,
  deleteLocalVideoRows,
  getLocalVideoRowById,
  getLocalVideoRowByPath,
  getSetting,
  insertLocalVideo,
  listLocalVideoRows,
  listLocalVideoSummaryRows,
  recordLocalVideoPlay,
  relocateLocalVideo,
  renameLocalFolderRows,
  resetStaleLocalVideoAnalysis,
  saveLocalVideoAnalysis,
  setLocalVideoAnalysisStatus,
  setLocalVideoLastPosition,
  setLocalVideoManualTags,
  setLocalVideoRating,
  setLocalVideoRemark,
  setSetting,
  updateLocalVideoMeta,
  type DbLocalVideoRow,
  type DbLocalVideoSummaryRow
} from '../../database'
import { getDownloadPath, toUrlPath } from '../media'
import { getLiveOutputPath } from '../live/recorder'
import { getVideoCoverFrameSeconds } from '../download/video-cover'
import { getAnalysisSettings } from '../ai/queue'
import { createClientFor, resolveProvider } from '../ai/providers'
import { RateLimiter } from '../ai/rate-limit'
import { probeMedia, runFfmpeg } from '../ai/ffmpeg'
import { planAnalysis } from '../ai/plan'
import { extractWindowFrames } from '../ai/frames'
import { createAsrClient, getDefaultAsrProviderId, resolveAsrProvider, transcribeWindow } from '../ai/asr'
import {
  buildReduceMessage,
  buildReducePrompt,
  buildSegmentMessage,
  buildSegmentPrompt,
  buildSingleMessage,
  buildSinglePrompt
} from '../ai/prompt'
import { parseSegmentUnderstanding, parseVideoAnalysis, type SegmentUnderstanding } from '../ai/schema'
import { AiHttpError, type VisionRequest } from '../ai/types'
import { runWithConcurrency } from '../../utils/concurrency'
import type {
  AnalysisChapter,
  AnalysisStage,
  TranscriptSegment,
  VideoAnalysis
} from '../../../shared/analysis'
import type {
  LocalVideoArchiveOptions,
  LocalVideoArchiveResult,
  LocalVideoBatchRenameItem,
  LocalVideoBatchRenameResult,
  LocalVideoDuplicateGroup,
  LocalVideoDuplicateScanResult,
  LocalVideoImportResult,
  LocalVideoItem,
  LocalVideoMoveResult,
  LocalVideoProgressEvent,
  LocalVideoRenameFolderResult,
  LocalVideoRootInfo,
  LocalVideoSyncResult
} from '../../../shared/local-videos'

export const LOCAL_VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.mov',
  '.webm',
  '.avi',
  '.flv',
  '.m4v',
  '.ts',
  '.wmv'
])

const PROGRESS_CHANNEL = 'localVideos:progress'
const LOCAL_VIDEO_ROOTS_KEY = 'local_video_roots'
const FINGERPRINT_CHUNK_BYTES = 64 * 1024
const activeIds = new Set<number>()
let activeController: AbortController | null = null

/** 后台串行元数据/封面生成队列：一次只处理 1 个文件，避免大视频并发读盘卡死 */
const metaQueue: number[] = []
const metaQueuedSet = new Set<number>()
let metaWorkerRunning = false

function coversDir(): string {
  const dir = join(app.getPath('userData'), 'local-video-covers')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** 轻量列表转换：不做任何磁盘 existsSync，也不解析章节/字幕大 JSON，8000+ 视频毫秒级返回 */
export function toLocalVideoSummaryItem(row: DbLocalVideoSummaryRow): LocalVideoItem {
  return {
    id: row.id,
    file_path: row.file_path,
    file_url_path: toUrlPath(row.file_path),
    title: row.title,
    folder: row.folder,
    cover_path: row.cover_path,
    cover_url_path: row.cover_path ? toUrlPath(row.cover_path) : '',
    file_size: row.file_size,
    file_hash: row.file_hash || '',
    file_missing: row.file_missing === 1,
    duration: row.duration,
    width: row.width,
    height: row.height,
    rating: row.rating,
    manual_tags: safeParseJson<string[]>(row.manual_tags, []),
    remark: row.remark || '',
    last_position: row.last_position || 0,
    play_count: row.play_count || 0,
    last_played_at: row.last_played_at || 0,
    analysis_status: activeIds.has(row.id) ? 'analyzing' : row.analysis_status,
    analysis_error: row.analysis_error,
    analysis_model: row.analysis_model,
    analysis_summary: row.analysis_summary,
    analysis_content: null,
    analysis_category: row.analysis_category,
    analysis_scene: row.analysis_scene,
    analysis_content_level: row.analysis_content_level,
    analysis_tags: safeParseJson<string[]>(row.analysis_tags, []),
    analysis_chapters: [],
    analysis_transcript: [],
    analyzed_at: row.analyzed_at,
    created_at: row.created_at,
    updated_at: row.updated_at
  }
}

export function toLocalVideoItem(row: DbLocalVideoRow, coverVersion?: number): LocalVideoItem {
  const missing = !existsSync(row.file_path)
  if (missing !== (row.file_missing === 1)) {
    updateLocalVideoMeta(row.id, { file_missing: missing })
  }
  return {
    id: row.id,
    file_path: row.file_path,
    file_url_path: toUrlPath(row.file_path),
    title: row.title,
    folder: row.folder,
    cover_path: row.cover_path,
    cover_url_path: row.cover_path && existsSync(row.cover_path) ? toUrlPath(row.cover_path) : '',
    cover_version: coverVersion,
    file_size: row.file_size,
    file_hash: row.file_hash || '',
    file_missing: missing,
    duration: row.duration,
    width: row.width,
    height: row.height,
    rating: row.rating,
    manual_tags: safeParseJson<string[]>(row.manual_tags, []),
    remark: row.remark || '',
    last_position: row.last_position || 0,
    play_count: row.play_count || 0,
    last_played_at: row.last_played_at || 0,
    analysis_status: activeIds.has(row.id) ? 'analyzing' : row.analysis_status,
    analysis_error: row.analysis_error,
    analysis_model: row.analysis_model,
    analysis_summary: row.analysis_summary,
    analysis_content: row.analysis_content,
    analysis_category: row.analysis_category,
    analysis_scene: row.analysis_scene,
    analysis_content_level: row.analysis_content_level,
    analysis_tags: safeParseJson<string[]>(row.analysis_tags, []),
    analysis_chapters: safeParseJson<AnalysisChapter[]>(row.analysis_chapters, []),
    analysis_transcript: safeParseJson<TranscriptSegment[]>(row.analysis_transcript, []),
    analyzed_at: row.analyzed_at,
    created_at: row.created_at,
    updated_at: row.updated_at
  }
}

function broadcastProgress(payload: LocalVideoProgressEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(PROGRESS_CHANNEL, payload)
  }
}

function isVideoFilePath(filePath: string): boolean {
  return LOCAL_VIDEO_EXTENSIONS.has(extname(filePath).toLowerCase())
}

function getManagedExcludedRoots(): string[] {
  const roots: string[] = []
  for (const getter of [getDownloadPath, getLiveOutputPath]) {
    try {
      const p = getter()
      if (p && p.trim()) roots.push(resolve(p).toLowerCase())
    } catch {
      /* ignore */
    }
  }
  return roots
}

const IGNORED_DIR_NAMES = new Set([
  '$recycle.bin',
  'recycler',
  'recycled',
  'system volume information',
  'config.msi',
  'msocache',
  '.trashes',
  '.trash',
  'lost+found',
  'node_modules'
])

function isIgnoredDirName(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    lower.startsWith('.') ||
    lower.startsWith('.trash-') ||
    IGNORED_DIR_NAMES.has(lower)
  )
}

function isTrashOrSystemPath(filePath: string): boolean {
  const segments = filePath.split(/[\\/]+/).filter(Boolean)
  return segments.some((seg) => {
    const lower = seg.toLowerCase()
    return lower.startsWith('.trash-') || IGNORED_DIR_NAMES.has(lower)
  })
}

function purgeRecycleBinRows(): number {
  const trashIds = listLocalVideoRows()
    .filter((row) => isTrashOrSystemPath(row.file_path) || isTrashOrSystemPath(row.folder))
    .map((row) => row.id)
  if (trashIds.length === 0) return 0
  deleteLocalVideoRows(trashIds)
  return trashIds.length
}

function isInsideExcludedRoot(absPath: string, excludedRoots: string[]): boolean {
  const lower = absPath.toLowerCase()
  return excludedRoots.some((root) => lower === root || lower.startsWith(root + sep))
}

function collectVideoFilesFromPaths(rawPaths: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const excludedRoots = getManagedExcludedRoots()

  const walk = (target: string, depth: number, skipManaged: boolean): void => {
    if (depth > 8) return
    const abs = resolve(target)
    if (seen.has(abs) || !existsSync(abs)) return
    if (isTrashOrSystemPath(abs)) return
    if (skipManaged && isInsideExcludedRoot(abs, excludedRoots)) return
    let st: Stats
    try {
      st = statSync(abs)
    } catch {
      return
    }
    if (st.isFile()) {
      if (isVideoFilePath(abs)) {
        seen.add(abs)
        result.push(abs)
      }
      return
    }
    if (!st.isDirectory()) return
    seen.add(abs)
    let entries: Dirent[]
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (isIgnoredDirName(entry.name)) continue
      walk(join(abs, entry.name), depth + 1, true)
    }
  }

  for (const p of rawPaths) {
    if (p && p.trim()) {
      const abs = resolve(p.trim())
      // 如果用户选的是整个上级目录，递归时自动跳过 dYm 自己的下载目录和直播录制目录
      const isDir = existsSync(abs) && statSync(abs).isDirectory()
      walk(abs, 0, isDir)
    }
  }
  return result
}

async function generateCoverThumbnail(
  videoPath: string,
  explicitSeconds?: number
): Promise<string> {
  const hash = createHash('sha1').update(videoPath).digest('hex').slice(0, 16)
  const outPath = join(coversDir(), `${hash}.jpg`)
  const seconds =
    explicitSeconds !== undefined && Number.isFinite(explicitSeconds) && explicitSeconds >= 0
      ? explicitSeconds
      : getVideoCoverFrameSeconds()

  const tryExtract = async (sec: number): Promise<boolean> => {
    const args = [
      ...(sec > 0 ? ['-ss', String(sec)] : []),
      '-i',
      videoPath,
      '-an',
      '-sn',
      '-dn',
      '-frames:v',
      '1',
      '-vf',
      "scale='min(640,iw)':-2",
      '-q:v',
      '4',
      '-f',
      'image2',
      outPath
    ]
    try {
      await runFfmpeg(args, { timeoutMs: 15_000 })
      return existsSync(outPath) && statSync(outPath).size > 0
    } catch {
      return false
    }
  }

  let ok = await tryExtract(seconds)
  if (!ok && seconds > 0) ok = await tryExtract(0)
  return ok ? outPath : ''
}

function enqueueMetaExtraction(ids: number[]): void {
  for (const id of ids) {
    if (metaQueuedSet.has(id)) continue
    metaQueuedSet.add(id)
    metaQueue.push(id)
  }
  if (!metaWorkerRunning) {
    void drainMetaQueue()
  }
}

async function drainMetaQueue(): Promise<void> {
  if (metaWorkerRunning) return
  metaWorkerRunning = true
  try {
    while (metaQueue.length > 0) {
      const id = metaQueue.shift()!
      metaQueuedSet.delete(id)

      const row = getLocalVideoRowById(id)
      if (!row || !existsSync(row.file_path)) {
        broadcastProgress({
          id,
          status: 'idle',
          metaUpdated: true,
          metaPending: metaQueue.length
        })
        continue
      }

      try {
        // 严格串行：先补齐文件指纹，再 ffprobe 与 ffmpeg 抽 1 帧缩略图，大文件不抢磁盘 IO
        const fileHash = row.file_hash || computeFileFingerprint(row.file_path, row.file_size)
        const info = row.duration > 0 ? null : await probeMedia(row.file_path).catch(() => null)
        const coverPath =
          row.cover_path && existsSync(row.cover_path)
            ? ''
            : await generateCoverThumbnail(row.file_path).catch(() => '')
        updateLocalVideoMeta(row.id, {
          cover_path: coverPath || undefined,
          duration: info?.duration,
          width: info?.width,
          height: info?.height,
          file_hash: fileHash && !row.file_hash ? fileHash : undefined
        })
      } catch {
        /* 探测/抽帧失败不影响播放 */
      }

      const fresh = getLocalVideoRowById(id)
      broadcastProgress({
        id,
        status: fresh ? (activeIds.has(id) ? 'analyzing' : fresh.analysis_status) : 'idle',
        metaUpdated: true,
        item: fresh ? toLocalVideoItem(fresh) : undefined,
        metaPending: metaQueue.length
      })
    }
  } finally {
    metaWorkerRunning = false
  }
}

/**
 * 计算文件快速指纹：SHA-1(文件大小 + 头部 64KB + 尾部 64KB)。
 * 即使几个 GB 的大视频也只需 <1ms，文件移动/改名后可精准无损匹配回原记录。
 */
function computeFileFingerprint(filePath: string, knownSize?: number): string {
  let fd: number | null = null
  try {
    const size = knownSize && knownSize > 0 ? knownSize : statSync(filePath).size
    if (size <= 0) return ''
    fd = openSync(filePath, 'r')
    const hash = createHash('sha1')
    hash.update(String(size))
    const headLen = Math.min(FINGERPRINT_CHUNK_BYTES, size)
    const headBuf = Buffer.allocUnsafe(headLen)
    const readHead = readSync(fd, headBuf, 0, headLen, 0)
    hash.update(headBuf.subarray(0, readHead))
    if (size > FINGERPRINT_CHUNK_BYTES) {
      const tailLen = Math.min(FINGERPRINT_CHUNK_BYTES, size - FINGERPRINT_CHUNK_BYTES)
      const tailPos = size - tailLen
      const tailBuf = Buffer.allocUnsafe(tailLen)
      const readTail = readSync(fd, tailBuf, 0, tailLen, tailPos)
      hash.update(tailBuf.subarray(0, readTail))
    }
    return hash.digest('hex').slice(0, 24)
  } catch {
    return ''
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        /* ignore */
      }
    }
  }
}

function getSavedRoots(): string[] {
  const raw = getSetting(LOCAL_VIDEO_ROOTS_KEY)
  const parsed = safeParseJson<string[]>(raw, [])
  return Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string' && p.trim()) : []
}

function compactRoots(dirs: string[]): string[] {
  const unique = new Map<string, string>()
  for (const d of dirs) {
    if (!d || !d.trim()) continue
    const abs = resolve(d.trim())
    const key = abs.toLowerCase()
    if (!unique.has(key)) unique.set(key, abs)
  }
  const sorted = Array.from(unique.values()).sort((a, b) => a.length - b.length)
  const minimal: string[] = []
  for (const dir of sorted) {
    const lower = dir.toLowerCase()
    const covered = minimal.some((root) => {
      const rl = root.toLowerCase()
      return lower === rl || lower.startsWith(rl + sep)
    })
    if (!covered) minimal.push(dir)
  }
  return minimal
}

function rememberRoots(dirs: string[]): void {
  if (dirs.length === 0) return
  const merged = compactRoots([...getSavedRoots(), ...dirs])
  setSetting(LOCAL_VIDEO_ROOTS_KEY, JSON.stringify(merged))
}

function findRelocationMatch(
  filePath: string,
  size: number,
  hash: string,
  missingRows: DbLocalVideoRow[]
): DbLocalVideoRow | null {
  if (missingRows.length === 0 || size <= 0) return null
  // 1) 优先指纹 + 大小完全一致（连重命名 + 移动都能精准识别）
  if (hash) {
    const byHash = missingRows.find((r) => r.file_size === size && r.file_hash === hash)
    if (byHash) return byHash
  }
  // 2) 兼容老记录（尚未写入 file_hash）：按文件名 + 大小精确匹配
  const baseLower = basename(filePath).toLowerCase()
  const byNameAndSize = missingRows.find(
    (r) => !r.file_hash && r.file_size === size && basename(r.file_path).toLowerCase() === baseLower
  )
  return byNameAndSize ?? null
}

function ingestDiscoveredFiles(files: string[]): {
  imported: number
  moved: number
  skipped: number
  insertedIds: number[]
} {
  const allRows = listLocalVideoRows()
  const existingPathSet = new Set(allRows.map((r) => r.file_path.toLowerCase()))
  const missingRows = allRows.filter((r) => !existsSync(r.file_path))

  let imported = 0
  let moved = 0
  let skipped = 0
  const insertedIds: number[] = []

  for (const filePath of files) {
    const abs = resolve(filePath)
    if (existingPathSet.has(abs.toLowerCase()) || getLocalVideoRowByPath(abs)) {
      skipped++
      continue
    }

    let size = 0
    try {
      size = statSync(abs).size
    } catch {
      size = 0
    }
    const hash = computeFileFingerprint(abs, size)
    const title = parse(abs).name || basename(abs)
    const folder = dirname(abs)

    const match = findRelocationMatch(abs, size, hash, missingRows)
    if (match) {
      relocateLocalVideo(match.id, {
        file_path: abs,
        title,
        folder,
        file_size: size,
        file_hash: hash
      })
      const idx = missingRows.indexOf(match)
      if (idx >= 0) missingRows.splice(idx, 1)
      existingPathSet.add(abs.toLowerCase())
      if (!match.cover_path || !existsSync(match.cover_path)) {
        insertedIds.push(match.id)
      }
      moved++
      continue
    }

    const row = insertLocalVideo({
      file_path: abs,
      title,
      folder,
      file_size: size,
      file_hash: hash
    })
    existingPathSet.add(abs.toLowerCase())
    insertedIds.push(row.id)
    imported++
  }

  return { imported, moved, skipped, insertedIds }
}

export function listLocalVideos(): LocalVideoItem[] {
  return listLocalVideoSummaryRows().map(toLocalVideoSummaryItem)
}

export function getLocalVideoDetail(id: number): LocalVideoItem | null {
  const row = getLocalVideoRowById(id)
  return row ? toLocalVideoItem(row) : null
}

export async function importLocalVideoPaths(rawPaths: string[]): Promise<LocalVideoImportResult> {
  const importedDirs: string[] = []
  for (const p of rawPaths) {
    if (!p || !p.trim()) continue
    const abs = resolve(p.trim())
    try {
      if (existsSync(abs) && statSync(abs).isDirectory()) importedDirs.push(abs)
    } catch {
      /* ignore */
    }
  }
  rememberRoots(importedDirs)

  const files = collectVideoFilesFromPaths(rawPaths)
  const { imported, moved, skipped, insertedIds } = ingestDiscoveredFiles(files)

  // 立即入库返回，封面与时长放到后台逐个串行生成，大文件绝不卡住导入
  if (insertedIds.length > 0) {
    enqueueMetaExtraction(insertedIds)
  }

  return { imported, moved, skipped, total: files.length }
}

export async function syncLocalVideoFolders(
  singleRoot?: string
): Promise<LocalVideoSyncResult> {
  // 先清掉以前误扫进来的回收站（$RECYCLE.BIN 等）幽灵记录
  purgeRecycleBinRows()

  let scanRoots: string[]
  if (singleRoot && singleRoot.trim()) {
    const abs = resolve(singleRoot.trim())
    scanRoots = !isTrashOrSystemPath(abs) && existsSync(abs) ? [abs] : []
  } else {
    const rows = listLocalVideoSummaryRows()
    const existingDirs = rows
      .map((r) => r.folder)
      .filter((d) => d && !isTrashOrSystemPath(d) && existsSync(d))
    const savedDirs = getSavedRoots().filter((d) => !isTrashOrSystemPath(d) && existsSync(d))
    scanRoots = compactRoots([...savedDirs, ...existingDirs])
  }

  const files = scanRoots.length > 0 ? collectVideoFilesFromPaths(scanRoots) : []
  const { imported: added, moved, insertedIds } = ingestDiscoveredFiles(files)

  if (insertedIds.length > 0) {
    enqueueMetaExtraction(insertedIds)
  }

  // 批量刷新 file_missing 标记入库（单次 existsSync 遍历，不静默删除，防止外置硬盘未挂载时丢数据）
  const afterRows = listLocalVideoSummaryRows()
  const missingIds: number[] = []
  const presentIds: number[] = []
  const needMeta: number[] = []
  let missing = 0
  for (const r of afterRows) {
    const exists = existsSync(r.file_path)
    if (!exists) {
      missing++
      if (r.file_missing !== 1) missingIds.push(r.id)
    } else {
      if (r.file_missing !== 0) presentIds.push(r.id)
      if (!r.file_hash || !r.cover_path) needMeta.push(r.id)
    }
  }
  if (missingIds.length > 0 || presentIds.length > 0) {
    batchUpdateLocalVideoMissingFlags(missingIds, presentIds)
  }

  // 为老记录后台补齐 file_hash / 封面，下次移动/重命名/去重即可精准识别
  if (needMeta.length > 0) {
    enqueueMetaExtraction(needMeta)
  }

  return { scannedRoots: scanRoots.length, moved, added, missing }
}

/**
 * 查找重复视频：按「文件大小 + 快速指纹」精准分组。
 * 对尚未写入 file_hash 但 file_size 相同的老记录自动即时补算指纹，确保 8000+ 库零漏检。
 */
export function findDuplicateLocalVideos(): LocalVideoDuplicateScanResult {
  const rows = listLocalVideoSummaryRows()

  // 1) 按 file_size 粗分组，只有同大小的候选才需要补算缺失的 file_hash（极快）
  const bySize = new Map<number, DbLocalVideoSummaryRow[]>()
  for (const row of rows) {
    if (row.file_size <= 0 || row.file_missing === 1) continue
    const arr = bySize.get(row.file_size)
    if (arr) arr.push(row)
    else bySize.set(row.file_size, [row])
  }

  const byKey = new Map<string, LocalVideoItem[]>()
  for (const [size, sameSizeRows] of bySize.entries()) {
    if (sameSizeRows.length < 2) continue
    for (const row of sameSizeRows) {
      if (!existsSync(row.file_path)) {
        updateLocalVideoMeta(row.id, { file_missing: true })
        continue
      }
      let hash = row.file_hash
      if (!hash) {
        hash = computeFileFingerprint(row.file_path, size)
        if (hash) {
          updateLocalVideoMeta(row.id, { file_hash: hash })
          row.file_hash = hash
        }
      }
      if (!hash) continue
      const key = `${size}:${hash}`
      const item = toLocalVideoSummaryItem(row)
      const list = byKey.get(key)
      if (list) list.push(item)
      else byKey.set(key, [item])
    }
  }

  const groups: LocalVideoDuplicateGroup[] = []
  let totalDuplicateFiles = 0
  let totalReclaimableBytes = 0

  for (const [key, items] of byKey.entries()) {
    if (items.length < 2) continue
    // 优先把「最值得保留」的排在首位：已手动评级 > 已 AI 分析 > 有备注/标签 > 路径更短
    items.sort((a, b) => {
      const score = (x: LocalVideoItem): number =>
        (x.rating ? 100 : 0) +
        (x.analysis_status === 'done' ? 50 : 0) +
        (x.manual_tags.length > 0 || x.remark ? 20 : 0)
      const diff = score(b) - score(a)
      if (diff !== 0) return diff
      return a.file_path.length - b.file_path.length
    })
    const fileSize = items[0].file_size
    const reclaimableBytes = fileSize * (items.length - 1)
    groups.push({
      key,
      file_hash: items[0].file_hash,
      file_size: fileSize,
      reclaimableBytes,
      items
    })
    totalDuplicateFiles += items.length - 1
    totalReclaimableBytes += reclaimableBytes
  }

  groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes)
  return { groups, totalDuplicateFiles, totalReclaimableBytes }
}

/** 将视频当前播放时间点的画面截取并设为该视频封面 */
export async function setLocalVideoCoverAtTime(
  id: number,
  seconds: number
): Promise<LocalVideoItem> {
  const row = getLocalVideoRowById(id)
  if (!row) throw new Error('本地视频记录不存在')
  if (!existsSync(row.file_path)) throw new Error(`原视频文件不存在：${row.file_path}`)
  const safeSec = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0
  const coverPath = await generateCoverThumbnail(row.file_path, safeSec)
  if (!coverPath) throw new Error('截取当前画面失败，请重试或换一个时间点')
  updateLocalVideoMeta(row.id, { cover_path: coverPath })
  const fresh = getLocalVideoRowById(id)!
  return toLocalVideoItem(fresh, Date.now())
}

export function updateLocalVideoManualTags(id: number, tags: string[]): LocalVideoItem | undefined {
  const row = setLocalVideoManualTags(id, tags)
  return row ? toLocalVideoItem(row) : undefined
}

export function batchAddLocalVideoTags(ids: number[], tags: string[]): number {
  return batchAddLocalVideoManualTags(ids, tags)
}

export function updateLocalVideoRemark(id: number, remark: string): LocalVideoItem | undefined {
  const row = setLocalVideoRemark(id, remark)
  return row ? toLocalVideoItem(row) : undefined
}

export function saveLocalVideoProgress(id: number, seconds: number): void {
  setLocalVideoLastPosition(id, seconds)
}

export function getLocalVideoRoots(): LocalVideoRootInfo[] {
  const saved = getSavedRoots().filter((p) => !isTrashOrSystemPath(p))
  const rows = listLocalVideoSummaryRows()
  return saved.map((rootPath) => {
    const lower = resolve(rootPath).toLowerCase()
    const prefix = lower + sep
    let videoCount = 0
    for (const r of rows) {
      const fl = r.folder.toLowerCase()
      if (fl === lower || fl.startsWith(prefix)) videoCount++
    }
    return {
      path: rootPath,
      exists: existsSync(rootPath),
      videoCount
    }
  })
}

export function removeLocalVideoRoot(rootPath: string): LocalVideoRootInfo[] {
  const targetLower = resolve(rootPath).toLowerCase()
  const remaining = getSavedRoots().filter((p) => resolve(p).toLowerCase() !== targetLower)
  setSetting(LOCAL_VIDEO_ROOTS_KEY, JSON.stringify(remaining))
  return getLocalVideoRoots()
}

function uniqueDestPath(targetDir: string, originalFilePath: string): string {
  const parsed = parse(originalFilePath)
  let candidate = join(targetDir, parsed.base)
  let counter = 1
  while (existsSync(candidate)) {
    candidate = join(targetDir, `${parsed.name} (${counter})${parsed.ext}`)
    counter++
  }
  return candidate
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function moveFileSafe(src: string, dest: string): Promise<void> {
  const retryDelays = [150, 300, 600, 1000]
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(src, dest)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'EXDEV') {
        // 跨盘符移动（如 C: → E:）：先复制再删源
        await copyFile(src, dest)
        await unlink(src)
        return
      }
      if (
        (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') &&
        attempt < retryDelays.length
      ) {
        await delayMs(retryDelays[attempt])
        continue
      }
      throw error
    }
  }
}

export async function moveLocalVideosToFolder(
  ids: number[],
  explicitTargetDir?: string
): Promise<LocalVideoMoveResult> {
  let targetDir = explicitTargetDir?.trim() ? resolve(explicitTargetDir.trim()) : ''
  if (!targetDir) {
    // 默认打开源文件所在目录的上一级（避免 Windows 总是记住上一次选中的 B 文件夹）
    let defaultPath: string | undefined
    const firstRow = ids.length > 0 ? getLocalVideoRowById(ids[0]) : undefined
    if (firstRow?.folder) {
      const parent = dirname(firstRow.folder)
      if (parent && existsSync(parent)) defaultPath = parent
      else if (existsSync(firstRow.folder)) defaultPath = firstRow.folder
    }
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: Electron.OpenDialogOptions = {
      title: '选择目标文件夹',
      defaultPath,
      properties: ['openDirectory', 'createDirectory']
    }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, moved: 0, skipped: 0, failed: 0, targetDir: '', errors: [] }
    }
    targetDir = resolve(res.filePaths[0])
  }

  if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true })
  rememberRoots([targetDir])

  let moved = 0
  let skipped = 0
  let failed = 0
  const errors: string[] = []

  for (const id of ids) {
    const row = getLocalVideoRowById(id)
    if (!row) {
      skipped++
      continue
    }
    if (!existsSync(row.file_path)) {
      failed++
      errors.push(`源文件不存在：${row.file_path}`)
      continue
    }
    if (resolve(dirname(row.file_path)).toLowerCase() === targetDir.toLowerCase()) {
      skipped++
      continue
    }

    const destPath = uniqueDestPath(targetDir, row.file_path)
    try {
      await moveFileSafe(row.file_path, destPath)
      // 清理可能残留的同路径旧记录，避免 UNIQUE(file_path) 冲突导致磁盘已移走但库未更新
      const stale = getLocalVideoRowByPath(destPath)
      if (stale && stale.id !== row.id) {
        deleteLocalVideoRows([stale.id])
      }
      const size = row.file_size > 0 ? row.file_size : statSync(destPath).size
      const hash = row.file_hash || computeFileFingerprint(destPath, size)
      relocateLocalVideo(row.id, {
        file_path: destPath,
        title: parse(destPath).name || basename(destPath),
        folder: targetDir,
        file_size: size,
        file_hash: hash
      })
      moved++
    } catch (error) {
      const msg = (error as Error).message || String(error)
      console.error(`[LocalVideos] 移动文件失败 ${row.file_path} -> ${destPath}:`, error)
      errors.push(`${row.title}：${msg}`)
      failed++
    }
  }

  return { canceled: false, moved, skipped, failed, targetDir, errors }
}

const ILLEGAL_NAME_RE = /[<>:"/\\|?*\u0000-\u001f]/

function validateBaseName(raw: string, label: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error(`${label}不能为空`)
  if (trimmed === '.' || trimmed === '..') throw new Error(`${label}无效`)
  if (ILLEGAL_NAME_RE.test(trimmed)) {
    throw new Error(`${label}不能包含 \\ / : * ? " < > | 等特殊字符`)
  }
  if (/[. ]$/.test(trimmed)) {
    throw new Error(`${label}不能以点号或空格结尾`)
  }
  return trimmed
}

export async function renameLocalVideo(id: number, rawNewTitle: string): Promise<LocalVideoItem> {
  const row = getLocalVideoRowById(id)
  if (!row) throw new Error('视频记录不存在')
  if (!existsSync(row.file_path)) throw new Error(`原视频文件不存在：${row.file_path}`)

  const ext = extname(row.file_path)
  let cleanTitle = validateBaseName(rawNewTitle, '视频名称')
  if (ext && cleanTitle.toLowerCase().endsWith(ext.toLowerCase()) && cleanTitle.length > ext.length) {
    cleanTitle = validateBaseName(cleanTitle.slice(0, -ext.length), '视频名称')
  }

  const destPath = join(dirname(row.file_path), `${cleanTitle}${ext}`)
  if (destPath === row.file_path) return toLocalVideoItem(row)

  const sameCaseInsensitive = destPath.toLowerCase() === row.file_path.toLowerCase()
  if (!sameCaseInsensitive && existsSync(destPath)) {
    throw new Error(`同目录下已存在同名文件：${cleanTitle}${ext}`)
  }

  await moveFileSafe(row.file_path, destPath)

  const stale = getLocalVideoRowByPath(destPath)
  if (stale && stale.id !== row.id) {
    deleteLocalVideoRows([stale.id])
  }

  const size = row.file_size > 0 ? row.file_size : statSync(destPath).size
  const hash = row.file_hash || computeFileFingerprint(destPath, size)
  const updated = relocateLocalVideo(row.id, {
    file_path: destPath,
    title: cleanTitle,
    folder: dirname(destPath),
    file_size: size,
    file_hash: hash
  })
  return toLocalVideoItem(updated ?? row)
}

export function recordPlayLocalVideo(id: number): { play_count: number; last_played_at: number } {
  return recordLocalVideoPlay(id)
}

export async function batchRenameLocalVideos(
  items: LocalVideoBatchRenameItem[]
): Promise<LocalVideoBatchRenameResult> {
  let renamed = 0
  let skipped = 0
  let failed = 0
  const errors: string[] = []
  for (const item of items) {
    const row = getLocalVideoRowById(item.id)
    if (!row) {
      skipped++
      continue
    }
    const clean = item.newTitle.trim()
    if (!clean || clean === row.title) {
      skipped++
      continue
    }
    try {
      await renameLocalVideo(item.id, clean)
      renamed++
    } catch (error) {
      failed++
      errors.push(`${row.title}：${(error as Error).message}`)
    }
  }
  return { renamed, skipped, failed, errors: errors.slice(0, 20) }
}

function sanitizeSubdirName(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 60)
  return cleaned || fallback
}

function pickUniqueDestPath(dir: string, baseName: string, ext: string): string {
  let candidate = join(dir, `${baseName}${ext}`)
  let n = 1
  while (existsSync(candidate)) {
    candidate = join(dir, `${baseName}_${n}${ext}`)
    n++
  }
  return candidate
}

export async function archiveLocalVideosByRule(
  options: LocalVideoArchiveOptions
): Promise<LocalVideoArchiveResult> {
  let targetDir = (options.targetDir || '').trim()
  if (!targetDir) {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const dialogOpts: Electron.OpenDialogOptions = {
      title: options.mode === 'move' ? '选择归档移动目标根目录' : '选择归档复制目标根目录',
      properties: ['openDirectory', 'createDirectory']
    }
    const res = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true, processed: 0, skipped: 0, failed: 0, targetDir: '', errors: [] }
    }
    targetDir = res.filePaths[0]
  }

  targetDir = resolve(targetDir)
  if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true })

  let processed = 0
  let skipped = 0
  let failed = 0
  const errors: string[] = []

  for (const id of options.ids) {
    const row = getLocalVideoRowById(id)
    if (!row || !existsSync(row.file_path)) {
      skipped++
      continue
    }
    const ratingFolder = row.rating ? `${row.rating}级` : '未评级'
    const manualTags = safeParseJson<string[]>(row.manual_tags, [])
    const aiTags = safeParseJson<string[]>(row.analysis_tags, [])
    const primaryTag = sanitizeSubdirName(manualTags[0] || aiTags[0] || '', '无标签')

    let destDir = targetDir
    if (options.structure === 'by_rating') {
      destDir = join(targetDir, ratingFolder)
    } else if (options.structure === 'by_tag') {
      destDir = join(targetDir, primaryTag)
    } else if (options.structure === 'by_rating_tag') {
      destDir = join(targetDir, ratingFolder, primaryTag)
    }
    if (!existsSync(destDir)) mkdirSync(destDir, { recursive: true })

    const parsed = parse(row.file_path)
    const directDest = join(destDir, `${parsed.name}${parsed.ext}`)
    if (resolve(directDest).toLowerCase() === resolve(row.file_path).toLowerCase()) {
      skipped++
      continue
    }

    const finalDest = existsSync(directDest)
      ? pickUniqueDestPath(destDir, parsed.name, parsed.ext)
      : directDest

    try {
      if (options.mode === 'copy') {
        await copyFile(row.file_path, finalDest)
      } else {
        await moveFileSafe(row.file_path, finalDest)
        const size = row.file_size > 0 ? row.file_size : statSync(finalDest).size
        const hash = row.file_hash || computeFileFingerprint(finalDest, size)
        relocateLocalVideo(row.id, {
          file_path: finalDest,
          title: parse(finalDest).name,
          folder: dirname(finalDest),
          file_size: size,
          file_hash: hash
        })
      }
      processed++
    } catch (error) {
      failed++
      errors.push(`${row.title}：${(error as Error).message}`)
    }
  }

  return {
    canceled: false,
    processed,
    skipped,
    failed,
    targetDir,
    errors: errors.slice(0, 20)
  }
}

export async function renameLocalFolder(
  folderPath: string,
  rawNewName: string
): Promise<LocalVideoRenameFolderResult> {
  const oldPath = resolve(folderPath)
  const parentDir = dirname(oldPath)
  if (!oldPath || parentDir === oldPath) {
    throw new Error('磁盘根目录不支持重命名')
  }
  if (!existsSync(oldPath)) {
    throw new Error(`文件夹不存在：${oldPath}`)
  }

  const cleanName = validateBaseName(rawNewName, '文件夹名称')
  const newPath = join(parentDir, cleanName)
  if (newPath === oldPath) {
    return { oldPath, newPath, updated: 0 }
  }

  const sameCaseInsensitive = newPath.toLowerCase() === oldPath.toLowerCase()
  if (!sameCaseInsensitive && existsSync(newPath)) {
    throw new Error(`同级目录下已存在同名文件夹：${cleanName}`)
  }

  await moveFileSafe(oldPath, newPath)

  const updated = renameLocalFolderRows(oldPath, newPath, sep)

  // 同步更新已记住的根目录列表，保证后续「同步目录」仍能扫到重命名后的目录
  const oldLower = oldPath.toLowerCase()
  const prefixLower = oldLower + sep.toLowerCase()
  const nextRoots = getSavedRoots().map((root) => {
    const abs = resolve(root)
    const lower = abs.toLowerCase()
    if (lower === oldLower || lower.startsWith(prefixLower)) {
      return newPath + abs.slice(oldPath.length)
    }
    return abs
  })
  if (nextRoots.length > 0) {
    setSetting(LOCAL_VIDEO_ROOTS_KEY, JSON.stringify(compactRoots(nextRoots)))
  }

  return { oldPath, newPath, updated }
}

export async function pickAndImportLocalFiles(): Promise<LocalVideoImportResult> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: Electron.OpenDialogOptions = {
    title: '选择要导入的视频文件',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: '视频文件',
        extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'flv', 'm4v', 'ts', 'wmv']
      },
      { name: '所有文件', extensions: ['*'] }
    ]
  }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (res.canceled || res.filePaths.length === 0) {
    return { imported: 0, moved: 0, skipped: 0, total: 0 }
  }
  return importLocalVideoPaths(res.filePaths)
}

export async function pickAndImportLocalFolder(): Promise<LocalVideoImportResult> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: Electron.OpenDialogOptions = {
    title: '选择包含视频的文件夹',
    properties: ['openDirectory']
  }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (res.canceled || res.filePaths.length === 0) {
    return { imported: 0, moved: 0, skipped: 0, total: 0 }
  }
  return importLocalVideoPaths(res.filePaths)
}

export async function removeLocalVideos(
  ids: number[],
  deleteDiskFiles = false
): Promise<number> {
  const removed = deleteLocalVideoRows(ids)
  const dir = coversDir()
  for (const row of removed) {
    activeIds.delete(row.id)
    if (row.cover_path && row.cover_path.startsWith(dir) && existsSync(row.cover_path)) {
      await rm(row.cover_path, { force: true }).catch(() => undefined)
    }
    if (deleteDiskFiles && existsSync(row.file_path)) {
      await rm(row.file_path, { force: true }).catch(() => undefined)
    }
  }
  return removed.length
}

export function rateLocalVideo(id: number, rating: string): LocalVideoItem | undefined {
  const row = setLocalVideoRating(id, rating)
  return row ? toLocalVideoItem(row) : undefined
}

export function batchRateLocalVideos(ids: number[], rating: string): number {
  return batchSetLocalVideoRating(ids, rating)
}

export function openLocalVideoInFolder(id: number): void {
  const row = getLocalVideoRowById(id)
  if (!row) throw new Error('本地视频记录不存在')
  if (existsSync(row.file_path)) {
    shell.showItemInFolder(row.file_path)
  } else if (row.folder && existsSync(row.folder)) {
    void shell.openPath(row.folder)
  } else {
    throw new Error(`文件不存在：${row.file_path}`)
  }
}

export async function openLocalVideoExternal(id: number): Promise<void> {
  const row = getLocalVideoRowById(id)
  if (!row) throw new Error('本地视频记录不存在')
  if (!existsSync(row.file_path)) {
    throw new Error(`文件不存在：${row.file_path}`)
  }
  const failure = await shell.openPath(row.file_path)
  if (failure) throw new Error(failure)
}

export function getAnalyzingLocalVideoIds(): number[] {
  return [...activeIds]
}

export function stopLocalVideoAnalysis(): void {
  if (activeController && !activeController.signal.aborted) {
    activeController.abort(new Error('已停止分析'))
  }
}

export function initLocalVideosService(): void {
  resetStaleLocalVideoAnalysis()
  purgeRecycleBinRows()
  // 上次中途退出时还没来得及生成封面或指纹的条目，启动后在后台逐个补齐
  const missing = listLocalVideoRows()
    .filter((row) => existsSync(row.file_path) && (!row.cover_path || !row.file_hash))
    .map((row) => row.id)
  if (missing.length > 0) {
    enqueueMetaExtraction(missing)
  }
}

function isRetryableError(error: unknown): boolean {
  if (error instanceof AiHttpError) return error.status === 429 || error.status >= 500
  const name = (error as Error)?.name
  return name === 'TimeoutError' || name === 'TypeError'
}

export async function analyzeLocalVideos(
  ids: number[],
  providerId?: string | null
): Promise<{ started: number }> {
  const uniqueIds = [...new Set(ids)].filter((id) => !activeIds.has(id))
  if (uniqueIds.length === 0) return { started: 0 }

  // 启动前先校验 AI 提供方是否配置好，错误能立刻抛回界面
  const provider = resolveProvider(providerId ?? null)
  const client = createClientFor(provider.id)
  const settings = getAnalysisSettings()
  const limiter = new RateLimiter(settings.rpm)

  const asrProviderId = settings.transcribe ? getDefaultAsrProviderId() : null
  const asrProvider = asrProviderId ? resolveAsrProvider(asrProviderId) : null
  const asr = asrProvider
    ? {
        client: createAsrClient(asrProvider),
        provider: asrProvider,
        limiter: new RateLimiter(settings.asrRpm)
      }
    : null

  const prompts = {
    single: buildSinglePrompt(settings.prompt),
    segment: buildSegmentPrompt(settings.prompt),
    reduce: buildReducePrompt(settings.prompt)
  }

  const controller = new AbortController()
  activeController = controller

  for (const id of uniqueIds) {
    activeIds.add(id)
    setLocalVideoAnalysisStatus(id, 'analyzing', null)
    broadcastProgress({ id, status: 'analyzing', stage: 'probe' })
  }

  const completeWithRetry = async (
    request: Omit<VisionRequest, 'signal'>,
    label: string
  ): Promise<string> => {
    for (let attempt = 0; ; attempt++) {
      await limiter.wait(controller.signal)
      try {
        const res = await client.complete({ ...request, signal: controller.signal })
        return res.text
      } catch (error) {
        if (controller.signal.aborted) throw error
        if (attempt === 0 && isRetryableError(error)) {
          console.warn(`[LocalAI] ${label} 请求失败，重试一次：${(error as Error).message}`)
          continue
        }
        throw error
      }
    }
  }

  const analyzeOne = async (id: number): Promise<void> => {
    const row = getLocalVideoRowById(id)
    if (!row) return

    const emitStage = (stage: AnalysisStage, detail?: string): void => {
      broadcastProgress({ id, status: 'analyzing', stage, detail })
    }

    try {
      if (!existsSync(row.file_path)) {
        throw new Error(`本地视频文件不存在：${row.file_path}`)
      }
      controller.signal.throwIfAborted()

      emitStage('probe')
      const info = await probeMedia(row.file_path)
      updateLocalVideoMeta(row.id, {
        duration: info.duration,
        width: info.width,
        height: info.height
      })

      const plan = planAnalysis(info.duration, {
        segmentSeconds: settings.segmentSeconds,
        maxMinutes: settings.maxMinutes,
        skipOverMinutes: settings.skipOverMinutes,
        framesShort: settings.framesShort,
        framesPerSegment: settings.framesPerSegment,
        mosaic: settings.mosaic
      })
      controller.signal.throwIfAborted()

      const postContext = {
        desc: row.title,
        caption: row.title,
        aweme_type: 0,
        nickname: basename(row.folder) || '本地视频',
        create_time: ''
      }

      const single = plan.windows.length === 1
      const asrActive = asr && info.hasAudio ? asr : null
      const allSegments: TranscriptSegment[] = []
      const understandings: SegmentUnderstanding[] = []
      let singleFrames: Awaited<ReturnType<typeof extractWindowFrames>> | null = null
      let anyTranscribed = false
      let allSilent = true

      for (const window of plan.windows) {
        controller.signal.throwIfAborted()
        const progress = single ? undefined : `第 ${window.index + 1}/${plan.windows.length} 段`

        let windowSegments: TranscriptSegment[] = []
        let windowTranscribed = false
        let windowSilent = true

        if (asrActive) {
          emitStage('transcribe', progress)
          try {
            const tr = await transcribeWindow(row.file_path, window, {
              client: asrActive.client,
              provider: asrActive.provider,
              limiter: asrActive.limiter,
              signal: controller.signal
            })
            windowSegments = tr.segments
            windowTranscribed = true
            windowSilent = tr.silent
            anyTranscribed = true
            if (!tr.silent) allSilent = false
            allSegments.push(...tr.segments)
          } catch (error) {
            if (controller.signal.aborted) throw error
            console.warn(`[LocalAI] 语音转写失败，改走纯画面分析：${(error as Error).message}`)
          }
        }

        emitStage('frames', progress)
        const frames = await extractWindowFrames(row.file_path, window, {
          maxFrames: plan.framesPerWindow,
          mosaic: plan.mosaic,
          signal: controller.signal
        })
        controller.signal.throwIfAborted()

        if (single) {
          singleFrames = frames
          break
        }

        emitStage('segment', progress)
        const segText = await completeWithRetry(
          {
            system: prompts.segment,
            prompt: buildSegmentMessage({
              post: postContext,
              duration: info.duration,
              window,
              totalWindows: plan.windows.length,
              times: frames.times,
              mosaic: frames.mosaic,
              imageCount: frames.images.length,
              transcript: windowSegments,
              transcribed: windowTranscribed,
              silent: windowSilent
            }),
            images: frames.images,
            json: true,
            maxOutputTokens: 2048
          },
          `本地视频 #${id} 第 ${window.index + 1} 段`
        )
        understandings.push(parseSegmentUnderstanding(segText, window))
      }

      allSegments.sort((a, b) => a.start - b.start)

      let analysis: VideoAnalysis
      if (single && singleFrames) {
        emitStage('segment')
        const text = await completeWithRetry(
          {
            system: prompts.single,
            prompt: buildSingleMessage({
              post: postContext,
              duration: info.duration,
              times: singleFrames.times,
              mosaic: singleFrames.mosaic,
              imageCount: singleFrames.images.length,
              transcript: allSegments,
              transcribed: anyTranscribed,
              silent: allSilent
            }),
            images: singleFrames.images,
            json: true,
            maxOutputTokens: 4096
          },
          `本地视频 #${id}`
        )
        analysis = parseVideoAnalysis(text, info.duration)
      } else {
        emitStage('reduce')
        const text = await completeWithRetry(
          {
            system: prompts.reduce,
            prompt: buildReduceMessage({
              post: postContext,
              duration: info.duration,
              partial: plan.partial,
              segments: understandings,
              anySpeech: allSegments.length > 0
            }),
            images: [],
            json: true,
            maxOutputTokens: 4096
          },
          `本地视频 #${id} 汇总`
        )
        analysis = parseVideoAnalysis(text, info.duration)
        if (!analysis.chapters.length) {
          analysis.chapters = understandings.map((u) => ({
            start: u.start,
            end: u.end,
            title: u.scene || u.summary.slice(0, 20),
            summary: u.summary,
            tags: u.tags.slice(0, 6)
          }))
        }
      }

      const category = [analysis.category.primary, analysis.category.secondary]
        .filter(Boolean)
        .join(' / ')
      const scene = [analysis.setting.location, analysis.setting.place].filter(Boolean).join(' · ')
      const tags = analysis.tags.map((t) => t.name).filter(Boolean)

      saveLocalVideoAnalysis(id, {
        model: provider.model,
        summary: analysis.summary,
        content: analysis.content,
        category,
        scene,
        contentLevel: analysis.rating.level,
        tags,
        chapters: analysis.chapters,
        transcript: allSegments,
        duration: info.duration,
        width: info.width,
        height: info.height
      })
      broadcastProgress({ id, status: 'done' })
    } catch (error) {
      if (controller.signal.aborted) {
        setLocalVideoAnalysisStatus(id, 'idle', null)
        broadcastProgress({ id, status: 'idle' })
      } else {
        const message = (error as Error).message || String(error)
        setLocalVideoAnalysisStatus(id, 'failed', message)
        broadcastProgress({ id, status: 'failed', error: message })
      }
    } finally {
      activeIds.delete(id)
    }
  }

  // 后台并发跑分析队列，立即返回 started 数量
  void runWithConcurrency(
    uniqueIds.map((id) => () => analyzeOne(id)),
    Math.max(1, settings.concurrency),
    { shouldStop: () => controller.signal.aborted }
  ).finally(() => {
    if (activeController === controller) activeController = null
  })

  return { started: uniqueIds.length }
}
