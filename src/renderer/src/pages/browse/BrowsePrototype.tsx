import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Check,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  Eye,
  EyeOff,
  FolderOpen,
  Images,
  Link as LinkIcon,
  ListPlus,
  Play,
  RotateCw,
  Search,
  Shuffle,
  Sparkles,
  SquarePen,
  Tag,
  Tags,
  Trash2,
  UserRound,
  Users,
  Video,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { MediaViewer } from '@/components/media/MediaViewer'
import { HoverVideoPreview } from '@/components/media/HoverVideoPreview'
import { AddToPlaylistDialog } from '@/components/playlists/AddToPlaylistDialog'
import { VideoDownloadDialog } from '@/components/media/VideoDownloadDialog'
import type { PlaylistItemRef } from '@shared/playlists'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { getInitialSort } from '@/lib/post-sort'
import { getMergedTags, toMediaSrc } from '@/lib/utils'
import { RatingBadge, RatingPicker } from '@/components/common/RatingBadge'
import {
  RATING_BADGE_CLASSES,
  RATING_TIERS,
  type ManualRating,
  type RatingFilter
} from '@shared/rating'

const pageSize = 50
const sortOptions: { field: PostSortField; label: string }[] = [
  { field: 'create_time', label: '发布时间' },
  { field: 'downloaded_at', label: '下载时间' },
  { field: 'analyzed_at', label: '分析时间' },
  { field: 'analysis_content_level', label: 'AI 评级' },
  { field: 'rating', label: '手动评级' },
  { field: 'random', label: '随机漫游' }
]

function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000) + 1
}

