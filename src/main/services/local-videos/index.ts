import { app, BrowserWindow, dialog, shell } from 'electron'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readdirSync, statSync, type Dirent, type Stats } from 'fs'
import { rm } from 'fs/promises'
import { basename, dirname, extname, join, parse, resolve, sep } from 'path'
import {
  batchSetLocalVideoRating,
  deleteLocalVideoRows,
  getLocalVideoRowById,
  getLocalVideoRowByPath,
  insertLocalVideo,
  listLocalVideoRows,
  resetStaleLocalVideoAnalysis,
  saveLocalVideoAnalysis,
  setLocalVideoAnalysisStatus,
  setLocalVideoRating,
  updateLocalVideoMeta,
  type DbLocalVideoRow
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
  LocalVideoImportResult,
  LocalVideoItem,
  LocalVideoProgressEvent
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

export function toLocalVideoItem(row: DbLocalVideoRow): LocalVideoItem {
  return {
    id: row.id,
    file_path: row.file_path,
    file_url_path: toUrlPath(row.file_path),
    title: row.title,
    folder: row.folder,
    cover_path: row.cover_path,
    cover_url_path: row.cover_path && existsSync(row.cover_path) ? toUrlPath(row.cover_path) : '',
    file_size: row.file_size,
    duration: row.duration,
    width: row.width,
    height: row.height,
    rating: row.rating,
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
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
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

async function generateCoverThumbnail(videoPath: string): Promise<string> {
  const hash = createHash('sha1').update(videoPath).digest('hex').slice(0, 16)
  const outPath = join(coversDir(), `${hash}.jpg`)
  const seconds = getVideoCoverFrameSeconds()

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
        // 严格串行：先 ffprobe 再 ffmpeg 抽 1 帧缩略图，大文件不抢磁盘 IO
        const info = await probeMedia(row.file_path).catch(() => null)
        const coverPath = await generateCoverThumbnail(row.file_path).catch(() => '')
        updateLocalVideoMeta(row.id, {
          cover_path: coverPath || undefined,
          duration: info?.duration,
          width: info?.width,
          height: info?.height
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

export function listLocalVideos(): LocalVideoItem[] {
  return listLocalVideoRows().map(toLocalVideoItem)
}

export async function importLocalVideoPaths(rawPaths: string[]): Promise<LocalVideoImportResult> {
  const files = collectVideoFilesFromPaths(rawPaths)
  let imported = 0
  let skipped = 0
  const insertedIds: number[] = []

  for (const filePath of files) {
    if (getLocalVideoRowByPath(filePath)) {
      skipped++
      continue
    }
    let size = 0
    try {
      size = statSync(filePath).size
    } catch {
      size = 0
    }
    const title = parse(filePath).name || basename(filePath)
    const folder = dirname(filePath)
    const row = insertLocalVideo({
      file_path: filePath,
      title,
      folder,
      file_size: size
    })
    insertedIds.push(row.id)
    imported++
  }

  // 立即入库返回，封面与时长放到后台逐个串行生成，大文件绝不卡住导入
  if (insertedIds.length > 0) {
    enqueueMetaExtraction(insertedIds)
  }

  return { imported, skipped, total: files.length }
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
    return { imported: 0, skipped: 0, total: 0 }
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
    return { imported: 0, skipped: 0, total: 0 }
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
  // 上次中途退出时还没来得及生成封面的条目，启动后在后台逐个补齐
  const missing = listLocalVideoRows()
    .filter((row) => !row.cover_path && existsSync(row.file_path))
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
