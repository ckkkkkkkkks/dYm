import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  ExternalLink,
  FileX,
  FolderOpen,
  Images,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCw,
  SkipBack,
  SkipForward,
  Sparkles,
  Tag,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { RatingPicker } from '@/components/common/RatingBadge'
import { usePlayerToolbox } from '@/components/media/usePlayerToolbox'
import {
  BookmarksStrip,
  PlayerToolboxButtons,
  ProgressMarkersOverlay
} from '@/components/media/PlayerToolboxUI'
import { AddToPlaylistDialog } from '@/components/playlists/AddToPlaylistDialog'
import { getAvatarUrl, getMergedTags, toMediaSrc } from '@/lib/utils'
import { formatBytes, formatCompactNumber, formatMillisTime, formatPostDate } from '@/lib/format'
import { normalizeRating, type ManualRating } from '@shared/rating'

interface MediaViewerProps {
  post: DbPost | null
  open: boolean
  onOpenChange: (open: boolean) => void
  allPosts?: DbPost[]
  onSelectPost?: (post: DbPost) => void
  /** 传入后作者名可点击，用于跳转查看该作者的全部作品 */
  onAuthorClick?: (secUid: string) => void
  onAnnotate?: (postId: number) => void
  onViewCreator?: (secUid: string) => void
  onPostDeleted?: (postId: number) => void
  onPostUpdated?: (post: DbPost) => void
  onPostRated?: (postId: number, rating: ManualRating) => void
  /** 是否还有下一页可继续加载（连播到末尾时自动续页） */
  hasMore?: boolean
  /** 列表总数（用于展示 当前 / 总数） */
  totalCount?: number
  /** 触发加载下一页 */
  onLoadMore?: () => void
}

const IMAGE_AUTO_INTERVAL = 3000
/** 长按空格多久进 2 倍速（与系统键盘重复延迟无关，用定时器判定） */
const HOLD_DELAY = 250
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
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || !!el?.isContentEditable
}

