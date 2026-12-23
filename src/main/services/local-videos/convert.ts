import { BrowserWindow } from 'electron'
import { execFile, spawn } from 'child_process'
import { createHash } from 'crypto'
import { closeSync, existsSync, openSync, readSync, statSync } from 'fs'
import { copyFile, rename, rm, unlink } from 'fs/promises'
import { basename, dirname, extname, join, parse } from 'path'
import { promisify } from 'util'
import {
  deleteLocalVideoRows,
  getLocalVideoRowById,
  getLocalVideoRowByPath,
  insertLocalVideo,
  relocateLocalVideo,
  setLocalVideoManualTags,
  setLocalVideoRating,
  setLocalVideoRemark,
  updateLocalVideoMeta
} from '../../database'
import { ffmpegPath } from '../../utils/ffmpeg-path'
import { probeMedia, runFfprobe } from '../ai/ffmpeg'
import { toLocalVideoItem } from './index'
import type {
  LocalVideoCodecInfo,
  LocalVideoConvertStartResult,
  LocalVideoProgressEvent
} from '../../../shared/local-videos'

const execFileAsync = promisify(execFile)
const PROGRESS_CHANNEL = 'localVideos:progress'
const FINGERPRINT_CHUNK_BYTES = 64 * 1024

const convertingIds = new Set<number>()
let convertController: AbortController | null = null
let cachedAvailableEncoders: Promise<Set<string>> | null = null

const BROWSER_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'flac', 'vorbis'])
const MP4_COPYABLE_AUDIO_CODECS = new Set(['aac', 'mp3'])

function broadcastConvertProgress(payload: LocalVideoProgressEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(PROGRESS_CHANNEL, payload)
  }
}

function getAvailableEncoders(): Promise<Set<string>> {
  if (!cachedAvailableEncoders) {
    cachedAvailableEncoders = execFileAsync(ffmpegPath, ['-hide_banner', '-encoders'], {
      timeout: 15_000,
      maxBuffer: 2 << 20,
      encoding: 'utf8',
      windowsHide: true
    })
      .then(({ stdout }) => {
        const set = new Set<string>()
        for (const line of stdout.split(/\r?\n/)) {
          const m = line.match(/^\s*[VAS.][F.][S.][X.][B.][D.]\s+([a-zA-Z0-9_]+)\s+/)
          if (m) set.add(m[1])
        }
        return set
      })
      .catch(() => new Set<string>())
  }
  return cachedAvailableEncoders
}

function computeFastFingerprint(filePath: string, knownSize?: number): string {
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
      const tailBuf = Buffer.allocUnsafe(tailLen)
      const readTail = readSync(fd, tailBuf, 0, tailLen, size - tailLen)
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

async function moveFileWithRetry(src: string, dest: string): Promise<void> {
  const retryDelays = [150, 300, 600, 1000]
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(src, dest)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'EXDEV') {
        await copyFile(src, dest)
        await unlink(src)
        return
      }
      if (
        (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') &&
        attempt < retryDelays.length
      ) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt]))
        continue
      }
      throw error
    }
  }
}

function uniqueOutputMp4Path(dir: string, baseName: string, suffix = ''): string {
  let candidate = join(dir, `${baseName}${suffix}.mp4`)
  let counter = 1
  while (existsSync(candidate)) {
    candidate = join(dir, `${baseName}${suffix} (${counter}).mp4`)
    counter++
  }
  return candidate
}

