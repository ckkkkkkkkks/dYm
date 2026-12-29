import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  ExternalLink,
  FileVideo,
  FolderInput,
  FolderOpen,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCw,
  SkipForward,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RatingPicker } from '@/components/common/RatingBadge'
import { usePlayerToolbox } from '@/components/media/usePlayerToolbox'
import {
  BookmarksStrip,
  PlayerToolboxButtons,
  ProgressMarkersOverlay
} from '@/components/media/PlayerToolboxUI'
import { AddToPlaylistDialog } from '@/components/playlists/AddToPlaylistDialog'
import { formatBytes, formatMillisTime } from '@/lib/format'
import { toMediaSrc } from '@/lib/utils'
import { normalizeRating, type ManualRating } from '@shared/rating'
import type { LocalVideoCodecInfo, LocalVideoItem } from '@shared/local-videos'

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]
const KEY_TO_RATING: Record<string, ManualRating> = {
  '1': 'S',
  '2': 'A',
  '3': 'B',
  '4': 'C',
  '5': 'D',
  '0': ''
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || !!el?.isContentEditable
}

function coverSrcWithVersion(video: LocalVideoItem): string {
  if (!video.cover_url_path) return ''
  const base = toMediaSrc(video.cover_url_path)
  return video.cover_version ? `${base}?v=${video.cover_version}` : base
}