export function MediaViewer({
  post,
  open,
  onOpenChange,
  allPosts = [],
  onSelectPost,
  onAuthorClick,
  onAnnotate,
  onViewCreator,
  onPostDeleted,
  onPostUpdated,
  onPostRated,
  hasMore = false,
  totalCount,
  onLoadMore
}: MediaViewerProps): React.JSX.Element | null {
  const [media, setMedia] = useState<MediaFiles | null>(null)
  const [loading, setLoading] = useState(false)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [isMuted, setIsMuted] = useState(false)
  const [recommendCovers, setRecommendCovers] = useState<Map<number, string>>(new Map())
  const [manualOverride, setManualOverride] = useState(false)
  const [creator, setCreator] = useState<DbUser | null>(null)
  // 视频播放状态
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [volume, setVolume] = useState(1)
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
    () => localStorage.getItem('media_viewer_rate_auto_next') === '1'
  )
  const [capturingCover, setCapturingCover] = useState(false)
  const [boosted, setBoosted] = useState(false)
  const [confirmDeleteImage, setConfirmDeleteImage] = useState(false)
  const [deletingImage, setDeletingImage] = useState(false)
  const [confirmDeletePost, setConfirmDeletePost] = useState(false)
  const [deletingPost, setDeletingPost] = useState(false)
  const [localRating, setLocalRating] = useState<ManualRating>(() => normalizeRating(post?.rating))
  const [ratingBusy, setRatingBusy] = useState(false)
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false)

  const toolbox = usePlayerToolbox({
    itemType: 'post',
    itemId: post?.id ?? null,
    enabled: open && Boolean(post)
  })

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const autoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const progressRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const spaceHeldRef = useRef(false)
  const seekingRef = useRef(false)
  const volumeDragRef = useRef(false)
  // 快速切换作品时，旧请求可能晚于新请求返回，用序号丢弃过期结果
  const mediaRequestSeq = useRef(0)
  const pendingAdvanceRef = useRef(false)
  const prevPostsLenRef = useRef(allPosts.length)

  const loadMedia = useCallback(
    async (silent = false): Promise<void> => {
      if (!post) return
      const seq = ++mediaRequestSeq.current
      if (!silent) {
        setMedia(null)
        setLoading(true)
      }
      try {
        const result = await window.api.post.getMediaFiles(
          post.sec_uid,
          post.folder_name,
          post.aweme_type
        )
        if (seq !== mediaRequestSeq.current) return
        setMedia(result)
      } catch (error) {
        if (seq !== mediaRequestSeq.current) return
        console.error('Failed to load media:', error)
      } finally {
        if (!silent && seq === mediaRequestSeq.current) setLoading(false)
      }
    },
    [post]
  )

  useEffect(() => {
    if (open && post) {
      void loadMedia()
      setManualOverride(false)
      setCurrentIndex(0)
      setPlaying(false)
      setCurrentTime(0)
      setBuffered(0)
      setRate(1)
      setRateMenuOpen(false)
      setBoosted(false)
      setConfirmDeleteImage(false)
      setConfirmDeletePost(false)
      setLocalRating(normalizeRating(post.rating))
      setCreator(null)
      window.api.user
        .getAll()
        .then((users) => setCreator(users.find((u) => u.sec_uid === post.sec_uid) ?? null))
        .catch(() => {})
    } else {
      setMedia(null)
      setCurrentIndex(0)
      setManualOverride(false)
      setConfirmDeleteImage(false)
      setConfirmDeletePost(false)
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.currentTime = 0
      }
    }
  }, [open, post, loadMedia])

  useEffect(() => {
    if (media?.music && media.type === 'images' && audioRef.current) {
      audioRef.current.play().catch(() => {})
    }
  }, [media])

  // 相关推荐算法：多样化推荐（同标签优先，但保证作者多样性）
  const recommendations = useMemo(() => {
    if (!open || !post || allPosts.length === 0) return []

    const currentTags = getMergedTags(post)
    const currentSecUid = post.sec_uid
    const result: DbPost[] = []
    const usedIds = new Set<number>([post.id])

    const candidates = allPosts.filter((p) => p.id !== post.id)

    if (currentTags.length > 0) {
      const sameTagOtherAuthor = candidates
        .filter((p) => {
          if (p.sec_uid === currentSecUid) return false
          const tags = getMergedTags(p)
          return tags.some((t) => currentTags.includes(t))
        })
        .slice(0, 2)

      for (const p of sameTagOtherAuthor) {
        if (result.length < 3 && !usedIds.has(p.id)) {
          result.push(p)
          usedIds.add(p.id)
        }
      }
    }

    const sameAuthor = candidates.find((p) => p.sec_uid === currentSecUid && !usedIds.has(p.id))
    if (sameAuthor && result.length < 3) {
      result.push(sameAuthor)
      usedIds.add(sameAuthor.id)
    }

    const otherAuthors = candidates.filter((p) => p.sec_uid !== currentSecUid && !usedIds.has(p.id))
    for (const p of otherAuthors) {
      if (result.length >= 3) break
      result.push(p)
      usedIds.add(p.id)
    }

    if (result.length < 3) {
      const remaining = candidates.filter((p) => !usedIds.has(p.id))
      for (const p of remaining) {
        if (result.length >= 3) break
        result.push(p)
      }
    }

    return result
  }, [open, post, allPosts])

  // 加载推荐视频的封面
  useEffect(() => {
    const loadCovers = async (): Promise<void> => {
      const covers = new Map<number, string>()
      for (const rec of recommendations) {
        try {
          const coverPath = await window.api.post.getCoverPath(rec.sec_uid, rec.folder_name)
          if (coverPath) {
            covers.set(rec.id, coverPath)
          }
        } catch (error) {
          console.error('Failed to load cover for', rec.id, error)
        }
      }
      setRecommendCovers(covers)
    }
    if (open && recommendations.length > 0) {
      loadCovers()
    }
  }, [open, recommendations])

  const isImages = media?.type === 'images'
  const images = media?.images || []
  const imageVideos = media?.imageVideos || []
  const currentImage = images[currentIndex] || null
  const currentImageVideo = imageVideos[currentIndex] || null
  const canDeleteCurrentImage = Boolean(currentImage && !/^https?:\/\//i.test(currentImage))
  const hasMultipleImages = images.length > 1
  const postPosition = post ? allPosts.findIndex((item) => item.id === post.id) : -1
  const isVideo = media?.type === 'video' && !!media?.video

  const selectAdjacentPost = useCallback(
    (offset: number): void => {
      if (!onSelectPost || postPosition < 0 || allPosts.length === 0) return
      const targetIndex = postPosition + offset
      if (offset > 0 && targetIndex >= allPosts.length) {
        if (hasMore && onLoadMore) {
          pendingAdvanceRef.current = true
          onLoadMore()
          return
        }
        if (allPosts.length < 2) return
        onSelectPost(allPosts[0])
        return
      }
      if (allPosts.length < 2) return
      const nextPosition = (targetIndex + allPosts.length) % allPosts.length
      onSelectPost(allPosts[nextPosition])
    },
    [onSelectPost, postPosition, allPosts, hasMore, onLoadMore]
  )

  // 接近当前已加载页末尾时提前静默预加载下一页，实现真正无限连播
  useEffect(() => {
    if (!open || !hasMore || !onLoadMore || postPosition < 0) return
    if (allPosts.length - 1 - postPosition <= 5) {
      onLoadMore()
    }
  }, [open, hasMore, onLoadMore, postPosition, allPosts.length])

  // 刚触底触发续页后，新数据一到就自动切到新加载出来的下一条
  useEffect(() => {
    if (pendingAdvanceRef.current && allPosts.length > prevPostsLenRef.current) {
      pendingAdvanceRef.current = false
      if (onSelectPost && postPosition >= 0 && postPosition + 1 < allPosts.length) {
        onSelectPost(allPosts[postPosition + 1])
      }
    }
    prevPostsLenRef.current = allPosts.length
  }, [allPosts, postPosition, onSelectPost])

  useEffect(() => {
    if (autoTimerRef.current) {
      clearInterval(autoTimerRef.current)
      autoTimerRef.current = null
    }
    if (!open || !isImages || !hasMultipleImages || manualOverride) return
    autoTimerRef.current = setInterval(() => {
      setCurrentIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0))
    }, IMAGE_AUTO_INTERVAL)
    return () => {
      if (autoTimerRef.current) {
        clearInterval(autoTimerRef.current)
        autoTimerRef.current = null
      }
    }
  }, [open, isImages, hasMultipleImages, images.length, manualOverride])

  const handlePrev = useCallback(() => {
    setManualOverride(true)
    setConfirmDeleteImage(false)
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : images.length - 1))
  }, [images.length])

  const handleNext = useCallback(() => {
    setManualOverride(true)
    setConfirmDeleteImage(false)
    setCurrentIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0))
  }, [images.length])

  const handleSelectIndex = (idx: number): void => {
    setManualOverride(true)
    setConfirmDeleteImage(false)
    setCurrentIndex(idx)
  }

  const togglePlay = useCallback((): void => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) void v.play()
    else v.pause()
  }, [])

  const handleOpenExternal = useCallback(async (): Promise<void> => {
    if (!post) return
    try {
      await window.api.post.openExternal(post.sec_uid, post.folder_name, post.aweme_type)
    } catch (error) {
      toast.error(`打开外部播放器失败：${(error as Error).message}`)
    }
  }, [post])

  const handleCaptureCover = async (): Promise<void> => {
    if (!post || capturingCover || !isVideo) return
    setCapturingCover(true)
    try {
      const sec = videoRef.current ? videoRef.current.currentTime : currentTime
      await window.api.post.setCoverAtTime(post.id, sec)
      await loadMedia(true)
      onPostUpdated?.(post)
      toast.success(`已将 ${fmtTime(sec)} 处画面设为封面`)
    } catch (error) {
      toast.error(`截取封面失败：${(error as Error).message}`)
    } finally {
      setCapturingCover(false)
    }
  }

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

  const toggleFullscreen = useCallback((): void => {
    const container = stageRef.current
    if (!container) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void container.requestFullscreen()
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

  /** Esc 关闭；←/→ 切上/下一个作品；Space 播放暂停，长按 2 倍速；F 全屏；1~5 评 S~D，0 清除；E 外部播放器；Delete 快捷删除 */
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isTypingTarget(e.target)) return
      if (document.querySelector('[data-slot="dialog-content"]')) return
      if (e.key === 'Escape') {
        if (document.fullscreenElement) return
        if (confirmDeletePost) {
          setConfirmDeletePost(false)
          return
        }
        onOpenChange(false)
        return
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (e.shiftKey && videoRef.current) {
          videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5)
          revealFsControls()
        } else {
          selectAdjacentPost(-1)
        }
        return
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (e.shiftKey && videoRef.current) {
          videoRef.current.currentTime = Math.min(
            videoRef.current.duration || duration,
            videoRef.current.currentTime + 5
          )
          revealFsControls()
        } else {
          selectAdjacentPost(1)
        }
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f' && isVideo) {
        e.preventDefault()
        toggleFullscreen()
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key in KEY_TO_RATING) {
        e.preventDefault()
        void handleRatePost(KEY_TO_RATING[e.key])
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        void handleOpenExternal()
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && isVideo) {
        const lower = e.key.toLowerCase()
        if (lower === 'r') {
          e.preventDefault()
          toolbox.rotateRight()
          return
        }
        if (lower === 'h') {
          e.preventDefault()
          toolbox.toggleMirror()
          return
        }
        if (e.key === '[') {
          e.preventDefault()
          toolbox.setPointA(videoRef.current?.currentTime ?? currentTime)
          return
        }
        if (e.key === ']') {
          e.preventDefault()
          toolbox.setPointB(videoRef.current?.currentTime ?? currentTime)
          return
        }
        if (e.key === '\\') {
          e.preventDefault()
          toolbox.clearAB()
          return
        }
        if (lower === 'm') {
          e.preventDefault()
          void toolbox.addBookmark(videoRef.current?.currentTime ?? currentTime)
          return
        }
        if (lower === 's') {
          e.preventDefault()
          void toolbox.captureScreenshot(
            videoRef.current,
            post?.desc || post?.caption || post?.aweme_id || 'douyin'
          )
          return
        }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Delete') {
        e.preventDefault()
        if (confirmDeletePost) {
          void handleDeleteCurrentPost()
        } else {
          setConfirmDeletePost(true)
          toast.info('再按一次 Delete 确认删除当前作品，按 Esc 取消')
        }
        return
      }
      if (e.code === 'Space' && isVideo) {
        e.preventDefault()
        if (e.repeat || spaceHeldRef.current) return
        spaceHeldRef.current = true
        holdTimerRef.current = setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.playbackRate = 2
            setBoosted(true)
          }
        }, HOLD_DELAY)
      }
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code !== 'Space') return
      spaceHeldRef.current = false
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current)
        holdTimerRef.current = null
      }
      if (boosted) {
        if (videoRef.current) videoRef.current.playbackRate = rate
        setBoosted(false)
      } else if (isVideo && !isTypingTarget(e.target)) {
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
      spaceHeldRef.current = false
    }
  }, [
    open,
    post,
    isVideo,
    boosted,
    rate,
    duration,
    rateAutoNext,
    confirmDeletePost,
    selectAdjacentPost,
    onOpenChange,
    togglePlay,
    toggleFullscreen,
    revealFsControls,
    handleOpenExternal,
    toolbox,
    currentTime
  ])

  const handleDownload = async (): Promise<void> => {
    if (!post) return
    try {
      await window.api.post.openFolder(post.sec_uid, post.folder_name)
    } catch (error) {
      console.error('Failed to open folder:', error)
    }
  }

  const handleRedownload = async (): Promise<void> => {
    if (!post) return
    try {
      await window.api.post.redownload(post.aweme_id)
      toast.success('已标记重新下载')
    } catch (error) {
      toast.error(`重新下载失败：${(error as Error).message}`)
    }
  }

  const handleDeleteCurrentImage = async (): Promise<void> => {
    if (!post || !currentImage || deletingImage) return
    setDeletingImage(true)
    try {
      const result = await window.api.post.deleteAlbumImage(
        post.id,
        currentImage,
        currentImageVideo
      )
      setConfirmDeleteImage(false)
      if (result.deletedPost) {
        toast.success('已删除最后一张图并移除作品')
        if (onPostDeleted) onPostDeleted(post.id)
        else onOpenChange(false)
        return
      }
      toast.success(`已删除当前图片，剩余 ${result.remainingImages} 张`)
      setManualOverride(true)
      setCurrentIndex((prev) => Math.min(prev, Math.max(0, result.remainingImages - 1)))
      await loadMedia(true)
      onPostUpdated?.(post)
    } catch (error) {
      toast.error(`删除图片失败：${(error as Error).message}`)
    } finally {
      setDeletingImage(false)
    }
  }

  useEffect(() => {
    setLocalRating(normalizeRating(post?.rating))
  }, [post?.id, post?.rating])

  const handleRatePost = async (rating: ManualRating): Promise<void> => {
    if (!post || ratingBusy) return
    setRatingBusy(true)
    try {
      await window.api.post.setRating(post.id, rating)
      setLocalRating(rating)
      onPostRated?.(post.id, rating)
      toast.success(rating ? `已设为 ${rating} 级` : '已清除评级')
      if (rateAutoNext && rating && (allPosts.length > 1 || hasMore)) {
        window.setTimeout(() => selectAdjacentPost(1), 120)
      }
    } catch (error) {
      toast.error(`更新评级失败：${(error as Error).message}`)
    } finally {
      setRatingBusy(false)
    }
  }

  const handleDeleteCurrentPost = async (): Promise<void> => {
    if (!post || deletingPost) return
    setDeletingPost(true)
    try {
      await window.api.files.deletePost(post.id)
      setConfirmDeletePost(false)
      toast.success('已删除作品')
      if (onPostDeleted) onPostDeleted(post.id)
      else onOpenChange(false)
    } catch (error) {
      toast.error(`删除失败：${(error as Error).message}`)
    } finally {
      setDeletingPost(false)
    }
  }

  const seekTo = (clientX: number): void => {
    const bar = progressRef.current
    const v = videoRef.current
    if (!bar || !v || !Number.isFinite(v.duration) || v.duration === 0) return
    const rect = bar.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    v.currentTime = ratio * v.duration
  }

  const setVolumeAt = (clientX: number, el: HTMLDivElement): void => {
    const v = videoRef.current
    if (!v) return
    const rect = el.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    v.volume = ratio
    v.muted = false
  }

  const title = post?.desc || post?.caption || '无标题'
  const titleRef = useRef<HTMLHeadingElement | null>(null)
  const [titleExpanded, setTitleExpanded] = useState(false)
  const [titleClamped, setTitleClamped] = useState(false)

  useEffect(() => {
    setTitleExpanded(false)
    const el = titleRef.current
    if (!open || !el) return
    const measure = (): void => setTitleClamped(el.scrollHeight > el.clientHeight + 1)
    const frame = requestAnimationFrame(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [open, title])

  const tags = post ? getMergedTags(post) : []
  const typeLabel = post?.aweme_type === 68 ? '图集' : '视频'
  const metaParts: string[] = [
    typeLabel,
    ...(post?.duration ? [fmtTime(post.duration)] : []),
    ...(post?.width && post?.height ? [`${post.width}×${post.height}`] : []),
    ...(media?.size ? [formatBytes(media.size)] : []),
    ...(post?.create_time ? [`发布于 ${formatPostDate(post.create_time)}`] : [])
  ]
  const categories = [post?.analysis_category, post?.analysis_scene].filter(
    (item): item is string => Boolean(item)
  )
  const level = post?.analysis_content_level
  const playedPct = duration > 0 ? (currentTime / duration) * 100 : 0
  const bufferedPct = duration > 0 ? (buffered / duration) * 100 : 0

  if (!open) return null

  // 按原型只遮住主内容区，侧边栏保持可见；没有挂载点时退回全窗口
  const overlayRoot = document.querySelector<HTMLElement>('[data-overlay-root]')
  const showPostNav = postPosition >= 0 && allPosts.length > 1

  return createPortal(
    <div
      className={`${overlayRoot ? 'absolute' : 'fixed'} inset-0 z-50 flex bg-[#0B0B0F]/70 p-5`}
      onClick={() => onOpenChange(false)}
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
          {/* PlayerTop */}
          {!isFullscreen && (
            <div className="flex shrink-0 items-center gap-2.5 px-[18px] py-[14px]">
              <span className="flex h-[22px] items-center gap-1 rounded-[5px] bg-white/10 px-[7px] text-[11px] font-medium text-white">
                {isImages ? <Images size={11} /> : <Play size={11} />}
                {typeLabel}
              </span>
              <span className="font-mono text-xs text-white/60">
                {postPosition >= 0
                  ? `${postPosition + 1} / ${(totalCount ?? allPosts.length).toLocaleString()}`
                  : ''}
              </span>
              <span className="hidden text-[11px] text-white/40 xl:inline">
                1~5 评 S~D · F 全屏 · Shift+←/→ 快进退 · E 外播 · Del 删除
              </span>
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => selectAdjacentPost(-1)}
                disabled={postPosition < 0 || allPosts.length < 2}
                className="flex items-center gap-1.5 disabled:opacity-40"
              >
                <kbd className="flex h-5 items-center rounded border border-white/20 px-1.5 text-[10px] text-white/70">
                  ←
                </kbd>
                <span className="text-[11px] text-white/50">上一个</span>
              </button>
              <button
                type="button"
                onClick={() => selectAdjacentPost(1)}
                disabled={postPosition < 0 || allPosts.length < 2}
                className="flex items-center gap-1.5 disabled:opacity-40"
              >
                <kbd className="flex h-5 items-center rounded border border-white/20 px-1.5 text-[10px] text-white/70">
                  →
                </kbd>
                <span className="text-[11px] text-white/50">下一个</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="flex items-center gap-1.5"
              >
                <kbd className="flex h-5 items-center rounded border border-white/20 px-1.5 text-[10px] text-white/70">
                  Esc
                </kbd>
                <span className="text-[11px] text-white/50">关闭</span>
              </button>
            </div>
          )}

          {isFullscreen && (
            <div
              className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent px-6 pb-8 pt-4 transition-opacity duration-200 ${
                fsControlsVisible || !playing || rateMenuOpen ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <span className="truncate text-sm font-medium text-white drop-shadow">{title}</span>
              {postPosition >= 0 && (
                <span className="ml-4 shrink-0 font-mono text-xs text-white/75">
                  {postPosition + 1} / {(totalCount ?? allPosts.length).toLocaleString()}
                </span>
              )}
            </div>
          )}

          {/* Stage */}
          <div
            className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${
              showPostNav && !isFullscreen ? 'px-[72px]' : ''
            }`}
          >
            {/* 封面模糊背景 */}
            {media?.cover && (
              <img
                src={toMediaSrc(media.cover)}
                alt=""
                className="absolute inset-0 h-full w-full scale-110 object-cover opacity-30 blur-2xl"
              />
            )}
            {loading ? (
              <div className="relative animate-spin rounded-full h-8 w-8 border-b-2 border-white" />
            ) : media ? (
              isImages ? (
                <>
                  {images.length > 0 &&
                    (currentImageVideo ? (
                      <video
                        key={currentImageVideo}
                        src={toMediaSrc(currentImageVideo)}
                        poster={toMediaSrc(images[currentIndex])}
                        className="relative max-h-full max-w-full rounded-lg object-contain"
                        autoPlay
                        loop
                        muted
                        playsInline
                      />
                    ) : (
                      <img
                        src={toMediaSrc(images[currentIndex])}
                        alt={`Image ${currentIndex + 1}`}
                        className="relative max-h-full max-w-full rounded-lg object-contain"
                      />
                    ))}
                  {hasMultipleImages && (
                    <>
                      <button
                        className={`absolute top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition-colors hover:bg-black/75 ${
                          showPostNav ? 'left-[84px]' : 'left-4'
                        }`}
                        onClick={handlePrev}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        className={`absolute top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition-colors hover:bg-black/75 ${
                          showPostNav ? 'right-[84px]' : 'right-4'
                        }`}
                        onClick={handleNext}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1">
                        {images.map((_, idx) => (
                          <button
                            key={idx}
                            onClick={() => handleSelectIndex(idx)}
                            className={`rounded-full transition-colors ${
                              idx === currentIndex
                                ? 'h-1.5 w-1.5 bg-white'
                                : 'h-[5px] w-[5px] bg-white/40 hover:bg-white/70'
                            }`}
                            aria-label={`第 ${idx + 1} 张`}
                          />
                        ))}
                      </div>
                    </>
                  )}
                  {images.length > 0 && (
                    <div
                      className={`absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm ${
                        hasMultipleImages ? 'bottom-9' : 'bottom-4'
                      }`}
                    >
                      <span>
                        第 {currentIndex + 1} / {images.length} 张
                      </span>
                      {canDeleteCurrentImage && (
                        <>
                          <span className="h-3 w-px bg-white/25" />
                          {confirmDeleteImage ? (
                            <span className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingImage}
                                onClick={() => void handleDeleteCurrentImage()}
                                className="rounded-full bg-[#FF3B30] px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-[#FF3B30]/90 disabled:opacity-50"
                              >
                                {deletingImage
                                  ? '删除中…'
                                  : images.length <= 1
                                    ? '最后一张，确认删除作品'
                                    : '确认删除'}
                              </button>
                              <button
                                type="button"
                                disabled={deletingImage}
                                onClick={() => setConfirmDeleteImage(false)}
                                className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] text-white/85 transition-colors hover:bg-white/25 disabled:opacity-50"
                              >
                                取消
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setManualOverride(true)
                                setConfirmDeleteImage(true)
                              }}
                              className="flex items-center gap-1 text-white/85 transition-colors hover:text-[#FF6961]"
                              title="删除当前显示的这张图片"
                            >
                              <Trash2 size={12} />
                              删除当前这张图
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {media.music && (
                    <>
                      <audio ref={audioRef} src={toMediaSrc(media.music)} loop muted={isMuted} />
                      <button
                        className="absolute bottom-4 right-4 flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70"
                        onClick={() => {
                          setIsMuted(!isMuted)
                          if (audioRef.current) audioRef.current.muted = !isMuted
                        }}
                      >
                        {isMuted ? (
                          <VolumeX className="h-4 w-4" />
                        ) : (
                          <Volume2 className="h-4 w-4" />
                        )}
                      </button>
                    </>
                  )}
                </>
              ) : media.video ? (
                <video
                  ref={videoRef}
                  key={media.video}
                  src={toMediaSrc(media.video)}
                  poster={media.cover ? toMediaSrc(media.cover) : undefined}
                  className="relative h-full max-w-full object-contain transition-transform duration-150"
                  style={toolbox.videoTransformStyle}
                  autoPlay
                  loop={loop}
                  playsInline
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => {
                    if (!loop && autoNext && postPosition >= 0 && (allPosts.length > 1 || hasMore)) {
                      selectAdjacentPost(1)
                    }
                  }}
                  onTimeUpdate={(e) => {
                    toolbox.enforceABLoop(e.currentTarget)
                    setCurrentTime(e.currentTarget.currentTime)
                  }}
                  onDurationChange={(e) => setDuration(e.currentTarget.duration)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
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
              ) : (
                <div className="relative flex flex-col items-center gap-1.5 text-white">
                  <CircleAlert size={20} className="text-[var(--danger)]" />
                  <p className="text-xs">视频文件未找到</p>
                </div>
              )
            ) : (
              <div className="relative flex flex-col items-center gap-1.5 text-white">
                <CircleAlert size={20} className="text-[var(--danger)]" />
                <p className="text-xs">无法加载媒体文件</p>
              </div>
            )}
            {/* 上/下一个作品大圆钮 */}
            {showPostNav && (
              <>
                <button
                  onClick={() => selectAdjacentPost(-1)}
                  className="absolute left-4 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-1.5"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/15 text-white transition-colors hover:bg-white/25">
                    <ChevronLeft size={20} />
                  </span>
                  <span className="text-[11px] text-white/50">←</span>
                </button>
                <button
                  onClick={() => selectAdjacentPost(1)}
                  className="absolute right-4 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-1.5"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/15 text-white transition-colors hover:bg-white/25">
                    <ChevronRight size={20} />
                  </span>
                  <span className="text-[11px] text-white/50">→</span>
                </button>
              </>
            )}
          </div>

          {/* Controls：仅视频有控制条；全屏时悬浮底部，鼠标静止自动淡出 */}
          {isVideo && (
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
                  ? `@container absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-6 pb-5 pt-10 transition-opacity duration-200 ${
                      fsControlsVisible || !playing || rateMenuOpen
                        ? 'opacity-100'
                        : 'pointer-events-none opacity-0'
                    }`
                  : '@container flex shrink-0 flex-col gap-2 px-5 pb-3.5 pt-1.5'
              }
            >
              {/* 进度条 */}
              <div
                ref={progressRef}
                className="relative flex h-3.5 cursor-pointer items-center"
                onPointerDown={(e) => {
                  seekingRef.current = true
                  e.currentTarget.setPointerCapture(e.pointerId)
                  seekTo(e.clientX)
                }}
                onPointerMove={(e) => {
                  if (seekingRef.current) seekTo(e.clientX)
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
                  onSeek={(sec) => {
                    if (videoRef.current) videoRef.current.currentTime = sec
                  }}
                />
                <div
                  className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                  style={{ left: `${playedPct}%` }}
                />
              </div>
              <BookmarksStrip
                bookmarks={toolbox.bookmarks}
                onSeek={(sec) => {
                  if (videoRef.current) videoRef.current.currentTime = sec
                }}
                onDelete={(id) => void toolbox.deleteBookmark(id)}
              />
              <div className="flex items-center gap-2.5 whitespace-nowrap @min-[560px]:gap-3.5">
                <button
                  onClick={togglePlay}
                  className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-white text-[#0E0E11]"
                >
                  {playing ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
                </button>
                <button
                  onClick={() => selectAdjacentPost(-1)}
                  disabled={postPosition < 0 || allPosts.length < 2}
                  className="text-white/70 transition-colors hover:text-white disabled:opacity-40"
                >
                  <SkipBack size={16} />
                </button>
                <button
                  onClick={() => selectAdjacentPost(1)}
                  disabled={postPosition < 0 || allPosts.length < 2}
                  className="text-white/70 transition-colors hover:text-white disabled:opacity-40"
                >
                  <SkipForward size={16} />
                </button>
                <span className="flex shrink-0 items-center gap-1 font-mono">
                  <span className="text-xs font-medium text-white">{fmtTime(currentTime)}</span>
                  <span className="text-xs text-white/50">/ {fmtTime(duration)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      if (videoRef.current) videoRef.current.muted = !videoRef.current.muted
                    }}
                    className="text-white/80 transition-colors hover:text-white"
                  >
                    {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                  </button>
                  <div
                    className="relative hidden h-3 w-[72px] cursor-pointer items-center @min-[520px]:flex"
                    onPointerDown={(e) => {
                      volumeDragRef.current = true
                      e.currentTarget.setPointerCapture(e.pointerId)
                      setVolumeAt(e.clientX, e.currentTarget)
                    }}
                    onPointerMove={(e) => {
                      if (volumeDragRef.current) setVolumeAt(e.clientX, e.currentTarget)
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
                    <div
                      className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
                      style={{ left: `${(isMuted ? 0 : volume) * 100}%` }}
                    />
                  </div>
                </span>
                <div className="flex-1" />
                <span className="hidden items-center gap-1.5 @min-[680px]:flex">
                  <kbd className="flex h-[18px] items-center rounded border border-white/20 px-1.5 text-[10px] text-white/70">
                    Space
                  </kbd>
                  <span className="text-[11px] text-white/50">长按空格 2 倍速播放</span>
                </span>
                <div className="relative shrink-0">
                  <button
                    onClick={() => setRateMenuOpen((v) => !v)}
                    className="flex h-[26px] items-center gap-1 rounded-[5px] border border-white/30 bg-white/15 px-2"
                  >
                    <span className="text-xs font-medium text-white">倍速</span>
                    <span className="text-xs text-white">
                      {boosted ? '2.0×' : `${rate.toFixed(2).replace(/0$/, '')}×`}
                    </span>
                    <ChevronUp size={12} className="text-white/70" />
                  </button>
                  {rateMenuOpen && (
                    <div className="absolute bottom-8 right-0 z-20 w-[132px] rounded-[10px] border border-white/10 bg-[#26262B]/95 p-[5px] shadow-xl">
                      <p className="px-2 py-1 text-[11px] font-medium text-white/50">播放速度</p>
                      {RATES.map((r) => (
                        <button
                          key={r}
                          onClick={() => {
                            setRate(r)
                            if (videoRef.current) videoRef.current.playbackRate = r
                            setRateMenuOpen(false)
                          }}
                          className={`flex h-[26px] w-full items-center justify-between rounded-[5px] px-2 text-xs ${
                            rate === r
                              ? 'bg-[var(--accent)] font-semibold text-white'
                              : 'text-white hover:bg-white/10'
                          }`}
                        >
                          {r.toFixed(2).replace(/0$/, '')}×{rate === r && <Check size={13} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <PlayerToolboxButtons
                  rotation={toolbox.rotation}
                  mirrored={toolbox.mirrored}
                  abStart={toolbox.abStart}
                  abEnd={toolbox.abEnd}
                  savingScreenshot={toolbox.savingScreenshot}
                  onRotate={toolbox.rotateRight}
                  onMirror={toolbox.toggleMirror}
                  onSetA={() => toolbox.setPointA(videoRef.current?.currentTime ?? currentTime)}
                  onSetB={() => toolbox.setPointB(videoRef.current?.currentTime ?? currentTime)}
                  onClearAB={toolbox.clearAB}
                  onAddBookmark={() =>
                    void toolbox.addBookmark(videoRef.current?.currentTime ?? currentTime)
                  }
                  onScreenshot={() =>
                    void toolbox.captureScreenshot(
                      videoRef.current,
                      post?.desc || post?.caption || post?.aweme_id || 'douyin'
                    )
                  }
                  onAddToPlaylist={() => setPlaylistDialogOpen(true)}
                />
                <button
                  type="button"
                  disabled={capturingCover}
                  onClick={() => void handleCaptureCover()}
                  className="flex h-[26px] items-center gap-1 rounded-[5px] border border-white/25 bg-white/10 px-2 text-xs text-white/85 hover:bg-white/20 hover:text-white disabled:opacity-40"
                  title="截取当前播放画面替换作品封面"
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
                  <SkipForward size={13} />
                  自动连播
                </button>
                <button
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
                  className={`transition-colors ${loop ? 'text-[var(--accent)]' : 'text-white/70 hover:text-white'}`}
                  title="循环播放"
                >
                  <Repeat size={16} />
                </button>
                <button
                  onClick={toggleFullscreen}
                  className="text-white/70 transition-colors hover:text-white"
                  title={isFullscreen ? '退出全屏 (F / Esc)' : '全屏 (F)'}
                >
                  {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 右侧信息面板 */}
        <div className="flex w-[320px] shrink-0 flex-col bg-white xl:w-[380px]">
          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b border-[var(--border)] py-3 pl-[18px] pr-3">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">播放详情</span>
            <span className="flex-1 font-mono text-[11px] text-[var(--text-tertiary)]">
              {postPosition >= 0 ? `${postPosition + 1} / ${allPosts.length}` : ''}
            </span>
            <button
              type="button"
              onClick={() => selectAdjacentPost(-1)}
              disabled={postPosition < 0 || allPosts.length < 2}
              className="flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border)] px-[7px] text-xs text-[var(--text-primary)] disabled:opacity-40"
            >
              <ChevronLeft size={13} className="text-[var(--text-secondary)]" />
              上一个
              <span className="hidden text-[10px] text-[var(--text-tertiary)] xl:inline">←</span>
            </button>
            <button
              type="button"
              onClick={() => selectAdjacentPost(1)}
              disabled={postPosition < 0 || allPosts.length < 2}
              className="flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border)] px-[7px] text-xs text-[var(--text-primary)] disabled:opacity-40"
            >
              下一个
              <ChevronRight size={13} className="text-[var(--text-secondary)]" />
              <span className="hidden text-[10px] text-[var(--text-tertiary)] xl:inline">→</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="flex h-7 items-center gap-1 rounded-[6px] bg-[var(--surface-muted)] px-[7px] text-xs text-[var(--text-primary)]"
            >
              <X size={14} />
              <span className="hidden text-[10px] text-[var(--text-tertiary)] xl:inline">Esc</span>
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[18px] py-4">
            {/* 标题 */}
            <div className="flex flex-col gap-[5px]">
              <h3
                ref={titleRef}
                className={`break-words text-lg font-bold leading-6 text-[var(--text-primary)] ${
                  titleExpanded ? '' : 'line-clamp-3'
                }`}
                title={titleClamped && !titleExpanded ? title : undefined}
              >
                {title}
              </h3>
              {(titleClamped || titleExpanded) && (
                <button
                  type="button"
                  onClick={() => setTitleExpanded((v) => !v)}
                  className="self-start text-xs font-medium text-[var(--accent)]"
                >
                  {titleExpanded ? '收起' : '展开全文'}
                </button>
              )}
              <p className="text-[11px] text-[var(--text-tertiary)]">{metaParts.join(' · ')}</p>
            </div>

            {/* 标签 */}
            <div className="flex flex-wrap items-center gap-1.5">
              {tags.map((tag, idx) => (
                <span
                  key={idx}
                  className="flex h-[22px] items-center rounded-[5px] bg-[var(--surface-muted)] px-2 text-xs text-[var(--text-secondary)]"
                >
                  # {tag}
                </span>
              ))}
              {post && onAnnotate && (
                <button
                  onClick={() => onAnnotate(post.id)}
                  className="flex h-[22px] items-center gap-[3px] rounded-[5px] border border-[var(--border)] px-[7px] text-xs text-[var(--text-tertiary)]"
                >
                  <Plus size={11} />
                  标签
                </button>
              )}
            </div>

            {/* 手动评级 */}
            {post && (
              <div className="flex flex-col gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)]/50 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    手动评级（1~5）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !rateAutoNext
                      setRateAutoNext(next)
                      localStorage.setItem('media_viewer_rate_auto_next', next ? '1' : '0')
                    }}
                    className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                      rateAutoNext
                        ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                        : 'text-[var(--text-tertiary)] hover:bg-white'
                    }`}
                  >
                    {rateAutoNext ? '✓ 评级后自动下一条' : '评级后自动下一条'}
                  </button>
                </div>
                {!localRating && normalizeRating(post.author_rating || creator?.rating) && (
                  <span className="text-[11px] text-[var(--text-tertiary)]">
                    当前继承创作者 {normalizeRating(post.author_rating || creator?.rating)} 级
                  </span>
                )}
                <RatingPicker
                  value={localRating}
                  onChange={(rating) => void handleRatePost(rating)}
                  disabled={ratingBusy}
                />
              </div>
            )}

            {/* 作者卡 */}
            <div className="flex items-center gap-2.5 rounded-[10px] border border-[var(--border)] px-3 py-2.5">
              {creator && getAvatarUrl(creator) ? (
                <img
                  src={getAvatarUrl(creator)}
                  alt=""
                  className="h-[38px] w-[38px] rounded-full object-cover"
                />
              ) : (
                <span className="flex h-[38px] w-[38px] items-center justify-center rounded-full bg-[var(--surface-muted)] text-sm font-medium text-[var(--text-secondary)]">
                  {post?.nickname?.charAt(0) || 'U'}
                </span>
              )}
              <div className="min-w-0 flex-1">
                {onAuthorClick && post ? (
                  <button
                    onClick={() => onAuthorClick(post.sec_uid)}
                    className="block max-w-full truncate text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
                  >
                    {post.nickname}
                  </button>
                ) : (
                  <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {post?.nickname}
                  </p>
                )}
                <p className="truncate text-[11px] text-[var(--text-tertiary)]">
                  {creator
                    ? `粉丝 ${formatCompactNumber(creator.follower_count)} · 已下载 ${creator.downloaded_count} 个`
                    : `@${post?.nickname}`}
                </p>
              </div>
              {post && (onViewCreator || onAuthorClick) && (
                <button
                  type="button"
                  onClick={() => (onViewCreator ?? onAuthorClick)?.(post.sec_uid)}
                  className="flex h-7 shrink-0 items-center gap-[3px] rounded-[6px] bg-[var(--accent-soft)] px-[9px] text-xs font-medium text-[var(--accent)]"
                >
                  查看全部作品
                  <ArrowRight size={12} />
                </button>
              )}
            </div>

            {/* AI 摘要 */}
            {(post?.analysis_summary || categories.length > 0 || level != null) && (
              <div className="flex flex-col gap-2.5 rounded-[10px] bg-[var(--surface-muted)] p-3">
                <div className="flex items-center gap-1.5">
                  <Sparkles size={13} className="text-[var(--accent)]" />
                  <span className="flex-1 text-xs font-semibold text-[var(--text-primary)]">
                    AI 摘要
                  </span>
                  {post?.analyzed_at && (
                    <span className="text-[11px] text-[var(--text-tertiary)]">
                      分析于 {formatMillisTime(post.analyzed_at)}
                    </span>
                  )}
                </div>
                {post?.analysis_summary && (
                  <p className="text-xs leading-5 text-[var(--text-secondary)]">
                    {post.analysis_summary}
                  </p>
                )}
                {categories.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-9 text-xs text-[var(--text-tertiary)]">分类</span>
                    {categories.map((cat) => (
                      <span
                        key={cat}
                        className="flex h-[22px] items-center rounded-[5px] border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--text-primary)]"
                      >
                        {cat}
                      </span>
                    ))}
                  </div>
                )}
                {level != null && (
                  <div className="flex items-center gap-2">
                    <span className="w-9 text-xs text-[var(--text-tertiary)]">评分</span>
                    <div className="flex items-center gap-[3px]">
                      {Array.from({ length: 10 }).map((_, i) => (
                        <span
                          key={i}
                          className={`h-2 w-[14px] rounded-sm ${i < level ? 'bg-[var(--success)]' : 'bg-[var(--border)]'}`}
                        />
                      ))}
                    </div>
                    <span className="flex items-end gap-0.5">
                      <span className="text-[15px] font-bold leading-4 text-[var(--success)]">
                        {level}
                      </span>
                      <span className="text-[11px] text-[var(--text-tertiary)]">/ 10</span>
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* 操作 */}
            <div className="grid grid-cols-2 gap-1.5 whitespace-nowrap">
              <button
                type="button"
                onClick={() => void handleOpenExternal()}
                className="col-span-2 flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--accent)]/35 bg-[var(--accent-soft)] text-xs font-medium text-[var(--accent)] hover:opacity-90"
              >
                <ExternalLink size={13} />
                用本机默认播放器打开 (E)
              </button>
              <button
                onClick={handleDownload}
                className="flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                <FolderOpen size={13} className="text-[var(--text-secondary)]" />
                打开文件夹
              </button>
              <button
                type="button"
                onClick={() => post && onAnnotate?.(post.id)}
                className="flex h-8 items-center justify-center gap-1.5 rounded-[6px] bg-[var(--text-primary)] text-xs font-medium text-white hover:opacity-90"
              >
                <Tag size={13} />
                在内容库中标注
              </button>
              <button
                onClick={() => void handleRedownload()}
                className="flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                <RotateCw size={13} className="text-[var(--text-secondary)]" />
                重新下载
              </button>
              {confirmDeletePost ? (
                <div className="flex h-8 items-center gap-1">
                  <button
                    type="button"
                    disabled={deletingPost}
                    onClick={() => void handleDeleteCurrentPost()}
                    className="flex h-8 flex-1 items-center justify-center rounded-[6px] bg-[var(--danger)] text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {deletingPost ? '删除中…' : '确认删除'}
                  </button>
                  <button
                    type="button"
                    disabled={deletingPost}
                    onClick={() => setConfirmDeletePost(false)}
                    className="flex h-8 items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeletePost(true)}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white transition-colors"
                >
                  <Trash2 size={13} />
                  删除作品
                </button>
              )}
            </div>

            {/* 相关推荐 */}
            <div className="flex min-h-0 flex-1 flex-col gap-1.5">
              <div className="flex items-center">
                <h4 className="flex-1 text-[13px] font-semibold text-[var(--text-primary)]">
                  相关推荐
                </h4>
                <span className="text-[11px] text-[var(--text-tertiary)]">同作者 · 同标签</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {recommendations.length > 0 ? (
                  recommendations.map((rec) => {
                    const broken = !rec.video_path && rec.aweme_type !== 68
                    const recTags = getMergedTags(rec)
                    return (
                      <button
                        key={rec.id}
                        onClick={() => onSelectPost?.(rec)}
                        className={`flex w-full items-center gap-2.5 rounded-[6px] px-1.5 py-1 text-left ${
                          broken ? 'bg-[var(--danger-soft)]' : 'hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        <div className="flex h-14 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[5px] bg-[var(--surface-muted)]">
                          {broken ? (
                            <FileX size={16} className="text-[var(--danger)]" />
                          ) : recommendCovers.get(rec.id) ? (
                            <img
                              src={toMediaSrc(recommendCovers.get(rec.id)!)}
                              alt=""
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Play className="h-5 w-5 text-[var(--text-tertiary)]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                            {rec.desc || rec.caption || '无标题'}
                          </p>
                          {broken ? (
                            <p className="mt-0.5 flex items-center gap-1 text-[11px]">
                              <CircleAlert size={12} className="text-[var(--danger)]" />
                              <span className="font-medium text-[var(--danger)]">
                                视频文件未找到
                              </span>
                              <span className="text-[var(--text-tertiary)]">
                                · 可能已被移动或删除
                              </span>
                            </p>
                          ) : (
                            <p className="mt-0.5 truncate text-[11px] text-[var(--text-tertiary)]">
                              @{rec.nickname}
                            </p>
                          )}
                        </div>
                        {broken ? (
                          <span
                            onClick={(e) => {
                              e.stopPropagation()
                              void window.api.post.redownload(rec.aweme_id)
                            }}
                            className="flex h-6 shrink-0 items-center rounded-[5px] border border-[var(--danger)] bg-[var(--surface)] px-2 text-[11px] font-medium text-[var(--danger)]"
                          >
                            重新下载
                          </span>
                        ) : (
                          <span className="shrink-0 font-mono text-[11px] text-[var(--text-tertiary)]">
                            {rec.aweme_type === 68
                              ? `图集${recTags.length ? '' : ''}`
                              : rec.duration
                                ? fmtTime(rec.duration)
                                : ''}
                          </span>
                        )}
                      </button>
                    )
                  })
                ) : (
                  <p className="py-4 text-center text-xs text-[var(--text-tertiary)]">
                    暂无相关推荐
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      {post && (
        <AddToPlaylistDialog
          open={playlistDialogOpen}
          onOpenChange={setPlaylistDialogOpen}
          items={[{ itemType: 'post', itemId: post.id }]}
          title={title}
        />
      )}
    </div>,
    overlayRoot ?? document.body
  )
}