/** 探测本地视频的封装/视频/音频编码信息，并给出人类可读的不可播原因与建议方案 */
export async function getLocalVideoCodecInfo(id: number): Promise<LocalVideoCodecInfo> {
  const row = getLocalVideoRowById(id)
  if (!row) throw new Error('本地视频记录不存在')
  if (!existsSync(row.file_path)) throw new Error(`原视频文件不存在：${row.file_path}`)

  const raw = await runFfprobe([
    '-show_entries',
    'format=format_name,duration:stream=codec_type,codec_name,profile,pix_fmt,width,height',
    '-of',
    'json',
    row.file_path
  ])

  const parsed = JSON.parse(raw) as {
    format?: { format_name?: string; duration?: string }
    streams?: {
      codec_type?: string
      codec_name?: string
      profile?: string
      pix_fmt?: string
      width?: number
      height?: number
    }[]
  }

  const vStream = parsed.streams?.find((s) => s.codec_type === 'video')
  const aStream = parsed.streams?.find((s) => s.codec_type === 'audio')
  const videoCodec = (vStream?.codec_name || '').toLowerCase()
  const videoProfile = vStream?.profile || ''
  const pixFmt = (vStream?.pix_fmt || '').toLowerCase()
  const audioCodec = (aStream?.codec_name || '').toLowerCase()
  const container = parsed.format?.format_name || extname(row.file_path).replace(/^\./, '')
  const duration = parseFloat(parsed.format?.duration || '') || row.duration || 0
  const width = vStream?.width || row.width || 0
  const height = vStream?.height || row.height || 0

  const is8BitH264 =
    videoCodec === 'h264' &&
    (!pixFmt || pixFmt === 'yuv420p' || pixFmt === 'yuvj420p') &&
    !/high 10|high 4:2:2|high 4:4:4/i.test(videoProfile)

  const ext = extname(row.file_path).toLowerCase()
  const recommendedMode: 'remux' | 'transcode' = is8BitH264 ? 'remux' : 'transcode'

  let diagnosis: string
  if (!videoCodec) {
    diagnosis = '未检测到有效视频流，文件可能已损坏或为纯音频文件'
  } else if (videoCodec === 'hevc') {
    diagnosis = `视频编码为 H.265 / HEVC（${pixFmt || '未知色深'}），浏览器内核在 Windows 下常因缺少解码器无法播放`
  } else if (videoCodec === 'h264' && !is8BitH264) {
    diagnosis = `视频为 H.264 但色深/采样为 ${pixFmt || videoProfile}（如 10-bit / 4:2:2），浏览器仅支持 8-bit yuv420p`
  } else if (videoCodec !== 'h264' && videoCodec !== 'vp8' && videoCodec !== 'vp9' && videoCodec !== 'av1') {
    diagnosis = `视频编码为 ${videoCodec.toUpperCase()}（${pixFmt || '默认'}），浏览器不支持直接解码`
  } else if (audioCodec && !BROWSER_AUDIO_CODECS.has(audioCodec)) {
    diagnosis = `音轨编码为 ${audioCodec.toUpperCase()}，浏览器不支持该音频格式（可保留原画质仅转音频）`
  } else if (ext !== '.mp4') {
    diagnosis = `容器格式为 ${ext.toUpperCase()}（内部已是标准 H.264），可几秒极速无损转封装为通用 MP4`
  } else {
    diagnosis = `当前编码为 ${videoCodec.toUpperCase()}${pixFmt ? ` (${pixFmt})` : ''}${audioCodec ? ` + ${audioCodec.toUpperCase()}` : ''}，可能存在封装头不兼容，转换后即可流畅播放`
  }

  return {
    container,
    videoCodec,
    videoProfile,
    pixFmt,
    audioCodec,
    width,
    height,
    duration,
    diagnosis,
    recommendedMode
  }
}

interface EncoderCandidate {
  name: string
  label: string
  videoArgs: string[]
}

