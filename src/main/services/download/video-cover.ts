import { execFile } from 'child_process'
import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'fs'
import { join } from 'path'
import { promisify } from 'util'
import { getSetting } from '../../database'

const execFileAsync = promisify(execFile)

export const USE_VIDEO_FRAME_COVER_KEY = 'use_video_frame_cover'
export const VIDEO_COVER_FRAME_SECONDS_KEY = 'video_cover_frame_seconds'
export const DEFAULT_VIDEO_COVER_SECONDS = 1

export function isVideoFrameCoverEnabled(): boolean {
  return getSetting(USE_VIDEO_FRAME_COVER_KEY) === 'true'
}

export function getVideoCoverFrameSeconds(): number {
  const raw = getSetting(VIDEO_COVER_FRAME_SECONDS_KEY)
  if (raw === null || raw.trim() === '') return DEFAULT_VIDEO_COVER_SECONDS
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return DEFAULT_VIDEO_COVER_SECONDS
  return Math.min(600, n)
}

function findPrimaryVideoFile(folderPath: string): string | null {
  if (!existsSync(folderPath)) return null
  try {
    const files = readdirSync(folderPath)
    // 优先匹配常规正片命名，避免命中图集实况 _live_N.mp4
    const preferred = files.find((f) => f.endsWith('_video.mp4'))
    if (preferred) return join(folderPath, preferred)
    const fallback = files
      .filter((f) => /\.(mp4|mov|avi)$/i.test(f) && !/_live_\d+\./i.test(f))
      .sort()[0]
    return fallback ? join(folderPath, fallback) : null
  } catch {
    return null
  }
}

async function runExtract(
  ffmpegBin: string,
  videoPath: string,
  outPath: string,
  seconds: number
): Promise<boolean> {
  const args =
    seconds > 0
      ? ['-y', '-ss', String(seconds), '-i', videoPath, '-frames:v', '1', '-q:v', '3', '-f', 'image2', outPath]
      : ['-y', '-i', videoPath, '-frames:v', '1', '-q:v', '3', '-f', 'image2', outPath]
  try {
    await execFileAsync(ffmpegBin, args, { timeout: 30_000, windowsHide: true })
    return existsSync(outPath) && statSync(outPath).size > 0
  } catch {
    return false
  }
}

/**
 * 使用内置 ffmpeg 从作品目录中的主视频抽帧，保存为 `{awemeId}_cover.jpg`。
 * 指定时间点无帧（例如视频短于该秒数）时自动回退到 0 秒首帧；
 * 成功后清理同目录旧的 `*_cover.*` 再原子替换。
 */
export async function extractVideoFrameCover(
  folderPath: string,
  awemeId: string,
  seconds = getVideoCoverFrameSeconds()
): Promise<string | null> {
  const videoPath = findPrimaryVideoFile(folderPath)
  if (!videoPath) return null

  const tmpPath = join(folderPath, `${awemeId}_cover.tmp.jpg`)
  const targetPath = join(folderPath, `${awemeId}_cover.jpg`)

  try {
    // 惰性加载 ffmpegPath，避免在未 mock electron 的单测环境里触发模块顶层 app.getAppPath()
    const { ffmpegPath } = await import('../../utils/ffmpeg-path')
    let ok = await runExtract(ffmpegPath, videoPath, tmpPath, seconds)
    if (!ok && seconds > 0) {
      rmSync(tmpPath, { force: true })
      ok = await runExtract(ffmpegPath, videoPath, tmpPath, 0)
    }
    if (!ok) {
      rmSync(tmpPath, { force: true })
      return null
    }

    // 清理旧封面（可能是 .webp / .jpeg 等不同扩展名），确保 findCoverFile 命中新图
    for (const file of readdirSync(folderPath)) {
      if (file.includes('_cover.') && file !== `${awemeId}_cover.tmp.jpg`) {
        rmSync(join(folderPath, file), { force: true })
      }
    }
    renameSync(tmpPath, targetPath)
    return targetPath
  } catch (error) {
    rmSync(tmpPath, { force: true })
    console.warn(`[VideoCover] 抽取视频封面失败 ${awemeId}:`, (error as Error).message)
    return null
  }
}

/** 下载完成后按系统设置决定是否用视频帧生成/替换封面（图集跳过） */
export async function maybeExtractVideoFrameCover(
  folderPath: string,
  awemeId: string,
  awemeType: number
): Promise<void> {
  if (awemeType === 68) return
  if (!isVideoFrameCoverEnabled()) return
  await extractVideoFrameCover(folderPath, awemeId)
}