export default function BrowsePrototype(): React.JSX.Element {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const urlAuthor = searchParams.get('author') || searchParams.get('user') || ''
  const [posts, setPosts] = useState<DbPost[]>([])
  const [authors, setAuthors] = useState<PostAuthor[]>([])
  const [creatorRecords, setCreatorRecords] = useState<DbUser[]>([])
  const [tags, setTags] = useState<TagFrequencyItem[]>([])
  const [covers, setCovers] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<DbPost | null>(null)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [lastClickedId, setLastClickedId] = useState<number | null>(null)
  const [batchRatingBusy, setBatchRatingBusy] = useState(false)
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DbPost | null>(null)
  const [deletingPost, setDeletingPost] = useState(false)
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  const [batchDeleting, setBatchDeleting] = useState(false)
  const [batchTagOpen, setBatchTagOpen] = useState(false)
  const [batchTagInput, setBatchTagInput] = useState('')
  const [batchTagBusy, setBatchTagBusy] = useState(false)
  const [batchAnalyzing, setBatchAnalyzing] = useState(false)
  const [postRefreshMap, setPostRefreshMap] = useState<Record<number, number>>({})
  const mainScrollRef = useRef<HTMLElement>(null)
  const justDraggedRef = useRef(false)
  const dragStateRef = useRef<{
    startClientX: number
    startClientY: number
    startScrollTop: number
    additive: boolean
    baseSelection: Set<number>
    active: boolean
  } | null>(null)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState<boolean>(
    () => localStorage.getItem('hover_preview_enabled') !== '0'
  )
  const [playlistTargets, setPlaylistTargets] = useState<{
    items: PlaylistItemRef[]
    title?: string
  } | null>(null)
  const [search, setSearch] = useState(() => searchParams.get('q') || '')
  const [debouncedSearch, setDebouncedSearch] = useState(() => searchParams.get('q') || '')
  const [author, setAuthor] = useState(urlAuthor)
  const [authorOpen, setAuthorOpen] = useState(false)
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [tagSearch, setTagSearch] = useState('')
  const [showAllTags, setShowAllTags] = useState(false)
  const [levels, setLevels] = useState<[number, number]>([0, 10])
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all')
  const [directRatingOnly, setDirectRatingOnly] = useState(false)
  const [analyzedOnly, setAnalyzedOnly] = useState(false)
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | 'video' | 'images'>('all')
  const [sort, setSort] = useState<PostSortConfig>(() => getInitialSort('home_post_sort'))
  const [webOrigin, setWebOrigin] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const gridRef = useRef<HTMLDivElement>(null)
  const seqRef = useRef(0)
  const authorWrapRef = useRef<HTMLDivElement>(null)

  const filters = useMemo<PostFilters>(
    () => ({
      secUid: author || undefined,
      tags: selectedTags.length ? selectedTags : undefined,
      minContentLevel: levels[0] > 0 ? levels[0] : undefined,
      maxContentLevel: levels[1] < 10 ? levels[1] : undefined,
      rating: ratingFilter !== 'all' ? ratingFilter : undefined,
      directRatingOnly: directRatingOnly || undefined,
      analyzedOnly: analyzedOnly || undefined,
      mediaType: mediaTypeFilter !== 'all' ? mediaTypeFilter : undefined,
      keyword: debouncedSearch || undefined
    }),
    [
      author,
      selectedTags,
      levels,
      ratingFilter,
      directRatingOnly,
      analyzedOnly,
      mediaTypeFilter,
      debouncedSearch
    ]
  )

  const loadPosts = useCallback(
    async (nextPage: number, append = false): Promise<void> => {
      const seq = ++seqRef.current
      append ? setLoadingMore(true) : setLoading(true)
      try {
        const result = await window.api.post.getAll(nextPage, pageSize, filters, sort)
        if (seq !== seqRef.current) return
        setPosts((current) => (append ? [...current, ...result.posts] : result.posts))
        setAuthors(result.authors)
        setTotal(result.total)
        setHasMore(result.posts.length === pageSize)
        setPage(nextPage)
        // 单次批量 IPC 读取整页 50 条封面路径，替代原先 50 次并发 IPC
        const coverMap = await window.api.post.getCoverPaths(
          result.posts.map((post) => ({
            awemeId: post.aweme_id,
            secUid: post.sec_uid,
            folderName: post.folder_name
          }))
        )
        setCovers((current) => {
          const next = { ...current }
          for (const [awemeId, path] of Object.entries(coverMap)) {
            if (path) next[awemeId] = toMediaSrc(path)
          }
          return next
        })
      } catch (error) {
        toast.error(`加载视频失败：${(error as Error).message}`)
      } finally {
        if (seq === seqRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [filters, sort]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])
  useEffect(() => {
    if (!authorOpen) return
    const onPointerDown = (event: MouseEvent): void => {
      if (!authorWrapRef.current?.contains(event.target as Node)) setAuthorOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setAuthorOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [authorOpen])
  useEffect(() => {
    localStorage.setItem('home_post_sort', JSON.stringify(sort))
    setPosts([])
    setPage(1)
    setHasMore(true)
    void loadPosts(1)
  }, [loadPosts, sort])
  useEffect(() => {
    void Promise.all([
      window.api.tag.getTagsWithFrequency(),
      window.api.system.getWebServerInfo(),
      window.api.user.getAll()
    ])
      .then(([frequencies, server, users]) => {
        setTags(frequencies)
        setWebOrigin(server.started ? server.origin : '')
        setCreatorRecords(users)
      })
      .catch((error) => console.error('[Browse] 加载标签或网页端状态失败', error))
  }, [])
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loading && !loadingMore)
          void loadPosts(page + 1, true)
      },
      { threshold: 0.1 }
    )
    const element = gridRef.current
    if (element) observer.observe(element)
    return () => observer.disconnect()
  }, [hasMore, loading, loadingMore, page, loadPosts])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable ||
        document.querySelector('[data-slot="dialog-content"]')
      ) {
        return
      }
      if (event.key === 'Escape' && !viewerOpen && selectedIds.size > 0) {
        event.preventDefault()
        setSelectedIds(new Set())
        return
      }
      if (event.code === 'Space' && !viewerOpen && selected) {
        event.preventDefault()
        setViewerOpen(true)
      }
      // 右键 / 悬停选中卡片后，菜单里标出的快捷键直接生效
      if (!viewerOpen && selected) {
        const key = event.key.toLowerCase()
        if (key === 't' || (key === 'e' && event.metaKey)) {
          event.preventDefault()
          navigate(`/tags/video/${selected.id}`)
        } else if (key === 'a' && event.metaKey) {
          event.preventDefault()
          navigate(`/creators?user=${encodeURIComponent(selected.sec_uid)}`)
        } else if (key === 'r' && event.metaKey) {
          event.preventDefault()
          void window.api.post.openFolder(selected.sec_uid, selected.folder_name)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selected, selectedIds.size, viewerOpen, navigate])

  useEffect(() => {
    setSelectedIds(new Set())
    setLastClickedId(null)
  }, [filters, sort])

  useEffect(() => {
    const updateMarquee = (clientX: number, clientY: number): void => {
      const state = dragStateRef.current
      const main = mainScrollRef.current
      if (!state || !main) return
      const adjustedStartY = state.startClientY - (main.scrollTop - state.startScrollTop)
      const dx = clientX - state.startClientX
      const dy = clientY - adjustedStartY
      if (!state.active) {
        if (Math.hypot(dx, dy) < 8) return
        state.active = true
        justDraggedRef.current = true
      }

      const bounds = main.getBoundingClientRect()
      // 拖到视口上下边缘时自动滚动
      const edge = 40
      if (clientY < bounds.top + edge) {
        main.scrollTop = Math.max(0, main.scrollTop - 16)
      } else if (clientY > bounds.bottom - edge) {
        main.scrollTop = Math.min(main.scrollHeight, main.scrollTop + 16)
      }

      const rawLeft = Math.min(state.startClientX, clientX)
      const rawRight = Math.max(state.startClientX, clientX)
      const rawTop = Math.min(adjustedStartY, clientY)
      const rawBottom = Math.max(adjustedStartY, clientY)

      const boxLeft = Math.max(bounds.left, rawLeft)
      const boxRight = Math.min(bounds.right, rawRight)
      const boxTop = Math.max(bounds.top, rawTop)
      const boxBottom = Math.min(bounds.bottom, rawBottom)

      setMarqueeRect({
        left: boxLeft,
        top: boxTop,
        width: Math.max(0, boxRight - boxLeft),
        height: Math.max(0, boxBottom - boxTop)
      })

      const next = state.additive ? new Set(state.baseSelection) : new Set<number>()
      const cards = main.querySelectorAll<HTMLElement>('[data-post-id]')
      cards.forEach((card) => {
        const rect = card.getBoundingClientRect()
        const intersects =
          rect.right >= rawLeft &&
          rect.left <= rawRight &&
          rect.bottom >= rawTop &&
          rect.top <= rawBottom
        if (intersects) {
          const id = Number(card.dataset.postId)
          if (Number.isFinite(id)) next.add(id)
        }
      })
      setSelectedIds(next)
    }

    const onMouseMove = (event: MouseEvent): void => {
      if (!dragStateRef.current) return
      updateMarquee(event.clientX, event.clientY)
    }

    const onMouseUp = (): void => {
      const state = dragStateRef.current
      if (!state) return
      const wasActive = state.active
      dragStateRef.current = null
      setMarqueeRect(null)
      if (wasActive) {
        window.setTimeout(() => {
          justDraggedRef.current = false
        }, 0)
      }
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [])

  useEffect(() => {
    setAuthor(urlAuthor)
  }, [urlAuthor])

  const setAuthorAndUrl = useCallback(
    (secUid: string): void => {
      setAuthor(secUid)
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('user')
          if (secUid) next.set('author', secUid)
          else next.delete('author')
          return next
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  const clearFilters = (): void => {
    setSearch('')
    setAuthorAndUrl('')
    setSelectedTags([])
    setLevels([0, 10])
    setRatingFilter('all')
    setDirectRatingOnly(false)
    setAnalyzedOnly(false)
    setMediaTypeFilter('all')
  }
  const handleSetPostRating = useCallback(
    async (postId: number, rating: ManualRating): Promise<void> => {
      try {
        await window.api.post.setRating(postId, rating)
        setPosts((current) =>
          current.map((post) => (post.id === postId ? { ...post, rating } : post))
        )
        setSelected((current) => (current && current.id === postId ? { ...current, rating } : current))
        toast.success(rating ? `已设为 ${rating} 级` : '已清除评级')
      } catch (error) {
        toast.error(`更新评级失败：${(error as Error).message}`)
      }
    },
    []
  )
  const handleBatchRate = useCallback(
    async (rating: ManualRating): Promise<void> => {
      const ids = Array.from(selectedIds)
      if (ids.length === 0 || batchRatingBusy) return
      setBatchRatingBusy(true)
      try {
        await window.api.post.batchSetRating(ids, rating)
        const idSet = new Set(ids)
        setPosts((current) =>
          current.map((post) => (idSet.has(post.id) ? { ...post, rating } : post))
        )
        setSelected((current) =>
          current && idSet.has(current.id) ? { ...current, rating } : current
        )
        toast.success(
          rating ? `已将 ${ids.length} 个作品设为 ${rating} 级` : `已清除 ${ids.length} 个作品的评级`
        )
      } catch (error) {
        toast.error(`批量评级失败：${(error as Error).message}`)
      } finally {
        setBatchRatingBusy(false)
      }
    },
    [selectedIds, batchRatingBusy]
  )
  const handleGridMouseDown = (event: React.MouseEvent<HTMLElement>): void => {
    if (event.button !== 0 || posts.length === 0) return
    const main = mainScrollRef.current
    if (!main) return
    // 点在滚动条上不触发框选
    if (event.clientX >= main.getBoundingClientRect().right - 14) return
    const target = event.target as HTMLElement | null
    if (target?.closest('[data-no-marquee]')) return
    dragStateRef.current = {
      startClientX: event.clientX,
      startClientY: event.clientY,
      startScrollTop: main.scrollTop,
      additive: event.ctrlKey || event.metaKey || event.shiftKey,
      baseSelection: new Set(selectedIds),
      active: false
    }
  }
  const handleCardClick = useCallback(
    (post: DbPost, event: React.MouseEvent): void => {
      if (justDraggedRef.current) return
      if (event.shiftKey && lastClickedId !== null) {
        const startIdx = posts.findIndex((p) => p.id === lastClickedId)
        const endIdx = posts.findIndex((p) => p.id === post.id)
        if (startIdx >= 0 && endIdx >= 0) {
          const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
          setSelectedIds((prev) => {
            const next = new Set(prev)
            for (let i = from; i <= to; i++) next.add(posts[i].id)
            return next
          })
          setLastClickedId(post.id)
          return
        }
      }
      if (event.ctrlKey || event.metaKey || selectedIds.size > 0) {
        setSelectedIds((prev) => {
          const next = new Set(prev)
          if (next.has(post.id)) next.delete(post.id)
          else next.add(post.id)
          return next
        })
        setLastClickedId(post.id)
        return
      }
      setSelected(post)
      setViewerOpen(true)
    },
    [lastClickedId, posts, selectedIds.size]
  )
  const removePostFromState = useCallback(
    (postId: number): void => {
      const index = posts.findIndex((p) => p.id === postId)
      const next = posts.filter((p) => p.id !== postId)
      setPosts(next)
      setTotal((current) => Math.max(0, current - 1))
      setSelectedIds((prev) => {
        if (!prev.has(postId)) return prev
        const updated = new Set(prev)
        updated.delete(postId)
        return updated
      })
      if (selected?.id === postId) {
        if (viewerOpen) {
          const nextSelected = next[index] ?? next[index - 1] ?? null
          setSelected(nextSelected)
          if (!nextSelected) setViewerOpen(false)
        } else {
          setSelected(null)
        }
      }
    },
    [posts, selected, viewerOpen]
  )
  const handleConfirmDeletePost = async (): Promise<void> => {
    if (!deleteTarget || deletingPost) return
    setDeletingPost(true)
    try {
      await window.api.files.deletePost(deleteTarget.id)
      removePostFromState(deleteTarget.id)
      setDeleteTarget(null)
      toast.success('已删除作品')
    } catch (error) {
      toast.error(`删除失败：${(error as Error).message}`)
    } finally {
      setDeletingPost(false)
    }
  }
  const handleConfirmBatchDelete = async (): Promise<void> => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0 || batchDeleting) return
    setBatchDeleting(true)
    try {
      const res = await window.api.post.batchDelete(ids)
      const idSet = new Set(ids)
      setPosts((current) => current.filter((p) => !idSet.has(p.id)))
      setTotal((current) => Math.max(0, current - res.deleted))
      if (selected && idSet.has(selected.id)) {
        setSelected(null)
        setViewerOpen(false)
      }
      setSelectedIds(new Set())
      setBatchDeleteOpen(false)
      toast.success(
        res.failed > 0
          ? `已删除 ${res.deleted} 个作品，失败 ${res.failed} 个`
          : `已批量删除 ${res.deleted} 个作品`
      )
    } catch (error) {
      toast.error(`批量删除失败：${(error as Error).message}`)
    } finally {
      setBatchDeleting(false)
    }
  }
  const handleConfirmBatchAddTags = async (): Promise<void> => {
    const ids = Array.from(selectedIds)
    const parsed = batchTagInput
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (ids.length === 0 || parsed.length === 0 || batchTagBusy) return
    setBatchTagBusy(true)
    try {
      await window.api.tag.addTags(ids, parsed)
      const idSet = new Set(ids)
      setPosts((current) =>
        current.map((p) => {
          if (!idSet.has(p.id)) return p
          let existing: string[] = []
          try {
            existing = p.manual_tags ? (JSON.parse(p.manual_tags) as string[]) : []
          } catch {
            existing = []
          }
          const merged = Array.from(new Set([...existing, ...parsed]))
          return { ...p, manual_tags: JSON.stringify(merged) }
        })
      )
      setBatchTagOpen(false)
      setBatchTagInput('')
      toast.success(`已为 ${ids.length} 个作品添加 ${parsed.length} 个标签`)
      void window.api.tag
        .getTagsWithFrequency()
        .then(setTags)
        .catch(() => undefined)
    } catch (error) {
      toast.error(`批量添加标签失败：${(error as Error).message}`)
    } finally {
      setBatchTagBusy(false)
    }
  }
  const handleBatchAnalyze = async (): Promise<void> => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0 || batchAnalyzing) return
    setBatchAnalyzing(true)
    try {
      await window.api.analysis.createJob({
        postIds: ids,
        name: `视频浏览批量分析 (${ids.length} 个)`,
        onlyUnanalyzed: false
      })
      toast.success(`已提交 ${ids.length} 个作品到 AI 分析队列`)
    } catch (error) {
      toast.error(`提交 AI 分析失败：${(error as Error).message}`)
    } finally {
      setBatchAnalyzing(false)
    }
  }
  const handlePostUpdated = useCallback(async (post: DbPost): Promise<void> => {
    try {
      const path = await window.api.post.getCoverPath(post.sec_uid, post.folder_name)
      setCovers((current) => ({
        ...current,
        [post.aweme_id]: path ? toMediaSrc(path) : ''
      }))
    } catch {
      /* ignore */
    }
    setPostRefreshMap((current) => ({
      ...current,
      [post.id]: (current[post.id] ?? 0) + 1
    }))
  }, [])
  const toggleTag = (tag: string): void => {
    setSelectedTags((current) =>
      current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag]
    )
  }
  const openPost = (post: DbPost): void => {
    setSelected(post)
    setViewerOpen(true)
  }
  const creatorMap = useMemo(
    () => new Map(creatorRecords.map((user) => [user.sec_uid, user])),
    [creatorRecords]
  )
  const selectAuthor = (secUid: string): void => {
    setAuthorAndUrl(secUid)
    setAuthorOpen(false)
  }
  const filteredTags = tags.filter((item) =>
    item.tag.toLowerCase().includes(tagSearch.toLowerCase())
  )
  const visibleTags = showAllTags || tagSearch ? filteredTags : filteredTags.slice(0, 12)
  const hiddenCreators = creatorRecords.filter((user) => !user.show_in_home)
  const activeFilter = Boolean(
    search.trim() ||
    author ||
    selectedTags.length ||
    levels[0] > 0 ||
    levels[1] < 10 ||
    ratingFilter !== 'all' ||
    directRatingOnly ||
    analyzedOnly ||
    mediaTypeFilter !== 'all'
  )
  const authorName = author
    ? (authors.find((item) => item.sec_uid === author)?.nickname ??
      creatorMap.get(author)?.nickname ??
      '作者')
    : '全部作者'

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--bg)]">
      {/* Header：标题行 + 筛选行 + 标签行 */}
      <div className="flex shrink-0 flex-col gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-6 pb-3.5 pt-[18px]">
        <div className="flex items-center justify-between">
          <div className="flex items-end gap-2.5">
            <h1 className="text-[22px] font-bold leading-7 text-[var(--text-primary)]">视频浏览</h1>
            <span className="text-xs leading-[1.75] text-[var(--text-tertiary)]">
              共 {total.toLocaleString()} 个视频
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                webOrigin && void window.api.system.openInAppBrowser(webOrigin, '网页端')
              }
              className="flex h-8 items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] pl-2.5 pr-1 text-[13px] font-medium text-[var(--text-primary)]"
              title={webOrigin || '网页端未启动'}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--text-secondary)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
                <path d="M2 12h20" />
              </svg>
              打开网页端
              <span className="flex h-6 items-center gap-1.5 rounded bg-[var(--surface-muted)] px-[7px] font-mono text-[11px] text-[var(--text-secondary)]">
                <i
                  className={`h-1.5 w-1.5 rounded-full ${webOrigin ? 'bg-[var(--success)]' : 'bg-[var(--text-tertiary)]'}`}
                />
                {webOrigin || '未启动'}
              </span>
            </button>
            <button
              onClick={() => setDownloadOpen(true)}
              className="flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--text-primary)] px-3 text-[13px] font-medium text-white"
            >
              <LinkIcon size={14} />
              解析下载
            </button>
          </div>
        </div>

        {/* 筛选行：窄窗口下整组换行，不压缩组内文字 */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 whitespace-nowrap">
          <div className="relative w-[200px] xl:w-[260px]">
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索标题 / 作者 / 标签"
              className="h-8 w-full rounded-[6px] bg-[var(--surface-muted)] pl-8 pr-2.5 text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </div>
          <div className="relative" ref={authorWrapRef}>
            <button
              onClick={() => setAuthorOpen((open) => !open)}
              className={`flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 ${
                authorOpen ? 'border-[var(--accent)]' : 'border-[var(--border)]'
              } bg-[var(--surface)]`}
            >
              <UserRound size={14} className="text-[var(--text-secondary)]" />
              <span className="text-xs text-[var(--text-tertiary)]">作者</span>
              <span className="max-w-32 truncate text-[13px] font-medium text-[var(--text-primary)]">
                {authorName}
              </span>
              {authorOpen ? (
                <ChevronUp size={14} className="text-[var(--text-secondary)]" />
              ) : (
                <ChevronDown size={14} className="text-[var(--text-secondary)]" />
              )}
            </button>
            {authorOpen && (
              <div className="absolute left-0 top-9 z-20 w-[260px] rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[0_10px_30px_#0000001F,0_1px_3px_#0000000D]">
                <AuthorOptions
                  authors={authors}
                  creatorMap={creatorMap}
                  author={author}
                  onSelect={selectAuthor}
                >
                  <button
                    onClick={() => {
                      setAuthorAndUrl('')
                      setAuthorOpen(false)
                    }}
                    className={`flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] ${
                      !author
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-[var(--surface-muted)]">
                      <Users size={12} className="text-[var(--text-secondary)]" />
                    </span>
                    <span className={`flex-1 ${!author ? 'font-medium' : ''}`}>全部作者</span>
                    <span
                      className={`font-mono text-[11px] ${!author ? 'text-[var(--accent)]' : 'text-[var(--text-tertiary)]'}`}
                    >
                      {total.toLocaleString()}
                    </span>
                    <span className="grid h-3.5 w-3.5 shrink-0 place-items-center">
                      {!author && <Check size={14} />}
                    </span>
                  </button>
                </AuthorOptions>
                <div className="flex items-center justify-between border-t border-[var(--border)] px-2 pb-0.5 pt-1.5">
                  <span className="text-[11px] text-[var(--text-tertiary)]">
                    共 {creatorRecords.length} 位作者 · {hiddenCreators.length} 位已隐藏
                  </span>
                  <button
                    onClick={() => navigate('/creators')}
                    className="text-[11px] font-medium text-[var(--accent)]"
                  >
                    管理
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="h-5 w-px bg-[var(--border)]" />
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">内容分级</span>
            <div className="flex h-7 items-center gap-0.5 rounded-[6px] bg-[var(--surface-muted)] p-0.5">
              {Array.from({ length: 10 }, (_, index) => index + 1).map((level) => (
                <button
                  key={level}
                  onClick={() =>
                    setLevels((current) =>
                      current[0] === level && current[1] === level ? [0, 10] : [level, level]
                    )
                  }
                  className={`h-full w-6 rounded font-mono text-[11px] font-medium ${
                    level >= levels[0] && level <= levels[1]
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
            <span className="text-xs text-[var(--accent)]">
              {levels[0]}–{levels[1]}
            </span>
          </div>
          <div className="h-5 w-px bg-[var(--border)]" />
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">手动评级</span>
            <div className="flex h-7 items-center gap-0.5 rounded-[6px] bg-[var(--surface-muted)] p-0.5">
              {RATING_TIERS.map((tier) => {
                const active = ratingFilter === tier
                return (
                  <button
                    key={tier}
                    onClick={() => setRatingFilter((cur) => (cur === tier ? 'all' : tier))}
                    className={`h-full min-w-[24px] rounded px-1.5 font-mono text-[11px] font-semibold transition-colors ${
                      active
                        ? RATING_BADGE_CLASSES[tier].active
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {tier}
                  </button>
                )
              })}
              <button
                onClick={() => setRatingFilter((cur) => (cur === 'unrated' ? 'all' : 'unrated'))}
                className={`h-full rounded px-2 text-[11px] font-medium transition-colors ${
                  ratingFilter === 'unrated'
                    ? 'bg-[var(--text-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                未评
              </button>
            </div>
            <button
              onClick={() => setDirectRatingOnly((v) => !v)}
              title="开启后仅筛选作品自身单独打过分的精选视频，不含从创作者继承的评级"
              className={`h-7 rounded-[6px] border px-2 text-[11px] font-medium transition-colors ${
                directRatingOnly
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              仅单条精评
            </button>
          </div>
          <div className="h-5 w-px bg-[var(--border)]" />
          <div className="flex h-7 shrink-0 items-center gap-0.5 rounded-[6px] bg-[var(--surface-muted)] p-0.5">
            {(
              [
                { value: 'all', label: '全部类型' },
                { value: 'video', label: '视频' },
                { value: 'images', label: '图集' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMediaTypeFilter(opt.value)}
                className={`h-full rounded px-2 text-xs transition-colors ${
                  mediaTypeFilter === opt.value
                    ? 'bg-[var(--surface)] font-medium text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="h-5 w-px bg-[var(--border)]" />
          <button
            onClick={() => setAnalyzedOnly((v) => !v)}
            className="flex shrink-0 items-center gap-2"
            role="switch"
            aria-checked={analyzedOnly}
          >
            <span
              className={`flex h-[18px] w-8 items-center rounded-full p-0.5 transition-colors ${
                analyzedOnly ? 'justify-end bg-[var(--accent)]' : 'bg-[var(--border)]'
              }`}
            >
              <span className="h-3.5 w-3.5 rounded-full bg-white shadow-sm" />
            </span>
            <span className="text-[13px] text-[var(--text-primary)]">仅显示已分析</span>
          </button>
          <div className="flex-1" />
          {activeFilter && (
            <button
              onClick={clearFilters}
              className="flex h-7 items-center gap-1 rounded-[6px] px-2 text-xs font-medium text-[var(--accent)]"
            >
              <X size={13} />
              清除筛选
            </button>
          )}
        </div>

        {/* 标签行 */}
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Tags size={14} />
            标签筛选
          </span>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
            {visibleTags.map((item) => {
              const on = selectedTags.includes(item.tag)
              return (
                <button
                  key={item.tag}
                  onClick={() => toggleTag(item.tag)}
                  className={`flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs ${
                    on
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]'
                  }`}
                >
                  {on && <Check size={12} />}
                  {item.tag}
                  <span
                    className={`text-[10px] ${on ? 'text-[var(--accent)]' : 'text-[var(--text-tertiary)]'}`}
                  >
                    {item.count}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="relative w-[150px]">
            <Search
              size={13}
              className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <input
              value={tagSearch}
              onChange={(event) => setTagSearch(event.target.value)}
              placeholder="搜索标签…"
              className="h-7 w-full rounded-[6px] bg-[var(--surface-muted)] pl-7 pr-2 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </div>
          {tags.length > 12 && (
            <button
              onClick={() => setShowAllTags((show) => !show)}
              className="flex h-6 shrink-0 items-center gap-0.5 px-1 text-xs font-medium text-[var(--text-secondary)]"
            >
              {showAllTags ? '收起' : `展开 (${tags.length})`}
              <ChevronDown
                size={13}
                className={showAllTags ? 'rotate-180 transition-transform' : 'transition-transform'}
              />
            </button>
          )}
          {selectedTags.length > 0 && (
            <>
              <div className="h-4 w-px bg-[var(--border)]" />
              <button
                onClick={() => setSelectedTags([])}
                className="shrink-0 text-xs font-medium text-[var(--accent)]"
              >
                清除 ({selectedTags.length})
              </button>
            </>
          )}
        </div>
      </div>

      {/* SubBar：隐藏提示 + 排序 */}
      <div className="flex shrink-0 items-center gap-2 px-6 pb-2.5 pt-3">
        {hiddenCreators.length > 0 && (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--text-tertiary)]">
            <EyeOff size={13} className="shrink-0" />
            <span className="truncate">
              已隐藏 {hiddenCreators.length}{' '}
              位创作者的作品（在创作者设置里关闭了「在视频浏览中显示」）
            </span>
            <span>·</span>
            <button
              onClick={() => navigate('/creators')}
              className="shrink-0 font-medium text-[var(--accent)]"
            >
              管理
            </button>
          </span>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => {
            setHoverPreviewEnabled((prev) => {
              const next = !prev
              localStorage.setItem('hover_preview_enabled', next ? '1' : '0')
              return next
            })
          }}
          className={`flex h-7 shrink-0 items-center gap-1 rounded-[6px] border px-2 text-xs transition-colors ${
            hoverPreviewEnabled
              ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
          title="鼠标悬停视频卡片 0.5 秒自动静音预览，横向移动可快速扫帧"
        >
          <Eye size={12} />
          悬停预览
        </button>
        <span className="shrink-0 whitespace-nowrap text-xs text-[var(--text-tertiary)]">排序</span>
        <div className="flex h-7 shrink-0 items-center gap-0.5 whitespace-nowrap rounded-[6px] bg-[var(--surface-muted)] p-0.5">
          {sortOptions.map((item) => (
            <button
              key={item.field}
              onClick={() =>
                setSort((current) =>
                  item.field === 'random'
                    ? {
                        field: 'random',
                        order: 'DESC',
                        seed: current.field === 'random' ? randomSeed() : (current.seed ?? randomSeed())
                      }
                    : { field: item.field, order: current.order }
                )
              }
              className={`flex h-full items-center gap-1 rounded px-2.5 text-xs ${
                sort.field === item.field
                  ? 'bg-[var(--surface)] font-medium text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {item.field === 'random' && <Shuffle size={12} />}
              {item.label}
            </button>
          ))}
        </div>
        {sort.field === 'random' ? (
          <button
            type="button"
            onClick={() => setSort({ field: 'random', order: 'DESC', seed: randomSeed() })}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 text-xs font-medium text-[var(--accent)] hover:opacity-90"
          >
            <Shuffle size={12} />
            换一批
          </button>
        ) : (
          <div className="flex h-7 shrink-0 items-center gap-0.5 whitespace-nowrap rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-0.5">
            <button
              onClick={() => setSort((current) => ({ ...current, order: 'ASC' }))}
              className={`flex h-full items-center gap-1 rounded px-2 text-xs ${
                sort.order === 'ASC'
                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <ArrowUpNarrowWide size={13} />
              升序
            </button>
            <button
              onClick={() => setSort((current) => ({ ...current, order: 'DESC' }))}
              className={`flex h-full items-center gap-1 rounded px-2 text-xs ${
                sort.order === 'DESC'
                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <ArrowDownWideNarrow size={13} />
              降序
            </button>
          </div>
        )}
      </div>

      {/* 卡片网格 */}
      <main
        ref={mainScrollRef}
        onMouseDown={handleGridMouseDown}
        className={`relative min-h-0 flex-1 overflow-y-auto px-6 pt-1 ${
          marqueeRect ? 'select-none' : ''
        }`}
      >
        {loading && posts.length === 0 ? (
          <div className="grid h-full place-items-center text-sm text-[var(--text-tertiary)]">
            加载中…
          </div>
        ) : posts.length === 0 ? (
          <div className="grid h-full min-h-80 place-items-center text-center">
            <div>
              <Video className="mx-auto mb-3 text-[var(--text-tertiary)]" size={40} />
              <p className="text-sm text-[var(--text-secondary)]">暂无视频</p>
              <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                下载的视频会显示在这里，供你浏览和播放
              </p>
              <button
                className="mt-4 h-8 rounded-[6px] bg-[var(--text-primary)] px-4 text-[13px] font-medium text-white"
                onClick={() => setDownloadOpen(true)}
              >
                解析下载
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(134px,1fr))] gap-x-[18px] gap-y-[18px]">
            {posts.map((post) => (
              <BrowseCard
                key={post.id}
                post={post}
                cover={covers[post.aweme_id]}
                refreshKey={postRefreshMap[post.id] ?? 0}
                isMultiSelected={selectedIds.has(post.id)}
                multiSelectMode={selectedIds.size > 0}
                hoverPreviewEnabled={hoverPreviewEnabled}
                onCardClick={handleCardClick}
                onOpen={openPost}
                onSelect={setSelected}
                onAnnotate={() => navigate(`/tags/video/${post.id}`)}
                onAddToPlaylist={(p) =>
                  setPlaylistTargets({
                    items: [{ itemType: 'post', itemId: p.id }],
                    title: p.caption || p.desc || '无标题'
                  })
                }
                onCreator={() => navigate(`/creators?user=${encodeURIComponent(post.sec_uid)}`)}
                onRate={handleSetPostRating}
                onDelete={setDeleteTarget}
              />
            ))}
          </div>
        )}
        <div ref={gridRef} className="h-8 text-center text-[10px] text-[var(--text-tertiary)]">
          {loadingMore ? '加载中…' : !hasMore && posts.length > 0 ? '已加载全部作品' : ''}
        </div>
      </main>

      {marqueeRect && (
        <div
          className="pointer-events-none fixed z-40 rounded border border-[#0A84FF] bg-[#0A84FF]/15"
          style={{
            left: marqueeRect.left,
            top: marqueeRect.top,
            width: marqueeRect.width,
            height: marqueeRect.height
          }}
        />
      )}

      {/* 多选批量评级条 */}
      {selectedIds.size > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#0A84FF]/25 bg-[#F0F7FF] px-6 py-2.5">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="font-semibold text-[#0A84FF]">已选 {selectedIds.size} 个作品</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(posts.map((p) => p.id)))}
              className="rounded-md border border-[#0A84FF]/30 bg-white px-2 py-1 text-[11px] font-medium text-[#1D1D1F] hover:bg-[#E8F0FE]"
            >
              全选已加载 ({posts.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-md border border-[var(--border)] bg-white px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
            >
              取消选择 (Esc)
            </button>
            <span className="hidden text-[11px] text-[var(--text-tertiary)] lg:inline">
              按住 Ctrl/Shift 拖拽可追加框选
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">批量评级：</span>
            {RATING_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                disabled={batchRatingBusy}
                onClick={() => void handleBatchRate(tier)}
                className={`h-7 min-w-8 rounded-md border px-2.5 text-xs font-bold transition hover:opacity-90 disabled:opacity-50 ${RATING_BADGE_CLASSES[tier].badge}`}
              >
                {tier}
              </button>
            ))}
            <button
              type="button"
              disabled={batchRatingBusy}
              onClick={() => void handleBatchRate('')}
              className="h-7 rounded-md border border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
            >
              清除评级
            </button>
            <span className="mx-1 h-4 w-px bg-[var(--border)]" />
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setPlaylistTargets({
                  items: Array.from(selectedIds).map((id) => ({ itemType: 'post', itemId: id }))
                })
              }
              className="h-7 gap-1 border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <ListPlus size={12} />
              加入播单
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setBatchTagInput('')
                setBatchTagOpen(true)
              }}
              className="h-7 gap-1 border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <Tag size={12} />
              加标签
            </Button>
            <Button
              size="sm"
              disabled={batchAnalyzing}
              onClick={() => void handleBatchAnalyze()}
              className="h-7 gap-1 bg-[var(--accent)] px-2.5 text-xs text-white hover:opacity-90"
            >
              <Sparkles size={12} />
              {batchAnalyzing ? '提交中…' : 'AI 分析'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setBatchDeleteOpen(true)}
              className="h-7 gap-1 border-[var(--danger)]/40 bg-white px-2.5 text-xs text-[var(--danger)] hover:bg-[var(--danger-soft)]"
            >
              <Trash2 size={12} />
              批量删除
            </Button>
          </div>
        </div>
      )}

      {/* Footer：加载进度 + 快捷键 */}
      <footer className="flex shrink-0 items-center gap-2.5 border-t border-[var(--border)] bg-[var(--surface)] px-6 py-2.5">
        <span className="flex items-center gap-1.5 text-xs">
          <span className="text-[var(--text-secondary)]">已加载</span>
          <span className="font-mono text-xs font-medium text-[var(--text-primary)]">
            {posts.length} / {total.toLocaleString()}
          </span>
        </span>
        <div className="h-1 w-[120px] overflow-hidden rounded-sm bg-[var(--surface-muted)]">
          <div
            className="h-full rounded-sm bg-[var(--accent)]"
            style={{
              width: `${total ? Math.min((posts.length / total) * 100, 100) : 0}%`
            }}
          />
        </div>
        <span className="text-xs text-[var(--text-tertiary)]">向下滚动自动加载更多</span>
        <div className="flex-1" />
        <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-tertiary)]">
          <span>拖拽框选批量评级</span>
          <span className="mx-0.5">·</span>
          <kbd className="flex h-[18px] items-center rounded border border-[var(--border)] px-[5px] text-[10px] text-[var(--text-secondary)]">
            Space
          </kbd>
          播放
          <kbd className="ml-1 flex h-[18px] items-center rounded border border-[var(--border)] px-[5px] text-[10px] text-[var(--text-secondary)]">
            →
          </kbd>
          下一个
        </span>
      </footer>
      <MediaViewer
        post={selected}
        open={viewerOpen}
        onOpenChange={setViewerOpen}
        allPosts={posts}
        totalCount={total}
        hasMore={hasMore}
        onLoadMore={() => {
          if (!loadingMore && !loading && hasMore) void loadPosts(page + 1, true)
        }}
        onSelectPost={setSelected}
        onAnnotate={(postId) => navigate(`/tags/video/${postId}`)}
        onViewCreator={(secUid) => navigate(`/creators?user=${encodeURIComponent(secUid)}`)}
        onPostDeleted={removePostFromState}
        onPostUpdated={(post) => void handlePostUpdated(post)}
        onPostRated={(postId, rating) => {
          setPosts((current) =>
            current.map((item) => (item.id === postId ? { ...item, rating } : item))
          )
          setSelected((current) =>
            current && current.id === postId ? { ...current, rating } : current
          )
        }}
      />
      <Dialog
        open={batchTagOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !batchTagBusy) setBatchTagOpen(false)
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>为 {selectedIds.size} 个作品批量添加标签</DialogTitle>
            <DialogDescription>多个标签用空格或逗号分隔，将追加到原有手动标签中。</DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5 py-1">
            <Input
              autoFocus
              value={batchTagInput}
              disabled={batchTagBusy}
              onChange={(e) => setBatchTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleConfirmBatchAddTags()
                }
              }}
              placeholder="例如：精选 舞蹈 收藏"
            />
            {tags.length > 0 && (
              <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                {tags.slice(0, 18).map((item) => (
                  <button
                    key={item.tag}
                    type="button"
                    onClick={() =>
                      setBatchTagInput((prev) =>
                        prev.trim() ? `${prev.trim()} ${item.tag}` : item.tag
                      )
                    }
                    className="rounded bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    + {item.tag}
                  </button>
                ))}
              </div>
            )}
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" disabled={batchTagBusy} onClick={() => setBatchTagOpen(false)}>
              取消
            </Button>
            <Button
              disabled={batchTagBusy || !batchTagInput.trim()}
              onClick={() => void handleConfirmBatchAddTags()}
              className="bg-[var(--accent)] text-white hover:opacity-90"
            >
              {batchTagBusy ? '保存中…' : '确认添加'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={batchDeleteOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !batchDeleting) setBatchDeleteOpen(false)
        }}
      >
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>批量删除作品</DialogTitle>
            <DialogDescription>
              确认永久删除选中的 {selectedIds.size} 个作品吗？该操作会同时删除数据库记录与本地文件，无法撤销。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              variant="outline"
              disabled={batchDeleting}
              onClick={() => setBatchDeleteOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={batchDeleting}
              onClick={() => void handleConfirmBatchDelete()}
            >
              {batchDeleting ? '删除中…' : `确认删除 (${selectedIds.size})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deletingPost) setDeleteTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>删除作品</DialogTitle>
            <DialogDescription>
              确认删除「{deleteTarget?.caption || deleteTarget?.desc || '无标题'}
              」吗？该操作会同时删除数据库记录与本地文件，无法撤销。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              variant="outline"
              disabled={deletingPost}
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={deletingPost}
              onClick={() => void handleConfirmDeletePost()}
            >
              {deletingPost ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <VideoDownloadDialog open={downloadOpen} onOpenChange={setDownloadOpen} />
      <AddToPlaylistDialog
        open={Boolean(playlistTargets)}
        onOpenChange={(open) => {
          if (!open) setPlaylistTargets(null)
        }}
        items={playlistTargets?.items ?? []}
        title={playlistTargets?.title}
      />
    </div>
  )
}

function BrowseCard({
  post,
  cover,
  refreshKey,
  isMultiSelected,
  multiSelectMode,
  hoverPreviewEnabled,
  onCardClick,
  onOpen,
  onSelect,
  onAnnotate,
  onAddToPlaylist,
  onCreator,
  onRate,
  onDelete
}: {
  post: DbPost
  cover?: string
  refreshKey: number
  isMultiSelected: boolean
  multiSelectMode: boolean
  hoverPreviewEnabled: boolean
  onCardClick: (post: DbPost, event: React.MouseEvent) => void
  onOpen: (post: DbPost) => void
  onSelect: (post: DbPost) => void
  onAnnotate: () => void
  onAddToPlaylist: (post: DbPost) => void
  onCreator: () => void
  onRate: (postId: number, rating: ManualRating) => void
  onDelete: (post: DbPost) => void
}): React.JSX.Element {
  const tags = getMergedTags(post)
  const isAlbum = post.aweme_type === 68
  const level = post.analysis_content_level
  const [imageCount, setImageCount] = useState<number | null>(null)
  useEffect(() => {
    if (!isAlbum) return
    let alive = true
    window.api.post
      .getMediaFiles(post.sec_uid, post.folder_name, post.aweme_type)
      .then((media) => {
        if (alive) setImageCount(media?.images?.length ?? null)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [isAlbum, post.sec_uid, post.folder_name, post.aweme_type, refreshKey])
  const pill =
    level == null
      ? null
      : level >= 8
        ? 'bg-[var(--success-soft)] text-[var(--success)]'
        : level >= 5
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'bg-[var(--surface-muted)] text-[var(--text-secondary)]'
  const redownload = async (): Promise<void> => {
    try {
      await window.api.post.redownload(post.aweme_id)
      toast.success('已标记重新下载')
    } catch (error) {
      toast.error(`重新下载失败：${(error as Error).message}`)
    }
  }
  const cardRef = useRef<HTMLButtonElement>(null)
  const openMenuAt = (event: React.MouseEvent): void => {
    event.stopPropagation()
    event.preventDefault()
    cardRef.current?.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: event.clientX,
        clientY: event.clientY
      })
    )
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          ref={cardRef}
          data-post-id={post.id}
          onClick={(event) => onCardClick(post, event)}
          onContextMenu={() => onSelect(post)}
          className={`group flex min-w-0 flex-col gap-2 rounded-lg p-0.5 text-left outline-none data-[state=open]:ring-2 data-[state=open]:ring-[var(--accent)] ${
            isMultiSelected ? 'ring-2 ring-[#0A84FF] bg-[#0A84FF]/8' : ''
          }`}
        >
          <HoverVideoPreview
            resolveSrc={
              !isAlbum
                ? async () => {
                    const media = await window.api.post.getMediaFiles(
                      post.sec_uid,
                      post.folder_name,
                      post.aweme_type
                    )
                    return media?.type === 'video' && media.video ? toMediaSrc(media.video) : null
                  }
                : undefined
            }
            poster={cover}
            enabled={hoverPreviewEnabled && !isAlbum && !multiSelectMode}
            className="relative aspect-[9/16] overflow-hidden rounded-lg bg-[#2A2A2E]"
          >
            {cover ? (
              <img
                src={cover}
                alt=""
                loading="lazy"
                draggable={false}
                className="h-full w-full object-cover select-none"
              />
            ) : (
              <div className="grid h-full place-items-center text-[#6E6E73]">
                {isAlbum ? <Images size={32} /> : <Video size={32} />}
              </div>
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[4] h-20 bg-gradient-to-t from-black/55 to-transparent" />
            <span className="pointer-events-none absolute left-1.5 top-1.5 z-[5] flex h-5 items-center gap-1 rounded-[5px] bg-black/35 px-1.5 text-[11px] font-medium text-white backdrop-blur-sm">
              {isAlbum ? <Images size={11} /> : <Play size={11} />}
              {isAlbum ? '图集' : '视频'}
              {isAlbum && imageCount !== null && (
                <span className="font-mono text-white/80">{imageCount}</span>
              )}
            </span>
            {isAlbum && imageCount !== null && imageCount > 1 && (
              <span className="pointer-events-none absolute bottom-1.5 left-2 z-[5] flex items-center gap-[3px]">
                {Array.from({ length: Math.min(imageCount, 5) }).map((_, dot) => (
                  <i
                    key={dot}
                    className={`h-1 w-1 rounded-full ${dot === 0 ? 'bg-white' : 'bg-white/45'}`}
                  />
                ))}
              </span>
            )}
            {!isAlbum && post.duration ? (
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-[5] font-mono text-[11px] font-medium text-white">
                {Math.floor(post.duration / 60)}:
                {String(Math.floor(post.duration % 60)).padStart(2, '0')}
              </span>
            ) : null}

            {!multiSelectMode && !hoverPreviewEnabled && (
              <span className="pointer-events-none absolute inset-0 z-[5] grid place-items-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-white/90 text-[var(--text-primary)]">
                  <Play size={20} className="ml-0.5" />
                </span>
              </span>
            )}
            {isMultiSelected ? (
              <span className="pointer-events-none absolute right-1.5 top-1.5 z-[5] grid h-6 w-6 place-items-center rounded-full bg-[#0A84FF] text-white shadow">
                <Check size={13} strokeWidth={2.5} />
              </span>
            ) : multiSelectMode ? (
              <span className="pointer-events-none absolute right-1.5 top-1.5 z-[5] h-6 w-6 rounded-full border-2 border-white/85 bg-black/25 backdrop-blur-sm" />
            ) : (
              <span
                role="button"
                aria-label="更多操作"
                data-no-marquee
                onClick={openMenuAt}
                className="absolute right-1.5 top-1.5 z-[6] hidden h-6 w-6 place-items-center rounded-[5px] bg-black/35 text-white backdrop-blur-sm hover:bg-black/55 group-hover:grid"
              >
                <Ellipsis size={13} />
              </span>
            )}
          </HoverVideoPreview>
          <div className="flex min-w-0 flex-col gap-1">
            <p
              className={`h-[18px] truncate text-xs font-medium leading-[18px] ${
                post.caption || post.desc
                  ? 'text-[var(--text-primary)]'
                  : 'font-normal text-[var(--text-tertiary)]'
              }`}
            >
              {post.caption || post.desc || '无标题'}
            </p>
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-secondary)]">
                @{post.nickname || post.sec_uid}
              </span>
              <RatingBadge
                rating={post.rating || post.author_rating}
                inherited={!post.rating && Boolean(post.author_rating)}
                size="xs"
              />
              {pill && (
                <span
                  className={`flex h-4 shrink-0 items-center gap-0.5 rounded px-1 text-[10px] font-semibold ${pill}`}
                >
                  <svg
                    width="9"
                    height="9"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                  </svg>
                  {level}
                </span>
              )}
            </div>
            {tags.length > 0 && (
              <div className="flex gap-1 overflow-hidden">
                {tags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="h-[18px] max-w-full truncate rounded bg-[var(--surface-muted)] px-[5px] text-[11px] leading-[18px] text-[var(--text-secondary)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-60 rounded-[10px] border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[0_10px_30px_#0000001F,0_1px_3px_#0000000D]">
        <div className="flex items-center gap-2 px-1.5 pb-1.5 pt-1">
          {cover ? (
            <img src={cover} alt="" className="h-10 w-7 rounded-[4px] object-cover" />
          ) : (
            <span className="grid h-10 w-7 place-items-center rounded-[4px] bg-[#2A2A2E] text-[#6E6E73]">
              {isAlbum ? <Images size={12} /> : <Video size={12} />}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium leading-[18px] text-[var(--text-primary)]">
              {post.caption || post.desc || '无标题'}
            </p>
            <p className="truncate text-[11px] leading-4 text-[var(--text-tertiary)]">
              {isAlbum ? '图集' : '视频'}
              {!isAlbum && post.duration
                ? ` · ${Math.floor(post.duration / 60)}:${String(Math.floor(post.duration % 60)).padStart(2, '0')}`
                : ''}
              {' · @'}
              {post.nickname || post.sec_uid}
            </p>
          </div>
        </div>
        <ContextMenuItem
          onClick={() => onOpen(post)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--accent)] focus:text-white"
        >
          <Play size={13} className="mr-2" />
          播放
          <ContextMenuShortcut className="font-mono text-[10px]">Space</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onAddToPlaylist(post)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <ListPlus size={13} className="mr-2" />
          加入跨库播单…
        </ContextMenuItem>
        <ContextMenuItem
          onClick={onAnnotate}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <Tag size={13} className="mr-2" />
          添加标签…
          <ContextMenuShortcut className="font-mono text-[10px]">T</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onAddToPlaylist(post)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <ListPlus size={13} className="mr-2" />
          加入跨库播单…
        </ContextMenuItem>
        <ContextMenuItem
          onClick={onAnnotate}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <SquarePen size={13} className="mr-2" />
          在内容库中编辑标签
          <ContextMenuShortcut className="font-mono text-[10px]">⌘E</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator className="bg-[var(--border)]" />
        <div className="px-2 py-1.5" onClick={(event) => event.stopPropagation()}>
          <p className="mb-1 text-[11px] text-[var(--text-tertiary)]">
            手动评级
            {!post.rating && post.author_rating
              ? `（当前继承创作者 ${post.author_rating} 级）`
              : ''}
          </p>
          <RatingPicker
            value={post.rating}
            onChange={(rating) => onRate(post.id, rating)}
          />
        </div>
        <ContextMenuSeparator className="bg-[var(--border)]" />
        <ContextMenuItem
          onClick={onCreator}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <UserRound size={13} className="mr-2" />
          该作者的全部作品
          <ContextMenuShortcut className="font-mono text-[10px]">⌘A</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => window.api.post.openFolder(post.sec_uid, post.folder_name)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <FolderOpen size={13} className="mr-2" />
          在文件管理器中打开
          <ContextMenuShortcut className="font-mono text-[10px]">⌘R</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator className="bg-[var(--border)]" />
        <ContextMenuItem
          onClick={() => void redownload()}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <RotateCw size={13} className="mr-2" />
          重新下载
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onDelete(post)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--danger)] focus:bg-[var(--danger-soft)] focus:text-[var(--danger)]"
        >
          <Trash2 size={13} className="mr-2" />
          删除作品
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

// 作者可能上千：搜索词放在这里，打字不重渲染整页；列表只渲染可视区附近的行
const authorRowHeight = 32
const authorListHeight = 224
const authorOverscan = 5

function AuthorOptions({
  authors,
  creatorMap,
  author,
  onSelect,
  children
}: {
  authors: PostAuthor[]
  creatorMap: Map<string, DbUser>
  author: string
  onSelect: (secUid: string) => void
  children: React.ReactNode
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [scrollTop, setScrollTop] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return authors
    return authors.filter((item) => {
      if (item.nickname.toLowerCase().includes(keyword)) return true
      const creator = creatorMap.get(item.sec_uid)
      return Boolean(creator?.remark?.toLowerCase().includes(keyword))
    })
  }, [authors, creatorMap, search])
  const start = Math.max(0, Math.floor(scrollTop / authorRowHeight) - authorOverscan)
  const end = Math.min(
    filtered.length,
    Math.ceil((scrollTop + authorListHeight) / authorRowHeight) + authorOverscan
  )

  return (
    <>
      <div className="px-0.5 pb-1.5 pt-0.5">
        <div className="relative">
          <Search
            size={13}
            className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
          />
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              // 结果变少后旧的滚动位置会落在列表外，回到顶部
              listRef.current?.scrollTo({ top: 0 })
              setScrollTop(0)
            }}
            placeholder="搜索作者…"
            className="h-7 w-full rounded-[6px] bg-[var(--surface-muted)] pl-7 pr-2 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
      </div>
      {children}
      <div className="my-1 h-px bg-[var(--border)]" />
      <div
        ref={listRef}
        className="overflow-y-auto"
        style={{ maxHeight: authorListHeight }}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div className="relative" style={{ height: filtered.length * authorRowHeight }}>
          {filtered.slice(start, end).map((item, index) => {
            const creator = creatorMap.get(item.sec_uid)
            const active = author === item.sec_uid
            return (
              <button
                key={item.sec_uid}
                onClick={() => onSelect(active ? '' : item.sec_uid)}
                style={{ top: (start + index) * authorRowHeight }}
                className={`absolute left-0 flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                {creator?.avatar_path ? (
                  <img
                    src={toMediaSrc(creator.avatar_path)}
                    className="h-5 w-5 rounded-full object-cover"
                  />
                ) : (
                  <span className="h-5 w-5 rounded-full bg-[var(--accent-soft)]" />
                )}
                <span className="flex-1 truncate">{item.nickname}</span>
                <RatingBadge rating={creator?.rating} size="xs" />
                <span className="font-mono text-[11px] text-[var(--text-tertiary)]">
                  {creator?.downloaded_count ?? ''}
                </span>
                <span className="grid h-3.5 w-3.5 shrink-0 place-items-center">
                  {active && <Check size={14} />}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}
