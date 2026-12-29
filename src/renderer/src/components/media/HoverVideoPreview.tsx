import { useEffect, useRef, useState } from 'react'

interface HoverVideoPreviewProps {
  /** 直接传入完整视频媒体 URL（或按需异步获取，如抖音作品需调 getMediaFiles） */
  src?: string | null
  resolveSrc?: () => Promise<string | null>
  poster?: string
  enabled?: boolean
  className?: string
  children: React.ReactNode
}

/**
 * 卡片悬停静音预览 + 鼠标横向扫帧（450ms 延迟触发，移出立即卸载 <video> 释放解码器，8000+ 卡片零泄漏）
 */
export function HoverVideoPreview({
  src,
  resolveSrc,
  poster,
  enabled = true,
  className = '',
  children
}: HoverVideoPreviewProps): React.JSX.Element {
  const [active, setActive] = useState(false)
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(src ?? null)
  const [scrubPct, setScrubPct] = useState<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  useEffect(() => {
    if (src !== undefined) setResolvedUrl(src)
  }, [src])

  const handleMouseEnter = (): void => {
    if (!enabled) return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return
      if (resolvedUrl) {
        setActive(true)
        return
      }
      if (resolveSrc) {
        void resolveSrc()
          .then((url) => {
            if (!mountedRef.current || !url) return
            setResolvedUrl(url)
            setActive(true)
          })
          .catch(() => undefined)
      }
    }, 450)
  }

  const handleMouseLeave = (): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setActive(false)
    setScrubPct(null)
    const el = videoRef.current
    if (el) {
      try {
        el.pause()
        el.removeAttribute('src')
        el.load()
      } catch {
        /* ignore */
      }
    }
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (!active) return
    const el = videoRef.current
    if (!el || !Number.isFinite(el.duration) || el.duration <= 2) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.min(0.98, Math.max(0.02, (e.clientX - rect.left) / rect.width))
    setScrubPct(ratio * 100)
    // 只有明显横向拖动时才跳帧，轻微抖动保持平滑播放
    const targetSec = ratio * el.duration
    if (Math.abs(el.currentTime - targetSec) > Math.max(0.6, el.duration * 0.04)) {
      el.currentTime = targetSec
    }
  }

  return (
    <div
      className={className}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseMove={handleMouseMove}
    >
      {children}
      {active && resolvedUrl && (
        <>
          <video
            ref={videoRef}
            src={resolvedUrl}
            poster={poster}
            muted
            loop
            autoPlay
            playsInline
            preload="metadata"
            className="pointer-events-none absolute inset-0 z-[2] h-full w-full object-cover"
          />
          {scrubPct !== null && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] h-1 bg-black/40">
              <div className="h-full bg-[#0A84FF]" style={{ width: `${scrubPct}%` }} />
            </div>
          )}
        </>
      )}
    </div>
  )
}