async function resolveVideoEncoderCandidates(): Promise<EncoderCandidate[]> {
  const available = await getAvailableEncoders()
  const list: EncoderCandidate[] = []

  // 自动优先探测显卡硬件加速编码，失败会自动回退到 libx264 软编
  if (process.platform === 'win32') {
    if (available.has('h264_nvenc')) {
      list.push({
        name: 'h264_nvenc',
        label: 'NVIDIA 硬件加速',
        videoArgs: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '22', '-pix_fmt', 'yuv420p']
      })
    }
    if (available.has('h264_qsv')) {
      list.push({
        name: 'h264_qsv',
        label: 'Intel 核显加速',
        videoArgs: ['-c:v', 'h264_qsv', '-global_quality', '22', '-pix_fmt', 'yuv420p']
      })
    }
    if (available.has('h264_amf')) {
      list.push({
        name: 'h264_amf',
        label: 'AMD 硬件加速',
        videoArgs: ['-c:v', 'h264_amf', '-quality', 'balanced', '-pix_fmt', 'yuv420p']
      })
    }
  } else if (process.platform === 'darwin' && available.has('h264_videotoolbox')) {
    list.push({
      name: 'h264_videotoolbox',
      label: 'Apple 硬件加速',
      videoArgs: ['-c:v', 'h264_videotoolbox', '-q:v', '65', '-pix_fmt', 'yuv420p']
    })
  }

  list.push({
    name: 'libx264',
    label: 'CPU 标准编码',
    videoArgs: ['-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p']
  })
  return list
}

function runFfmpegWithProgress(
  args: string[],
  durationSec: number,
  signal: AbortSignal,
  onPercent: (pct: number) => void
): Promise<void> {
  return new Promise<void>((resolvePromise, rejectPromise) => {
    if (signal.aborted) {
      rejectPromise(new Error('已取消转换'))
      return
    }

    const proc = spawn(
      ffmpegPath,
      ['-hide_banner', '-nostdin', '-y', ...args, '-progress', 'pipe:1', '-nostats'],
      { windowsHide: true }
    )

    let stderrTail = ''
    let stdoutBuf = ''
    let lastEmit = 0

    const onAbort = (): void => {
      try {
        proc.kill('SIGTERM')
      } catch {
        /* ignore */
      }
    }
    signal.addEventListener('abort', onAbort, { once: true })

    proc.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8')
      const lines = stdoutBuf.split(/\r?\n/)
      stdoutBuf = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.slice('out_time_us='.length).trim())
          if (Number.isFinite(us) && us > 0 && durationSec > 0) {
            const now = Date.now()
            if (now - lastEmit >= 350) {
              lastEmit = now
              const pct = Math.min(99, Math.max(1, Math.round((us / 1_000_000 / durationSec) * 100)))
              onPercent(pct)
            }
          }
        }
      }
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000)
    })

    proc.on('error', (err) => {
      signal.removeEventListener('abort', onAbort)
      rejectPromise(err)
    })

    proc.on('close', (code) => {
      signal.removeEventListener('abort', onAbort)
      if (signal.aborted) {
        rejectPromise(new Error('已取消转换'))
        return
      }
      if (code === 0) {
        onPercent(100)
        resolvePromise()
      } else {
        const tail = stderrTail.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 260)
        rejectPromise(new Error(tail || `ffmpeg 退出码 ${code}`))
      }
    })
  })
}

