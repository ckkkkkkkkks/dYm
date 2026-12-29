import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { MediaBookmark, MediaBookmarkItemType } from '@shared/bookmarks'

export interface UsePlayerToolboxOptions {
  itemType: MediaBookmarkItemType
  itemId: number | null
  enabled: boolean
}

export function usePlayerToolbox({ itemType, itemId, enabled }: UsePlayerToolboxOptions) {
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0)
  const [mirrored, setMirrored] = useState(false)
  const [abStart, setAbStart] = useState<number | null>(null)
  const [abEnd, setAbEnd] = useState<number | null>(null)
  const [bookmarks, setBookmarks] = useState<MediaBookmark[]>([])
  const [savingScreenshot, setSavingScreenshot] = useState(false)

  // 切换视频时复位画面变换与 A-B 循环，并加载新视频的书签
  useEffect(() => {
    setRotation(0)
    setMirrored(false)
    setAbStart(null)
    setAbEnd(null)
    if (!enabled || itemId == null) {
      setBookmarks([])
      return
    }
    let alive = true
    window.api.bookmarks
      .list(itemType, itemId)
      .then((rows) => {
        if (alive) setBookmarks(rows)
      })
      .catch(() => {
        if (alive) setBookmarks([])
      })
    return () => {
      alive = false
    }
  }, [enabled, itemType, itemId])

  const rotateRight = useCallback((): void => {
    setRotation((prev) => (((prev + 90) % 360) as 0 | 90 | 180 | 270))
  }, [])

  const toggleMirror = useCallback((): void => {
    setMirrored((prev) => !prev)
  }, [])

  const resetTransform = useCallback((): void => {
    setRotation(0)
    setMirrored(false)
  }, [])

  const setPointA = useCallback((currentTime: number): void => {
    const t = Math.max(0, currentTime)
    setAbStart(t)
    setAbEnd((prevEnd) => (prevEnd !== null && prevEnd <= t + 0.2 ? null : prevEnd))
    toast.success(`已设 A 点：${formatSec(t)}`)
  }, [])

  const setPointB = useCallback(
    (currentTime: number): void => {
      const t = Math.max(0, currentTime)
      if (abStart === null) {
        setAbStart(0)
        setAbEnd(t)
        toast.success(`A-B 循环：00:00 → ${formatSec(t)}`)
        return
      }
      if (t <= abStart + 0.2) {
        toast.error('B 点必须在 A 点之后')
        return
      }
      setAbEnd(t)
      toast.success(`A-B 循环已开启：${formatSec(abStart)} → ${formatSec(t)}`)
    },
    [abStart]
  )

  const clearAB = useCallback((): void => {
    setAbStart(null)
    setAbEnd(null)
  }, [])

  const enforceABLoop = useCallback(
    (videoEl: HTMLVideoElement): void => {
      if (abStart !== null && abEnd !== null && abEnd > abStart + 0.2) {
        if (videoEl.currentTime >= abEnd || videoEl.currentTime < abStart - 0.5) {
          videoEl.currentTime = abStart
        }
      }
    },
    [abStart, abEnd]
  )

  const addBookmark = useCallback(
    async (timeSec: number, label = ''): Promise<void> => {
      if (itemId == null) return
      try {
        const created = await window.api.bookmarks.add(itemType, itemId, timeSec, label)
        setBookmarks((prev) => [...prev, created].sort((a, b) => a.time_sec - b.time_sec))
        toast.success(`已添加时间点书签 ${formatSec(created.time_sec)}`)
      } catch (error) {
        toast.error(`添加书签失败：${(error as Error).message}`)
      }
    },
    [itemType, itemId]
  )

  const deleteBookmark = useCallback(async (id: number): Promise<void> => {
    try {
      await window.api.bookmarks.delete(id)
      setBookmarks((prev) => prev.filter((b) => b.id !== id))
    } catch (error) {
      toast.error(`删除书签失败：${(error as Error).message}`)
    }
  }, [])

  const captureScreenshot = useCallback(
    async (videoEl: HTMLVideoElement | null, suggestedName: string): Promise<void> => {
      if (!videoEl || savingScreenshot) return
      if (videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
        toast.error('当前画面尚未加载完成，无法截图')
        return
      }
      setSavingScreenshot(true)
      try {
        const rotated90 = rotation === 90 || rotation === 270
        const w = rotated90 ? videoEl.videoHeight : videoEl.videoWidth
        const h = rotated90 ? videoEl.videoWidth : videoEl.videoHeight
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('无法初始化画布')
        ctx.translate(w / 2, h / 2)
        if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180)
        if (mirrored) ctx.scale(-1, 1)
        ctx.drawImage(videoEl, -videoEl.videoWidth / 2, -videoEl.videoHeight / 2)
        const dataUrl = canvas.toDataURL('image/png')
        const res = await window.api.system.saveScreenshot(dataUrl, suggestedName)
        toast.success('原画截图已保存', {
          description: res.path,
          action: {
            label: '打开位置',
            onClick: () => void window.api.system.revealPath(res.path)
          }
        })
      } catch (error) {
        toast.error(`保存截图失败：${(error as Error).message}`)
      } finally {
        setSavingScreenshot(false)
      }
    },
    [rotation, mirrored, savingScreenshot]
  )

  const transformParts: string[] = []
  if (rotation !== 0) transformParts.push(`rotate(${rotation}deg)`)
  if (mirrored) transformParts.push('scaleX(-1)')
  const videoTransformStyle: React.CSSProperties | undefined =
    transformParts.length > 0 ? { transform: transformParts.join(' ') } : undefined

  return {
    rotation,
    mirrored,
    videoTransformStyle,
    rotateRight,
    toggleMirror,
    resetTransform,
    abStart,
    abEnd,
    setPointA,
    setPointB,
    clearAB,
    enforceABLoop,
    bookmarks,
    addBookmark,
    deleteBookmark,
    savingScreenshot,
    captureScreenshot
  }
}

export function formatSec(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