export function LocalVideoPlayerModal({
  video,
  allVideos,
  stageText,
  convertState,
  onClose,
  onSelectVideo,
  onRate,
  onUpdateManualTags,
  onUpdateRemark,
  onSetCoverAtTime,
  onAnalyze,
  onStopAnalysis,
  onConvertToMp4,
  onStopConvert,
  onOpenFolder,
  onOpenExternal,
  onMove,
  onRename,
  onRequestRemove,
  onPlayed
}: {
  video: LocalVideoItem
  allVideos: LocalVideoItem[]
  stageText?: string
  convertState?: { percent: number; detail: string }
  onClose: () => void
  onSelectVideo: (id: number) => void
  onRate: (rating: ManualRating) => void
  onUpdateManualTags: (tags: string[]) => Promise<void>
  onUpdateRemark: (remark: string) => Promise<void>
  onSetCoverAtTime: (seconds: number) => Promise<void>
  onAnalyze: () => void
  onStopAnalysis: () => void
  onConvertToMp4: (replaceOriginal: boolean) => void
  onStopConvert: () => void
  onOpenFolder: () => void
  onOpenExternal: () => void
  onMove: () => Promise<boolean>
  onRename: (newTitle: string) => Promise<boolean>
  onRequestRemove: () => void
  onPlayed?: (id: number, stats: { play_count: number; last_played_at: number }) => void
}): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const progressRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const seekingRef = useRef(false)
  const volumeDragRef = useRef(false)
  const lastSavedAtRef = useRef(0)
  const restoredForIdRef = useRef<number | null>(null)

  const [detail, setDetail] = useState<LocalVideoItem>(video)
  const [playing, setPlaying] = useState(false)
  const [playbackError, setPlaybackError] = useState(false)
  const [noVideoPicture, setNoVideoPicture] = useState(false)
  const [codecInfo, setCodecInfo] = useState<LocalVideoCodecInfo | null>(null)
  const [codecLoading, setCodecLoading] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(video.duration || 0)
  const [buffered, setBuffered] = useState(0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [rate, setRate] = useState(1)
  const [rateMenuOpen, setRateMenuOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [fsControlsVisible, setFsControlsVisible] = useState(true)
  const fsHideTimerRef = useRef<number | null>(null)
  const [loop, setLoop] = useState(false)
  const [autoNext, setAutoNext] = useState(
    () => localStorage.getItem('player_auto_next') === '1'
  )
  const [rateAutoNext, setRateAutoNext] = useState(
    () => localStorage.getItem('local_player_rate_auto_next') === '1'
  )
  const [showTranscript, setShowTranscript] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(video.title)
  const [savingTitle, setSavingTitle] = useState(false)
  const [capturingCover, setCapturingCover] = useState(false)
  const [newTagInput, setNewTagInput] = useState('')
  const [remarkDraft, setRemarkDraft] = useState(video.remark || '')
  const [savingRemark, setSavingRemark] = useState(false)
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false)
  const recordedPlayIdRef = useRef<number | null>(null)

  const toolbox = usePlayerToolbox({
    itemType: 'local',
    itemId: video.id,
    enabled: true
  })

  // 记录本地视频播放次数与最近观看时间（每个视频切换时计一次）
  useEffect(() => {
    if (recordedPlayIdRef.current === video.id || video.file_missing) return
    recordedPlayIdRef.current = video.id
    window.api.localVideos
      .recordPlay(video.id)
      .then((stats) => onPlayed?.(video.id, stats))
      .catch(() => undefined)
  }, [video.id, video.file_missing, onPlayed])

  const position = allVideos.findIndex((item) => item.id === video.id)
  const showNav = position >= 0 && allVideos.length > 1

  // 按需懒加载完整详情（章节、转写字幕、详细复述），列表页不再全量传输这些大 JSON
  useEffect(() => {
    setDetail(video)
    let alive = true
    window.api.localVideos
      .getDetail(video.id)
      .then((full) => {
        if (alive && full) {
          setDetail(video.cover_version ? { ...full, cover_version: video.cover_version } : full)
        }
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [video])

  const persistPlaybackProgress = useCallback(
    (forceZero = false): void => {
      const el = videoRef.current
      if (!el) return
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration
      // 仅对 >=60 秒的长视频记住播放进度
      if (dur < 60) return
      const pos = forceZero
        ? 0
        : el.currentTime >= dur - 5 || el.currentTime < 3
          ? 0
          : el.currentTime
      void window.api.localVideos.saveProgress(video.id, pos).catch(() => undefined)
    },
    [video.id, duration]
  )

  const selectAdjacent = useCallback(
    (offset: number): void => {
      if (!showNav) return
      persistPlaybackProgress()
      const next = (position + offset + allVideos.length) % allVideos.length
      onSelectVideo(allVideos[next].id)
    },
    [showNav, position, allVideos, onSelectVideo, persistPlaybackProgress]
  )

  const handleCloseModal = useCallback((): void => {
    persistPlaybackProgress()
    onClose()
  }, [persistPlaybackProgress, onClose])

  useEffect(() => {
    setPlaying(false)
    setPlaybackError(false)
    setNoVideoPicture(false)
    setCodecInfo(null)
    setCurrentTime(0)
    setDuration(video.duration || 0)
    setBuffered(0)
    setRate(1)
    setRateMenuOpen(false)
    setShowTranscript(false)
    setEditingTitle(false)
    setTitleDraft(video.title)
    setNewTagInput('')
    setRemarkDraft(video.remark || '')
    lastSavedAtRef.current = 0
    restoredForIdRef.current = null
  }, [video.id, video.file_url_path, video.file_hash, video.file_size, video.duration, video.title, video.remark])

  // 播放失败或有声无画时自动探测具体编码原因
  useEffect(() => {
    if ((!playbackError && !noVideoPicture) || detail.file_missing) return
    let alive = true
    setCodecLoading(true)
    window.api.localVideos
      .getCodecInfo(detail.id)
      .then((info) => {
        if (alive) setCodecInfo(info)
      })
      .catch(() => {
        if (alive) setCodecInfo(null)
      })
      .finally(() => {
        if (alive) setCodecLoading(false)
      })
    return () => {
      alive = false
    }
  }, [playbackError, noVideoPicture, detail.id, detail.file_missing])

  const handleTriggerConvert = async (replaceOriginal: boolean): Promise<void> => {
    if (replaceOriginal && videoRef.current) {
      // 替换原文件前先释放 Windows 媒体文件句柄，避免替换时触发 EBUSY
      videoRef.current.pause()
      videoRef.current.removeAttribute('src')
      videoRef.current.load()
      await new Promise((r) => window.setTimeout(r, 80))
    }
    onConvertToMp4(replaceOriginal)
  }

  const togglePlay = useCallback((): void => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) void el.play()
    else el.pause()
  }, [])

  const handleRateAndMaybeNext = useCallback(
    (rating: ManualRating): void => {
      onRate(rating)
      if (rateAutoNext && rating && showNav) {
        window.setTimeout(() => selectAdjacent(1), 120)
      }
    },
    [onRate, rateAutoNext, showNav, selectAdjacent]
  )

  const seekToTime = (sec: number): void => {
    const el = videoRef.current
    if (!el) return
    el.currentTime = Math.max(0, sec)
    if (el.paused) void el.play()
  }

  const seekByClientX = (clientX: number): void => {
    const bar = progressRef.current
    const el = videoRef.current
    if (!bar || !el || !Number.isFinite(el.duration) || el.duration <= 0) return
    const rect = bar.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    el.currentTime = ratio * el.duration
  }

  const setVolumeByClientX = (clientX: number, bar: HTMLDivElement): void => {
    const el = videoRef.current
    if (!el) return
    const rect = bar.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    el.volume = ratio
    el.muted = false
  }

  const toggleFullscreen = useCallback((): void => {
    const container = stageRef.current
    if (!container) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void container.requestFullscreen()
  }, [])

  const revealFsControls = useCallback((): void => {
    setFsControlsVisible(true)
    if (fsHideTimerRef.current !== null) {
      window.clearTimeout(fsHideTimerRef.current)
      fsHideTimerRef.current = null
    }
    if (document.fullscreenElement) {
      fsHideTimerRef.current = window.setTimeout(() => {
        setFsControlsVisible(false)
      }, 2500)
    }
  }, [])

  useEffect(() => {
    const onFsChange = (): void => {
      const active = document.fullscreenElement === stageRef.current
      setIsFullscreen(active)
      setFsControlsVisible(true)
      if (fsHideTimerRef.current !== null) {
        window.clearTimeout(fsHideTimerRef.current)
        fsHideTimerRef.current = null
      }
      if (active) {
        fsHideTimerRef.current = window.setTimeout(() => {
          setFsControlsVisible(false)
        }, 2500)
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      if (fsHideTimerRef.current !== null) {
        window.clearTimeout(fsHideTimerRef.current)
        fsHideTimerRef.current = null
      }
    }
  }, [])

  // 键盘流：Esc 关闭、←/→ 切上/下一条、Space 暂停、F 全屏、1~5 评 S~D、0 清评级、E 外部播放器
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isTypingTarget(e.target)) return
      if (document.querySelector('[data-slot="dialog-content"]')) return
      if (e.key === 'Escape') {
        if (document.fullscreenElement) return
        handleCloseModal()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (e.shiftKey && videoRef.current) {
          videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5)
          revealFsControls()
        } else {
          selectAdjacent(-1)
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (e.shiftKey && videoRef.current) {
          videoRef.current.currentTime = Math.min(
            videoRef.current.duration || duration,
            videoRef.current.currentTime + 5
          )
          revealFsControls()
        } else {
          selectAdjacent(1)
        }
      } else if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
        revealFsControls()
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        toggleFullscreen()
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key in KEY_TO_RATING) {
        e.preventDefault()
        handleRateAndMaybeNext(KEY_TO_RATING[e.key])
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        if (!video.file_missing) onOpenExternal()
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !playbackError) {
        const lower = e.key.toLowerCase()
        if (lower === 'r') {
          e.preventDefault()
          toolbox.rotateRight()
        } else if (lower === 'h') {
          e.preventDefault()
          toolbox.toggleMirror()
        } else if (e.key === '[') {
          e.preventDefault()
          toolbox.setPointA(videoRef.current?.currentTime ?? currentTime)
        } else if (e.key === ']') {
          e.preventDefault()
          toolbox.setPointB(videoRef.current?.currentTime ?? currentTime)
        } else if (e.key === '\\') {
          e.preventDefault()
          toolbox.clearAB()
        } else if (lower === 'm') {
          e.preventDefault()
          void toolbox.addBookmark(videoRef.current?.currentTime ?? currentTime)
        } else if (lower === 's') {
          e.preventDefault()
          void toolbox.captureScreenshot(videoRef.current, detail.title || 'local_video')
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    handleCloseModal,
    selectAdjacent,
    togglePlay,
    toggleFullscreen,
    revealFsControls,
    duration,
    handleRateAndMaybeNext,
    onOpenExternal,
    video.file_missing,
    playbackError,
    toolbox,
    currentTime,
    detail.title
  ])

  const handleMoveReleaseAndRun = async (): Promise<void> => {
    const el = videoRef.current
    const savedSrc = el?.getAttribute('src') || ''
    const savedTime = el?.currentTime || 0
    if (el) {
      el.pause()
      el.removeAttribute('src')
      el.load()
      await new Promise((r) => window.setTimeout(r, 80))
    }
    const moved = await onMove()
    if (!moved && el && savedSrc) {
      el.addEventListener(
        'loadedmetadata',
        () => {
          el.currentTime = savedTime
        },
        { once: true }
      )
      el.src = savedSrc
      el.load()
    }
  }

  const handleSaveTitle = async (): Promise<void> => {
    const trimmed = titleDraft.trim()
    if (!trimmed || savingTitle) return
    if (trimmed === video.title) {
      setEditingTitle(false)
      return
    }
    setSavingTitle(true)
    const el = videoRef.current
    const savedSrc = el?.getAttribute('src') || ''
    const savedTime = el?.currentTime || 0
    if (el) {
      el.pause()
      el.removeAttribute('src')
      el.load()
      await new Promise((r) => window.setTimeout(r, 80))
    }
    const ok = await onRename(trimmed)
    setSavingTitle(false)
    if (ok) {
      setEditingTitle(false)
    } else if (el && savedSrc) {
      el.addEventListener(
        'loadedmetadata',
        () => {
          el.currentTime = savedTime
        },
        { once: true }
      )
      el.src = savedSrc
      el.load()
    }
  }

  const handleCaptureCover = async (): Promise<void> => {
    if (capturingCover || video.file_missing) return
    setCapturingCover(true)
    try {
      const sec = videoRef.current ? videoRef.current.currentTime : currentTime
      await onSetCoverAtTime(sec)
    } finally {
      setCapturingCover(false)
    }
  }

  const handleAddManualTag = async (): Promise<void> => {
    const toAdd = newTagInput
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (toAdd.length === 0) return
    const merged = Array.from(new Set([...detail.manual_tags, ...toAdd]))
    await onUpdateManualTags(merged)
    setNewTagInput('')
  }

  const handleRemoveManualTag = async (tag: string): Promise<void> => {
    await onUpdateManualTags(detail.manual_tags.filter((t) => t !== tag))
  }

  const handleSaveRemark = async (): Promise<void> => {
    if (savingRemark) return
    if (remarkDraft.trim() === (detail.remark || '').trim()) return
    setSavingRemark(true)
    try {
      await onUpdateRemark(remarkDraft)
    } finally {
      setSavingRemark(false)
    }
  }

  const playedPct = duration > 0 ? (currentTime / duration) * 100 : 0
  const bufferedPct = duration > 0 ? (buffered / duration) * 100 : 0
  const isAnalyzing = detail.analysis_status === 'analyzing'
  const overlayRoot = document.querySelector<HTMLElement>('[data-overlay-root]')
  const posterUrl = coverSrcWithVersion(detail)

  return createPortal(
    <div
      className={`${overlayRoot ? 'absolute' : 'fixed'} inset-0 z-50 flex bg-[#0B0B0F]/70 p-5`}
      onClick={handleCloseModal}
    >
      <div
        className="flex h-full w-full overflow-hidden rounded-[14px] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 左侧播放器（全屏容器包含舞台 + 控制条，全屏下可正常拖进度条/调音量/倍速） */}
        <div
          ref={stageRef}
          onMouseMove={() => {
            if (isFullscreen) revealFsControls()
          }}
          className={`relative flex min-w-0 flex-1 flex-col bg-[#0E0E11] ${
            isFullscreen && playing && !fsControlsVisible && !rateMenuOpen ? 'cursor-none' : ''
          }`}
        >
          {!isFullscreen && (
            <div className="flex shrink-0 items-center gap-2.5 px-[18px] py-[14px]">
              <span className="flex h-[22px] items-center gap-1 rounded-[5px] bg-white/10 px-[7px] text-[11px] font-medium text-white">
                <FileVideo size={11} />
                本地视频
              </span>
              {position >= 0 && (
                <span className="font-mono text-xs text-white/60">
                  {position + 1} / {allVideos.length}
                </span>
              )}
              <span className="hidden text-[11px] text-white/45 xl:inline">
                快捷键：1~5 评 S~D · F 全屏 · Shift+←/→ 快进退 · E 外部播放器
              </span>
              <div className="flex-1" />
              <button
                type="button"
                onClick={handleCloseModal}
                className="flex items-center gap-1.5 text-white/70 hover:text-white"
              >
                <kbd className="rounded border border-white/20 px-1.5 py-0.5 text-[10px]">Esc</kbd>
                <span className="text-[11px]">关闭</span>
              </button>
            </div>
          )}

          {isFullscreen && (
            <div
              className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent px-6 pb-8 pt-4 transition-opacity duration-200 ${
                fsControlsVisible || !playing || rateMenuOpen ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <span className="truncate text-sm font-medium text-white drop-shadow">
                {detail.title}
              </span>
              {position >= 0 && (
                <span className="ml-4 shrink-0 font-mono text-xs text-white/75">
                  {position + 1} / {allVideos.length}
                </span>
              )}
            </div>
          )}

          <div
            className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${
              showNav && !isFullscreen ? 'px-[72px]' : ''
            }`}
          >
            {posterUrl && (
              <img
                src={posterUrl}
                alt=""
                className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-2xl"
              />
            )}
            {playbackError || convertState ? (
              <div className="relative z-10 flex max-w-md flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/70 px-6 py-6 text-center text-white backdrop-blur-md">
                {convertState ? (
                  <>
                    <Loader2 size={28} className="animate-spin text-[#0A84FF]" />
                    <div className="w-full space-y-1.5">
                      <p className="text-sm font-semibold">正在转为通用 MP4（H.264 + AAC）</p>
                      <p className="text-xs text-white/75">{convertState.detail}</p>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                        <div
                          className="h-full rounded-full bg-[#0A84FF] transition-all duration-300"
                          style={{ width: `${Math.max(4, convertState.percent)}%` }}
                        />
                      </div>
                      <p className="font-mono text-[11px] text-white/60">
                        {convertState.percent}% · 转换完成后自动开始播放
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onStopConvert}
                      className="flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 text-xs text-white/85 hover:bg-white/20"
                    >
                      <Square size={12} />
                      取消转换
                    </button>
                  </>
                ) : (
                  <>
                    <CircleAlert size={28} className="text-[#FF9500]" />
                    <div className="space-y-1.5">
                      <p className="text-sm font-semibold">内置播放器无法解码此视频格式</p>
                      {codecLoading ? (
                        <p className="flex items-center justify-center gap-1.5 text-xs text-white/65">
                          <Loader2 size={12} className="animate-spin" />
                          正在检测视频编码信息…
                        </p>
                      ) : codecInfo ? (
                        <>
                          <p className="text-xs leading-5 text-white/80">{codecInfo.diagnosis}</p>
                          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5 text-[10px]">
                            {codecInfo.videoCodec && (
                              <span className="rounded bg-white/12 px-2 py-0.5 font-mono text-white/90">
                                视频: {codecInfo.videoCodec.toUpperCase()}
                                {codecInfo.pixFmt ? ` (${codecInfo.pixFmt})` : ''}
                              </span>
                            )}
                            {codecInfo.audioCodec && (
                              <span className="rounded bg-white/12 px-2 py-0.5 font-mono text-white/90">
                                音频: {codecInfo.audioCodec.toUpperCase()}
                              </span>
                            )}
                            <span className="rounded bg-[#22C55E]/20 px-2 py-0.5 text-[#4ADE80]">
                              {codecInfo.recommendedMode === 'remux'
                                ? '支持极速无损转封装'
                                : '自动硬件加速转 H.264'}
                            </span>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-white/65">
                          常见原因：H.265/HEVC、10-bit 色深、AC-3 音频或 .MOV/.MKV 封装不被内置浏览器内核支持
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={detail.file_missing}
                        onClick={() => void handleTriggerConvert(true)}
                        className="flex h-9 items-center gap-1.5 rounded-lg bg-[#0A84FF] px-4 text-xs font-medium text-white hover:bg-[#0060D5] disabled:opacity-40"
                      >
                        <RefreshCw size={13} />
                        一键转为通用 MP4（替换原文件）
                      </button>
                      <button
                        type="button"
                        disabled={detail.file_missing}
                        onClick={() => void handleTriggerConvert(false)}
                        className="flex h-9 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 text-xs text-white/90 hover:bg-white/20 disabled:opacity-40"
                      >
                        保留原文件另存 MP4
                      </button>
                      <button
                        type="button"
                        disabled={detail.file_missing}
                        onClick={onOpenExternal}
                        className="flex h-9 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 text-xs text-white/90 hover:bg-white/20 disabled:opacity-40"
                      >
                        <ExternalLink size={13} />
                        外部播放器打开 (E)
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                {noVideoPicture && (
                  <div className="absolute left-1/2 top-4 z-20 flex max-w-[90%] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-xl border border-[#FF9500]/45 bg-black/80 px-3.5 py-2 text-xs text-white shadow-lg backdrop-blur-md">
                    <CircleAlert size={14} className="shrink-0 text-[#FF9500]" />
                    <span>
                      {codecInfo?.diagnosis ||
                        '检测到有声无画（通常是 H.265 / 10-bit 编码浏览器不支持解码）'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleTriggerConvert(true)}
                      className="rounded-md bg-[#0A84FF] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0060D5]"
                    >
                      一键转为通用 MP4
                    </button>
                    <button
                      type="button"
                      onClick={onOpenExternal}
                      className="rounded-md border border-white/25 px-2 py-1 text-[11px] text-white/90 hover:bg-white/15"
                    >
                      外部打开
                    </button>
                  </div>
                )}
                <video
                  ref={videoRef}
                  key={`${detail.file_url_path}:${detail.file_hash}:${detail.file_size}`}
                  src={
                    detail.file_hash
                      ? `${toMediaSrc(detail.file_url_path)}?v=${encodeURIComponent(detail.file_hash)}`
                      : toMediaSrc(detail.file_url_path)
                  }
                  poster={posterUrl || undefined}
                  className="relative h-full max-w-full object-contain transition-transform duration-150"
                  style={toolbox.videoTransformStyle}
                  autoPlay
                  loop={loop}
                  playsInline
                  onPlay={() => setPlaying(true)}
                  onPause={() => {
                    setPlaying(false)
                    persistPlaybackProgress()
                  }}
                  onEnded={() => {
                    persistPlaybackProgress(true)
                    if (!loop && autoNext && showNav) {
                      selectAdjacent(1)
                    }
                  }}
                  onError={() => setPlaybackError(true)}
                  onLoadedData={(e) => {
                    if (e.currentTarget.videoWidth === 0) {
                      setNoVideoPicture(true)
                    }
                  }}
                onTimeUpdate={(e) => {
                  toolbox.enforceABLoop(e.currentTarget)
                  const t = e.currentTarget.currentTime
                  setCurrentTime(t)
                  const now = Date.now()
                  if (now - lastSavedAtRef.current >= 5000) {
                    lastSavedAtRef.current = now
                    persistPlaybackProgress()
                  }
                }}
                onDurationChange={(e) => setDuration(e.currentTarget.duration)}
                onLoadedMetadata={(e) => {
                  const el = e.currentTarget
                  setDuration(el.duration)
                  if (
                    restoredForIdRef.current !== detail.id &&
                    el.duration >= 60 &&
                    detail.last_position > 3 &&
                    detail.last_position < el.duration - 5
                  ) {
                    restoredForIdRef.current = detail.id
                    el.currentTime = detail.last_position
                    toast.info(`已从上次进度 ${fmtTime(detail.last_position)} 继续播放`)
                  }
                }}
                onProgress={(e) => {
                  const v = e.currentTarget
                  if (v.buffered.length > 0) setBuffered(v.buffered.end(v.buffered.length - 1))
                }}
                onVolumeChange={(e) => {
                  setVolume(e.currentTarget.volume)
                  setIsMuted(e.currentTarget.muted)
                }}
                  onClick={togglePlay}
                  onDoubleClick={toggleFullscreen}
                />
              </>
            )}
            {showNav && (
              <>
                <button
                  type="button"
                  onClick={() => selectAdjacent(-1)}
                  className="absolute left-4 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-1"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/15 text-white hover:bg-white/25">
                    <ChevronLeft size={20} />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => selectAdjacent(1)}
                  className="absolute right-4 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-1"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/15 text-white hover:bg-white/25">
                    <ChevronRight size={20} />
                  </span>
                </button>
              </>
            )}
          </div>

          {/* 播放控制条（全屏时悬浮底部，鼠标静止自动淡出，移入/暂停时显示） */}
          <div
            onMouseEnter={() => {
              if (isFullscreen) {
                setFsControlsVisible(true)
                if (fsHideTimerRef.current !== null) {
                  window.clearTimeout(fsHideTimerRef.current)
                  fsHideTimerRef.current = null
                }
              }
            }}
            onMouseMove={(e) => {
              if (isFullscreen) e.stopPropagation()
            }}
            className={
              isFullscreen
                ? `absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-6 pb-5 pt-10 transition-opacity duration-200 ${
                    fsControlsVisible || !playing || rateMenuOpen
                      ? 'opacity-100'
                      : 'pointer-events-none opacity-0'
                  }`
                : 'flex shrink-0 flex-col gap-2 px-5 pb-3.5 pt-1.5'
            }
          >
            <div
              ref={progressRef}
              className="relative flex h-3.5 cursor-pointer items-center"
              onPointerDown={(e) => {
                seekingRef.current = true
                e.currentTarget.setPointerCapture(e.pointerId)
                seekByClientX(e.clientX)
              }}
              onPointerMove={(e) => {
                if (seekingRef.current) seekByClientX(e.clientX)
              }}
              onPointerUp={() => {
                seekingRef.current = false
              }}
            >
              <div className="h-1 w-full rounded-sm bg-white/15" />
              <div
                className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-sm bg-white/30"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-sm bg-[var(--accent)]"
                style={{ width: `${playedPct}%` }}
              />
              <ProgressMarkersOverlay
                duration={duration}
                abStart={toolbox.abStart}
                abEnd={toolbox.abEnd}
                bookmarks={toolbox.bookmarks}
                onSeek={(sec) => seekToTime(sec)}
              />
              <div
                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                style={{ left: `${playedPct}%` }}
              />
            </div>
            <BookmarksStrip
              bookmarks={toolbox.bookmarks}
              onSeek={(sec) => seekToTime(sec)}
              onDelete={(id) => void toolbox.deleteBookmark(id)}
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={togglePlay}
                className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-white text-[#0E0E11]"
              >
                {playing ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
              </button>
              <span className="font-mono text-xs text-white">
                {fmtTime(currentTime)} <span className="text-white/50">/ {fmtTime(duration)}</span>
              </span>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (videoRef.current) videoRef.current.muted = !videoRef.current.muted
                  }}
                  className="text-white/80 hover:text-white"
                >
                  {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
                <div
                  className="relative flex h-3 w-16 cursor-pointer items-center"
                  onPointerDown={(e) => {
                    volumeDragRef.current = true
                    e.currentTarget.setPointerCapture(e.pointerId)
                    setVolumeByClientX(e.clientX, e.currentTarget)
                  }}
                  onPointerMove={(e) => {
                    if (volumeDragRef.current) setVolumeByClientX(e.clientX, e.currentTarget)
                  }}
                  onPointerUp={() => {
                    volumeDragRef.current = false
                  }}
                >
                  <div className="h-1 w-full rounded-sm bg-white/20" />
                  <div
                    className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-sm bg-white"
                    style={{ width: `${(isMuted ? 0 : volume) * 100}%` }}
                  />
                </div>
              </span>
              <div className="flex-1" />
              <PlayerToolboxButtons
                rotation={toolbox.rotation}
                mirrored={toolbox.mirrored}
                abStart={toolbox.abStart}
                abEnd={toolbox.abEnd}
                savingScreenshot={toolbox.savingScreenshot}
                disabled={detail.file_missing || playbackError}
                onRotate={toolbox.rotateRight}
                onMirror={toolbox.toggleMirror}
                onSetA={() => toolbox.setPointA(videoRef.current?.currentTime ?? currentTime)}
                onSetB={() => toolbox.setPointB(videoRef.current?.currentTime ?? currentTime)}
                onClearAB={toolbox.clearAB}
                onAddBookmark={() =>
                  void toolbox.addBookmark(videoRef.current?.currentTime ?? currentTime)
                }
                onScreenshot={() =>
                  void toolbox.captureScreenshot(videoRef.current, detail.title || 'local_video')
                }
                onAddToPlaylist={() => setPlaylistDialogOpen(true)}
              />
              <button
                type="button"
                disabled={capturingCover || detail.file_missing || playbackError}
                onClick={() => void handleCaptureCover()}
                className="flex h-[26px] items-center gap-1 rounded-[5px] border border-white/25 bg-white/10 px-2 text-xs text-white/85 hover:bg-white/20 hover:text-white disabled:opacity-40"
                title="截取当前播放画面作为视频封面"
              >
                {capturingCover ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Camera size={12} />
                )}
                设为封面
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !autoNext
                  setAutoNext(next)
                  localStorage.setItem('player_auto_next', next ? '1' : '0')
                  if (next) setLoop(false)
                }}
                className={`flex h-[26px] items-center gap-1 rounded-[5px] border px-2 text-xs transition-colors ${
                  autoNext
                    ? 'border-[var(--accent)] bg-[var(--accent)]/25 font-medium text-white'
                    : 'border-white/25 bg-white/10 text-white/75 hover:text-white'
                }`}
                title="播完当前视频后自动播放下一个"
              >
                <SkipForward size={12} />
                自动连播
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setRateMenuOpen((v) => !v)}
                  className="flex h-[26px] items-center gap-1 rounded-[5px] border border-white/30 bg-white/15 px-2 text-xs text-white"
                >
                  <span>{rate.toFixed(2).replace(/0$/, '')}×</span>
                  <ChevronUp size={12} className="text-white/70" />
                </button>
                {rateMenuOpen && (
                  <div className="absolute bottom-8 right-0 z-20 w-28 rounded-[10px] border border-white/10 bg-[#26262B]/95 p-1 shadow-xl">
                    {RATES.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setRate(r)
                          if (videoRef.current) videoRef.current.playbackRate = r
                          setRateMenuOpen(false)
                        }}
                        className={`flex h-6 w-full items-center justify-between rounded px-2 text-xs ${
                          rate === r
                            ? 'bg-[var(--accent)] font-semibold text-white'
                            : 'text-white hover:bg-white/10'
                        }`}
                      >
                        {r.toFixed(2).replace(/0$/, '')}×{rate === r && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  setLoop((v) => {
                    const next = !v
                    if (next) {
                      setAutoNext(false)
                      localStorage.setItem('player_auto_next', '0')
                    }
                    return next
                  })
                }
                className={loop ? 'text-[var(--accent)]' : 'text-white/70 hover:text-white'}
                title="单视频循环播放"
              >
                <Repeat size={16} />
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                className="text-white/70 hover:text-white"
                title={isFullscreen ? '退出全屏 (F / Esc)' : '全屏 (F)'}
              >
                {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
              </button>
            </div>
          </div>
        </div>

        {/* 右侧信息与 AI 分析面板 */}
        <div className="flex w-[360px] shrink-0 flex-col bg-white xl:w-[400px]">
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-[18px] py-3">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              视频详情与 AI 分析
            </span>
            <button
              type="button"
              onClick={handleCloseModal}
              className="flex h-7 items-center gap-1 rounded-[6px] bg-[var(--surface-muted)] px-2 text-xs text-[var(--text-primary)]"
            >
              <X size={14} />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-[18px] py-4">
            {/* 标题与元信息 */}
            <div>
              {editingTitle ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    autoFocus
                    value={titleDraft}
                    disabled={savingTitle}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handleSaveTitle()
                      } else if (e.key === 'Escape') {
                        setEditingTitle(false)
                        setTitleDraft(detail.title)
                      }
                    }}
                    className="h-8 text-xs"
                  />
                  <Button
                    size="sm"
                    disabled={savingTitle || !titleDraft.trim()}
                    onClick={() => void handleSaveTitle()}
                    className="h-8 shrink-0 bg-[#0A84FF] px-2.5 text-xs text-white hover:bg-[#0060D5]"
                  >
                    {savingTitle ? '…' : '保存'}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={savingTitle}
                    onClick={() => {
                      setEditingTitle(false)
                      setTitleDraft(detail.title)
                    }}
                    className="h-8 shrink-0 px-2 text-xs"
                  >
                    取消
                  </Button>
                </div>
              ) : (
                <div className="flex items-start gap-1.5">
                  <h3 className="min-w-0 flex-1 break-words text-base font-bold text-[var(--text-primary)]">
                    {detail.title}
                  </h3>
                  {!detail.file_missing && (
                    <button
                      type="button"
                      title="重命名视频"
                      onClick={() => {
                        setTitleDraft(detail.title)
                        setEditingTitle(true)
                      }}
                      className="mt-0.5 shrink-0 rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
                    >
                      <Pencil size={13} />
                    </button>
                  )}
                </div>
              )}
              <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                {[
                  detail.duration > 0 ? fmtTime(detail.duration) : null,
                  detail.width && detail.height ? `${detail.width}×${detail.height}` : null,
                  detail.file_size > 0 ? formatBytes(detail.file_size) : null
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p
                className="mt-1 truncate text-[11px] text-[var(--text-tertiary)]"
                title={detail.file_path}
              >
                {detail.file_path}
              </p>
            </div>

            {/* 手动评级 + 刷片模式 */}
            <div className="flex flex-col gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)]/50 px-3 py-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  手动评级（快捷键 1~5）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = !rateAutoNext
                    setRateAutoNext(next)
                    localStorage.setItem('local_player_rate_auto_next', next ? '1' : '0')
                  }}
                  className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                    rateAutoNext
                      ? 'bg-[#E8F0FE] font-medium text-[#0A84FF]'
                      : 'text-[var(--text-tertiary)] hover:bg-white'
                  }`}
                >
                  {rateAutoNext ? '✓ 评级后自动下一条' : '评级后自动下一条'}
                </button>
              </div>
              <RatingPicker
                value={normalizeRating(detail.rating)}
                onChange={handleRateAndMaybeNext}
              />
            </div>

            {/* 手动标签与备注 */}
            <div className="space-y-2 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)]/40 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <Tag size={12} />
                手动标签
              </div>
              <div className="flex flex-wrap gap-1">
                {detail.manual_tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded bg-[#E8F0FE] px-2 py-0.5 text-[11px] font-medium text-[#0A84FF]"
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() => void handleRemoveManualTag(tag)}
                      className="hover:text-[#FF3B30]"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <Input
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void handleAddManualTag()
                    }
                  }}
                  placeholder="输入标签回车添加…"
                  className="h-7 bg-white text-xs"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!newTagInput.trim()}
                  onClick={() => void handleAddManualTag()}
                  className="h-7 shrink-0 px-2 text-xs"
                >
                  <Plus size={12} />
                </Button>
              </div>
              <textarea
                value={remarkDraft}
                onChange={(e) => setRemarkDraft(e.target.value)}
                onBlur={() => void handleSaveRemark()}
                rows={2}
                placeholder="添加备注（失焦自动保存）…"
                className="w-full resize-none rounded-md border border-[var(--border)] bg-white px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[#0A84FF] focus:outline-none"
              />
            </div>

            {/* 操作栏 */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={detail.file_missing}
                onClick={onOpenExternal}
                className="flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[#0A84FF]/35 bg-[#E8F0FE] text-xs font-medium text-[#0A84FF] hover:bg-[#D2E3FC] disabled:opacity-40"
              >
                <ExternalLink size={12} />
                外部播放器 (E)
              </button>
              {convertState ? (
                <button
                  type="button"
                  onClick={onStopConvert}
                  className="flex h-8 items-center justify-center gap-1 rounded-[6px] bg-[#FF9500] text-xs font-medium text-white hover:opacity-90"
                  title={convertState.detail}
                >
                  <Loader2 size={12} className="animate-spin" />
                  转码 {convertState.percent}%（点取消）
                </button>
              ) : (
                <button
                  type="button"
                  disabled={detail.file_missing}
                  onClick={() => void handleTriggerConvert(true)}
                  className="flex h-8 items-center justify-center gap-1 rounded-[6px] border border-[var(--border)] bg-white text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)] disabled:opacity-40"
                  title="转为 8-bit H.264 + AAC 通用 MP4（自动优先无损转封装 / 显卡硬编），保留全部评级与分析"
                >
                  <RefreshCw size={12} />
                  转为通用 MP4
                </button>
              )}
              {isAnalyzing ? (
                <button
                  type="button"
                  onClick={onStopAnalysis}
                  className="flex h-8 items-center justify-center gap-1 rounded-[6px] bg-[#FF3B30] text-xs font-medium text-white"
                >
                  <Square size={12} />
                  停止分析
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onAnalyze}
                  className="flex h-8 items-center justify-center gap-1 rounded-[6px] bg-[#0A84FF] text-xs font-medium text-white hover:bg-[#0060D5]"
                >
                  {detail.analysis_status === 'done' ? (
                    <>
                      <RotateCw size={12} />
                      重新分析
                    </>
                  ) : (
                    <>
                      <Sparkles size={12} />
                      AI 分析
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                disabled={detail.file_missing}
                onClick={() => void handleMoveReleaseAndRun()}
                className="flex h-8 items-center justify-center gap-1 rounded-[6px] border border-[var(--border)] bg-white text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)] disabled:opacity-40"
              >
                <FolderInput size={12} />
                移动到文件夹
              </button>
              <button
                type="button"
                onClick={onOpenFolder}
                className="flex h-8 items-center justify-center gap-1 rounded-[6px] border border-[var(--border)] bg-white text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                <FolderOpen size={12} />
                定位文件
              </button>
              <button
                type="button"
                onClick={onRequestRemove}
                className="flex h-8 items-center justify-center gap-1 rounded-[6px] border border-[#FF3B30]/35 bg-[#FF3B30]/8 text-xs font-medium text-[#FF3B30] transition-colors hover:bg-[#FF3B30] hover:text-white"
              >
                <Trash2 size={12} />
                移出列表
              </button>
            </div>

            {/* AI 分析结果 */}
            <div className="flex flex-col gap-2.5 rounded-[10px] bg-[var(--surface-muted)] p-3">
              <div className="flex items-center gap-1.5">
                <Sparkles size={13} className="text-[var(--accent)]" />
                <span className="flex-1 text-xs font-semibold text-[var(--text-primary)]">
                  AI 分析结果
                </span>
                {detail.analyzed_at && (
                  <span className="text-[10px] text-[var(--text-tertiary)]">
                    {formatMillisTime(detail.analyzed_at)}
                  </span>
                )}
              </div>

              {isAnalyzing ? (
                <div className="flex items-center gap-2 py-2 text-xs text-[#0A84FF]">
                  <Loader2 size={14} className="animate-spin" />
                  <span>{stageText || '正在调用 AI 分析…'}</span>
                </div>
              ) : detail.analysis_status === 'failed' ? (
                <div className="rounded-lg bg-[#FF3B30]/10 p-2.5 text-xs text-[#FF3B30]">
                  分析失败：{detail.analysis_error || '未知错误'}
                </div>
              ) : detail.analysis_status === 'done' ? (
                <>
                  {detail.analysis_content_level != null && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[var(--text-tertiary)]">评分</span>
                      <div className="flex items-center gap-[3px]">
                        {Array.from({ length: 10 }).map((_, i) => (
                          <span
                            key={i}
                            className={`h-2 w-3 rounded-sm ${
                              i < (detail.analysis_content_level ?? 0)
                                ? 'bg-[var(--success)]'
                                : 'bg-[var(--border)]'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-sm font-bold text-[var(--success)]">
                        {detail.analysis_content_level}
                      </span>
                      <span className="text-[11px] text-[var(--text-tertiary)]">/ 10</span>
                    </div>
                  )}

                  {(detail.analysis_category || detail.analysis_scene) && (
                    <div className="flex flex-wrap gap-1.5">
                      {detail.analysis_category && (
                        <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                          {detail.analysis_category}
                        </span>
                      )}
                      {detail.analysis_scene && (
                        <span className="rounded bg-white px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          {detail.analysis_scene}
                        </span>
                      )}
                    </div>
                  )}

                  {detail.analysis_summary && (
                    <p className="text-xs leading-5 text-[var(--text-primary)]">
                      {detail.analysis_summary}
                    </p>
                  )}

                  {detail.analysis_content && detail.analysis_content !== detail.analysis_summary && (
                    <p className="whitespace-pre-wrap text-xs leading-5 text-[var(--text-secondary)]">
                      {detail.analysis_content}
                    </p>
                  )}

                  {detail.analysis_tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {detail.analysis_tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-white px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                        >
                          # {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {detail.analysis_chapters.length > 0 && (
                    <div className="mt-1 space-y-1.5 border-t border-[var(--border)] pt-2.5">
                      <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        章节（点击跳转播放）
                      </p>
                      {detail.analysis_chapters.map((ch, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => seekToTime(ch.start)}
                          className="flex w-full flex-col gap-0.5 rounded-lg bg-white px-2.5 py-2 text-left transition hover:bg-[#E8F0FE]"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] font-semibold text-[#0A84FF]">
                              {fmtTime(ch.start)} - {fmtTime(ch.end)}
                            </span>
                            <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                              {ch.title}
                            </span>
                          </div>
                          {ch.summary && (
                            <p className="line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                              {ch.summary}
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  {detail.analysis_transcript.length > 0 && (
                    <div className="mt-1 border-t border-[var(--border)] pt-2">
                      <button
                        type="button"
                        onClick={() => setShowTranscript((v) => !v)}
                        className="flex w-full items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]"
                      >
                        <span>语音转写（{detail.analysis_transcript.length} 段）</span>
                        {showTranscript ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                      {showTranscript && (
                        <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                          {detail.analysis_transcript.map((seg, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => seekToTime(seg.start)}
                              className="flex w-full items-start gap-2 rounded px-1.5 py-1 text-left text-[11px] hover:bg-white"
                            >
                              <span className="shrink-0 font-mono text-[10px] text-[#0A84FF]">
                                {fmtTime(seg.start)}
                              </span>
                              <span className="text-[var(--text-secondary)]">{seg.text}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="py-1 text-xs text-[var(--text-tertiary)]">
                  尚未分析，点击上方「AI 分析」即可使用系统里已配置的 AI 模型生成摘要、标签、章节与评分。
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
      <AddToPlaylistDialog
        open={playlistDialogOpen}
        onOpenChange={setPlaylistDialogOpen}
        items={[{ itemType: 'local', itemId: detail.id }]}
        title={detail.title}
      />
    </div>,
    overlayRoot ?? document.body
  )
}