async function convertSingleLocalVideo(
  id: number,
  replaceOriginal: boolean,
  signal: AbortSignal
): Promise<void> {
  const row = getLocalVideoRowById(id)
  if (!row) return
  if (!existsSync(row.file_path)) {
    throw new Error(`原视频文件不存在：${row.file_path}`)
  }

  const emit = (patch: Partial<LocalVideoProgressEvent>): void => {
    broadcastConvertProgress({
      id,
      status: row.analysis_status,
      converting: true,
      ...patch
    })
  }

  emit({ convertPercent: 0, convertDetail: '正在检测视频编码…' })
  const codecInfo = await getLocalVideoCodecInfo(id)
  const duration = codecInfo.duration || row.duration || 0
  const dir = dirname(row.file_path)
  const parsed = parse(row.file_path)
  const tempOut = join(dir, `.dym_conv_${row.id}_${Date.now()}.mp4`)

  const audioArgs = codecInfo.audioCodec
    ? MP4_COPYABLE_AUDIO_CODECS.has(codecInfo.audioCodec) && codecInfo.recommendedMode === 'remux'
      ? ['-c:a', 'copy']
      : ['-c:a', 'aac', '-b:a', '192k']
    : ['-an']

  let succeeded = false
  try {
    if (codecInfo.recommendedMode === 'remux') {
      emit({ convertPercent: 5, convertDetail: '极速无损转封装中…' })
      try {
        await runFfmpegWithProgress(
          [
            '-i',
            row.file_path,
            '-map',
            '0:v:0',
            ...(codecInfo.audioCodec ? ['-map', '0:a:0?'] : []),
            '-c:v',
            'copy',
            ...audioArgs,
            '-movflags',
            '+faststart',
            tempOut
          ],
          duration,
          signal,
          (pct) => emit({ convertPercent: pct, convertDetail: `极速无损转封装 ${pct}%` })
        )
        succeeded = true
      } catch (err) {
        if (signal.aborted) throw err
        // 无损转封装失败（如封装流损坏），自动回退重编码
        await rm(tempOut, { force: true }).catch(() => undefined)
      }
    }

    if (!succeeded) {
      const candidates = await resolveVideoEncoderCandidates()
      let lastErr: Error | null = null
      for (const enc of candidates) {
        if (signal.aborted) throw new Error('已取消转换')
        emit({ convertPercent: 2, convertDetail: `转码为 H.264 MP4（${enc.label}）…` })
        try {
          await runFfmpegWithProgress(
            [
              '-i',
              row.file_path,
              '-map',
              '0:v:0',
              ...(codecInfo.audioCodec ? ['-map', '0:a:0?'] : []),
              '-vf',
              'scale=trunc(iw/2)*2:trunc(ih/2)*2',
              ...enc.videoArgs,
              ...(codecInfo.audioCodec ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
              '-movflags',
              '+faststart',
              tempOut
            ],
            duration,
            signal,
            (pct) => emit({ convertPercent: pct, convertDetail: `${enc.label}转码 ${pct}%` })
          )
          succeeded = true
          break
        } catch (err) {
          if (signal.aborted) throw err
          lastErr = err as Error
          await rm(tempOut, { force: true }).catch(() => undefined)
        }
      }
      if (!succeeded) {
        throw lastErr ?? new Error('视频转码失败')
      }
    }

    if (!existsSync(tempOut) || statSync(tempOut).size <= 0) {
      throw new Error('转码输出文件为空')
    }

    const origExtLower = parsed.ext.toLowerCase()
    let finalPath: string

    if (replaceOriginal) {
      if (origExtLower === '.mp4') {
        // 原文件就是 .mp4：先移开备份，再原子替换，失败可回滚
        const backupPath = join(dir, `.dym_orig_${row.id}_${Date.now()}.mp4.bak`)
        await moveFileWithRetry(row.file_path, backupPath)
        try {
          await moveFileWithRetry(tempOut, row.file_path)
          await rm(backupPath, { force: true }).catch(() => undefined)
          finalPath = row.file_path
        } catch (swapErr) {
          // 回滚恢复原文件
          await moveFileWithRetry(backupPath, row.file_path).catch(() => undefined)
          throw swapErr
        }
      } else {
        finalPath = uniqueOutputMp4Path(dir, parsed.name)
        await moveFileWithRetry(tempOut, finalPath)
        await rm(row.file_path, { force: true }).catch(() => undefined)
      }

      const newSize = statSync(finalPath).size
      const newHash = computeFastFingerprint(finalPath, newSize)
      const probed = await probeMedia(finalPath).catch(() => null)
      const stale = getLocalVideoRowByPath(finalPath)
      if (stale && stale.id !== row.id) {
        deleteLocalVideoRows([stale.id])
      }
      relocateLocalVideo(row.id, {
        file_path: finalPath,
        title: parse(finalPath).name || basename(finalPath),
        folder: dir,
        file_size: newSize,
        file_hash: newHash
      })
      if (probed) {
        updateLocalVideoMeta(row.id, {
          duration: probed.duration,
          width: probed.width,
          height: probed.height
        })
      }
      const fresh = getLocalVideoRowById(row.id)!
      broadcastConvertProgress({
        id: row.id,
        status: fresh.analysis_status,
        converting: false,
        convertDone: true,
        item: toLocalVideoItem(fresh, Date.now())
      })
    } else {
      // 保留原文件：另存一份通用 MP4 并入库继承评级、标签与备注
      finalPath = uniqueOutputMp4Path(dir, parsed.name, origExtLower === '.mp4' ? '_h264' : '')
      await moveFileWithRetry(tempOut, finalPath)
      const newSize = statSync(finalPath).size
      const newHash = computeFastFingerprint(finalPath, newSize)
      const probed = await probeMedia(finalPath).catch(() => null)
      const created = insertLocalVideo({
        file_path: finalPath,
        title: parse(finalPath).name || basename(finalPath),
        folder: dir,
        cover_path: row.cover_path || '',
        file_size: newSize,
        file_hash: newHash,
        duration: probed?.duration ?? row.duration,
        width: probed?.width ?? row.width,
        height: probed?.height ?? row.height
      })
      if (row.rating) setLocalVideoRating(created.id, row.rating)
      if (row.remark) setLocalVideoRemark(created.id, row.remark)
      if (row.manual_tags) {
        try {
          const tags = JSON.parse(row.manual_tags) as string[]
          if (Array.isArray(tags) && tags.length > 0) setLocalVideoManualTags(created.id, tags)
        } catch {
          /* ignore */
        }
      }
      const freshNew = getLocalVideoRowById(created.id)!
      broadcastConvertProgress({
        id: row.id,
        status: row.analysis_status,
        converting: false,
        convertDone: true,
        convertedNewItem: toLocalVideoItem(freshNew)
      })
    }
  } catch (error) {
    await rm(tempOut, { force: true }).catch(() => undefined)
    throw error
  }
}

/** 串行队列转换一批本地视频为通用 H.264 MP4（不抢 CPU/GPU，实时推送进度） */
export async function convertLocalVideosToMp4(
  ids: number[],
  replaceOriginal = true
): Promise<LocalVideoConvertStartResult> {
  const uniqueIds = [...new Set(ids)].filter((id) => !convertingIds.has(id))
  if (uniqueIds.length === 0) return { started: 0 }

  const controller = new AbortController()
  convertController = controller
  for (const id of uniqueIds) {
    convertingIds.add(id)
    const row = getLocalVideoRowById(id)
    broadcastConvertProgress({
      id,
      status: row?.analysis_status ?? 'idle',
      converting: true,
      convertPercent: 0,
      convertDetail: '等待转换…'
    })
  }

  void (async () => {
    try {
      for (const id of uniqueIds) {
        if (controller.signal.aborted) {
          convertingIds.delete(id)
          broadcastConvertProgress({
            id,
            status: 'idle',
            converting: false,
            convertError: '已取消转换'
          })
          continue
        }
        try {
          await convertSingleLocalVideo(id, replaceOriginal, controller.signal)
        } catch (error) {
          const msg = (error as Error).message || String(error)
          broadcastConvertProgress({
            id,
            status: 'idle',
            converting: false,
            convertError: msg
          })
        } finally {
          convertingIds.delete(id)
        }
      }
    } finally {
      if (convertController === controller) convertController = null
    }
  })()

  return { started: uniqueIds.length }
}

export function stopLocalVideoConversion(): void {
  if (convertController && !convertController.signal.aborted) {
    convertController.abort()
  }
}

export function getConvertingLocalVideoIds(): number[] {
  return [...convertingIds]
}
