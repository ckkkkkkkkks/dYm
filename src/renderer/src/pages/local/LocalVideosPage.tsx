import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  ExternalLink,
  FileVideo,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  Loader2,
  Maximize,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Repeat,
  RotateCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { RatingBadge, RatingPicker } from '@/components/common/RatingBadge'
import { formatBytes, formatMillisTime } from '@/lib/format'
import { toMediaSrc } from '@/lib/utils'
import {
  buildFolderTree,
  findFolderTrail,
  type FolderSortMode,
  type FolderTreeNode
} from './folder-tree'
import { ANALYSIS_STAGE_LABELS, type AnalysisStage } from '@shared/analysis'
import {
  RATING_BADGE_CLASSES,
  RATING_TIERS,
  normalizeRating,
  type ManualRating,
  type RatingFilter
} from '@shared/rating'
import type { LocalVideoItem } from '@shared/local-videos'

type AnalysisFilter = 'all' | 'done' | 'idle' | 'failed'

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]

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

function folderBasename(folder: string): string {
  if (!folder) return ''
  const parts = folder.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || folder
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || !!el?.isContentEditable
}

export default function LocalVideosPage(): React.JSX.Element {
  const [videos, setVideos] = useState<LocalVideoItem[]>([])
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [moving, setMoving] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [search, setSearch] = useState('')
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all')
  const [analysisFilter, setAnalysisFilter] = useState<AnalysisFilter>('all')
  const [selectedFolder, setSelectedFolder] = useState<string>('')
  const [folderViewMode, setFolderViewMode] = useState<'folders' | 'flat'>('folders')
  const [folderSortMode, setFolderSortMode] = useState<FolderSortMode>(() => {
    const saved = localStorage.getItem('local_videos_folder_sort')
    return saved === 'count_desc' || saved === 'count_asc' ? saved : 'name'
  })
  const [showFolderSidebar, setShowFolderSidebar] = useState(true)
  const [expandedTreePaths, setExpandedTreePaths] = useState<Set<string>>(new Set())
  const [stageMap, setStageMap] = useState<Record<number, string>>({})
  const [metaPending, setMetaPending] = useState(0)
  const [activeVideoId, setActiveVideoId] = useState<number | null>(null)

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [lastClickedId, setLastClickedId] = useState<number | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const [removeTargets, setRemoveTargets] = useState<number[] | null>(null)
  const [deleteDiskFiles, setDeleteDiskFiles] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [renameTarget, setRenameTarget] = useState<
    | { kind: 'video'; id: number; currentName: string }
    | { kind: 'folder'; path: string; currentName: string }
    | null
  >(null)
  const [renameInput, setRenameInput] = useState('')
  const [renaming, setRenaming] = useState(false)

  const mainScrollRef = useRef<HTMLElement>(null)
  const justDraggedRef = useRef(false)
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const dragStateRef = useRef<{
    startClientX: number
    startClientY: number
    startScrollTop: number
    additive: boolean
    baseSelection: Set<number>
    active: boolean
  } | null>(null)

  const loadVideos = useCallback(async (silent = false): Promise<void> => {
    if (!silent) setLoading(true)
    try {
      const list = await window.api.localVideos.list()
      setVideos(list)
    } catch (error) {
      toast.error(`加载本地视频失败：${(error as Error).message}`)
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadVideos()
    const unsubscribe = window.api.localVideos.onProgress((event) => {
      if (event.metaUpdated) {
        setMetaPending(event.metaPending ?? 0)
        if (event.item) {
          const updated = event.item
          setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
        }
        return
      }
      if (event.status === 'analyzing') {
        const label = event.stage ? ANALYSIS_STAGE_LABELS[event.stage as AnalysisStage] : '分析中'
        const text = event.detail ? `${label} · ${event.detail}` : label
        setStageMap((prev) => ({ ...prev, [event.id]: text }))
        setVideos((prev) =>
          prev.map((v) =>
            v.id === event.id ? { ...v, analysis_status: 'analyzing', analysis_error: null } : v
          )
        )
      } else {
        setStageMap((prev) => {
          if (!(event.id in prev)) return prev
          const next = { ...prev }
          delete next[event.id]
          return next
        })
        void loadVideos(true)
      }
    })
    return () => unsubscribe()
  }, [loadVideos])

  const hasActiveFilter = Boolean(
    search.trim() || ratingFilter !== 'all' || analysisFilter !== 'all'
  )

  const matchesNonFolderFilters = useCallback(
    (v: LocalVideoItem): boolean => {
      if (ratingFilter === 'unrated' && v.rating) return false
      if (ratingFilter !== 'all' && ratingFilter !== 'unrated' && v.rating !== ratingFilter) {
        return false
      }
      if (analysisFilter === 'done' && v.analysis_status !== 'done') return false
      if (
        analysisFilter === 'idle' &&
        v.analysis_status !== 'idle' &&
        v.analysis_status !== 'analyzing'
      ) {
        return false
      }
      if (analysisFilter === 'failed' && v.analysis_status !== 'failed') return false
      const q = search.trim().toLowerCase()
      if (q) {
        const haystack = [
          v.title,
          v.folder,
          v.analysis_summary || '',
          v.analysis_category || '',
          v.analysis_scene || '',
          v.analysis_tags.join(' ')
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    },
    [search, ratingFilter, analysisFilter]
  )

  const folderTree = useMemo(
    () => buildFolderTree(videos, folderSortMode),
    [videos, folderSortMode]
  )

  const handleChangeFolderSort = (mode: FolderSortMode): void => {
    setFolderSortMode(mode)
    localStorage.setItem('local_videos_folder_sort', mode)
  }

  const folderTrail = useMemo(() => {
    if (!selectedFolder) return []
    return findFolderTrail(folderTree.roots, selectedFolder) ?? []
  }, [folderTree.roots, selectedFolder])

  const currentFolderNode = folderTrail.length > 0 ? folderTrail[folderTrail.length - 1] : null

  useEffect(() => {
    if (selectedFolder && !currentFolderNode) {
      setSelectedFolder('')
    }
  }, [selectedFolder, currentFolderNode])

  const enterFolder = useCallback(
    (path: string): void => {
      setSelectedFolder(path)
      setSelectedIds(new Set())
      setLastClickedId(null)
      if (path) {
        const trail = findFolderTrail(folderTree.roots, path)
        if (trail && trail.length > 0) {
          setExpandedTreePaths((prev) => {
            const next = new Set(prev)
            trail.forEach((n) => next.add(n.path))
            return next
          })
        }
      }
    },
    [folderTree.roots]
  )

  const toggleTreeExpanded = useCallback((path: string): void => {
    setExpandedTreePaths((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  const scopedVideos = useMemo(() => {
    const base = currentFolderNode ? currentFolderNode.allVideos : videos
    return base.filter(matchesNonFolderFilters)
  }, [currentFolderNode, videos, matchesNonFolderFilters])

  const currentSubFolders = useMemo(
    () => (currentFolderNode ? currentFolderNode.children : folderTree.roots),
    [currentFolderNode, folderTree.roots]
  )

  const currentDirectVideos = useMemo(() => {
    const direct = currentFolderNode ? currentFolderNode.directVideos : folderTree.looseVideos
    return direct.filter(matchesNonFolderFilters)
  }, [currentFolderNode, folderTree.looseVideos, matchesNonFolderFilters])

  // 是否以「文件夹收纳卡片」形态渲染（有筛选/搜索或切到平铺视图时直接平铺匹配视频）
  const showFolderCards =
    folderViewMode === 'folders' && !hasActiveFilter && currentSubFolders.length > 0

  // 当前界面可见的视频列表（用于播放器 ←/→ 切换、全选当前、Shift 区间连选）
  const filteredVideos = showFolderCards ? currentDirectVideos : scopedVideos

  const analyzingCount = useMemo(
    () => videos.filter((v) => v.analysis_status === 'analyzing').length,
    [videos]
  )
  const analyzedCount = useMemo(
    () => videos.filter((v) => v.analysis_status === 'done').length,
    [videos]
  )
  const unanalyzedIds = useMemo(
    () =>
      videos
        .filter((v) => v.analysis_status === 'idle' || v.analysis_status === 'failed')
        .map((v) => v.id),
    [videos]
  )
  const missingIds = useMemo(() => videos.filter((v) => v.file_missing).map((v) => v.id), [videos])

  const activeVideo = useMemo(
    () => (activeVideoId !== null ? (videos.find((v) => v.id === activeVideoId) ?? null) : null),
    [videos, activeVideoId]
  )

  // Esc 取消多选
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && activeVideoId === null && selectedIds.size > 0) {
        event.preventDefault()
        setSelectedIds(new Set())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeVideoId, selectedIds.size])

  // 拖拽框选
  useEffect(() => {
    const onMouseMove = (event: MouseEvent): void => {
      const state = dragStateRef.current
      const main = mainScrollRef.current
      if (!state || !main) return

      const adjustedStartY = state.startClientY - (main.scrollTop - state.startScrollTop)
      const dx = event.clientX - state.startClientX
      const dy = event.clientY - adjustedStartY
      if (!state.active) {
        if (Math.hypot(dx, dy) < 8) return
        state.active = true
        justDraggedRef.current = true
      }

      const bounds = main.getBoundingClientRect()
      const edge = 40
      if (event.clientY < bounds.top + edge) {
        main.scrollTop = Math.max(0, main.scrollTop - 16)
      } else if (event.clientY > bounds.bottom - edge) {
        main.scrollTop = Math.min(main.scrollHeight, main.scrollTop + 16)
      }

      const rawLeft = Math.min(state.startClientX, event.clientX)
      const rawRight = Math.max(state.startClientX, event.clientX)
      const rawTop = Math.min(adjustedStartY, event.clientY)
      const rawBottom = Math.max(adjustedStartY, event.clientY)

      setMarqueeRect({
        left: Math.max(bounds.left, rawLeft),
        top: Math.max(bounds.top, rawTop),
        width: Math.max(0, Math.min(bounds.right, rawRight) - Math.max(bounds.left, rawLeft)),
        height: Math.max(0, Math.min(bounds.bottom, rawBottom) - Math.max(bounds.top, rawTop))
      })

      const next = state.additive ? new Set(state.baseSelection) : new Set<number>()
      main.querySelectorAll<HTMLElement>('[data-local-video-id]').forEach((card) => {
        const rect = card.getBoundingClientRect()
        if (
          rect.right >= rawLeft &&
          rect.left <= rawRight &&
          rect.bottom >= rawTop &&
          rect.top <= rawBottom
        ) {
          const id = Number(card.dataset.localVideoId)
          if (Number.isFinite(id)) next.add(id)
        }
      })
      setSelectedIds(next)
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

  const formatImportToast = (res: {
    imported: number
    moved: number
    skipped: number
  }): string => {
    const parts: string[] = []
    if (res.imported > 0) parts.push(`新增 ${res.imported} 个`)
    if (res.moved > 0) parts.push(`无损迁移 ${res.moved} 个`)
    if (res.skipped > 0) parts.push(`跳过已存在 ${res.skipped} 个`)
    return parts.length > 0 ? `处理完成：${parts.join('，')}` : '没有新增或迁移的视频'
  }

  const handleImportFiles = async (): Promise<void> => {
    setImporting(true)
    try {
      const res = await window.api.localVideos.pickFiles()
      if (res.total > 0) {
        toast.success(formatImportToast(res))
        await loadVideos(true)
      }
    } catch (error) {
      toast.error(`导入失败：${(error as Error).message}`)
    } finally {
      setImporting(false)
    }
  }

  const handleImportFolder = async (): Promise<void> => {
    setImporting(true)
    try {
      const res = await window.api.localVideos.pickFolder()
      if (res.total > 0) {
        toast.success(formatImportToast(res))
        await loadVideos(true)
      } else if (res.total === 0) {
        toast.info('该文件夹下没有发现支持的视频文件')
      }
    } catch (error) {
      toast.error(`导入文件夹失败：${(error as Error).message}`)
    } finally {
      setImporting(false)
    }
  }

  const handleSyncFolders = async (): Promise<void> => {
    if (syncing) return
    setSyncing(true)
    try {
      const res = await window.api.localVideos.syncFolders()
      await loadVideos(true)
      const parts: string[] = []
      if (res.moved > 0) parts.push(`自动迁移 ${res.moved} 个`)
      if (res.added > 0) parts.push(`新增 ${res.added} 个`)
      if (res.missing > 0) parts.push(`失效 ${res.missing} 个`)
      if (parts.length > 0) {
        toast.success(`目录同步完成：${parts.join('，')}`)
      } else {
        toast.success(`目录已是最新（已扫描 ${res.scannedRoots} 个目录）`)
      }
    } catch (error) {
      toast.error(`同步目录失败：${(error as Error).message}`)
    } finally {
      setSyncing(false)
    }
  }

  const handleMoveIds = async (ids: number[], targetDir?: string): Promise<boolean> => {
    if (ids.length === 0 || moving) return false
    setMoving(true)
    try {
      const movedSet = new Set(ids)
      const movingActive = activeVideoId !== null && movedSet.has(activeVideoId)
      let nextActiveId: number | null = activeVideoId
      if (movingActive) {
        const idx = filteredVideos.findIndex((v) => v.id === activeVideoId)
        const remaining = filteredVideos.filter((v) => !movedSet.has(v.id))
        nextActiveId = remaining[idx]?.id ?? remaining[idx - 1]?.id ?? null
      }

      const res = await window.api.localVideos.moveToFolder(ids, targetDir)
      if (res.canceled) return false
      await loadVideos(true)
      setSelectedIds(new Set())
      if (movingActive && res.moved > 0 && selectedFolder) {
        // 正在当前文件夹内播放时移走当前视频，自动切到同目录下一条，避免留在已移去的目标文件夹里
        setActiveVideoId(nextActiveId)
      }
      const parts: string[] = []
      if (res.moved > 0) parts.push(`已移动 ${res.moved} 个`)
      if (res.skipped > 0) parts.push(`跳过 ${res.skipped} 个`)
      if (res.failed > 0) parts.push(`失败 ${res.failed} 个`)
      const firstErr = res.errors?.[0]
      if (res.failed > 0 && res.moved === 0) {
        toast.error(firstErr ? `移动失败：${firstErr}` : `移动失败（${res.failed} 个文件无法移动）`)
        return false
      }
      if (res.failed > 0 && firstErr) {
        toast.warning(`${parts.join('，')}（${firstErr}）`)
      } else {
        toast.success(`${parts.join('，')} → ${folderBasename(res.targetDir) || res.targetDir}`)
      }
      return res.moved > 0
    } catch (error) {
      toast.error(`移动失败：${(error as Error).message}`)
      return false
    } finally {
      setMoving(false)
    }
  }

  const handleDrop = async (event: React.DragEvent): Promise<void> => {
    event.preventDefault()
    setDragOver(false)
    const files = Array.from(event.dataTransfer.files || [])
    if (files.length === 0) return
    const paths = files
      .map((file) => {
        try {
          return window.api.localVideos.getPathForFile(file)
        } catch {
          return ''
        }
      })
      .filter(Boolean)
    if (paths.length === 0) {
      toast.error('未能读取拖入文件路径，请改用「导入视频 / 导入文件夹」按钮')
      return
    }
    setImporting(true)
    try {
      const res = await window.api.localVideos.importPaths(paths)
      if (res.imported > 0 || res.moved > 0 || res.skipped > 0) {
        toast.success(formatImportToast(res))
        await loadVideos(true)
      } else {
        toast.info('拖入的内容中没有发现支持的视频文件')
      }
    } catch (error) {
      toast.error(`导入失败：${(error as Error).message}`)
    } finally {
      setImporting(false)
    }
  }

  const handleAnalyzeIds = async (ids: number[]): Promise<void> => {
    if (ids.length === 0) {
      toast.info('没有需要分析的视频')
      return
    }
    try {
      const res = await window.api.localVideos.analyze(ids)
      if (res.started > 0) {
        toast.success(`已开始分析 ${res.started} 个视频`)
      } else {
        toast.info('选中的视频已在分析队列中')
      }
    } catch (error) {
      toast.error(`启动分析失败：${(error as Error).message}`)
    }
  }

  const handleStopAnalysis = async (): Promise<void> => {
    try {
      await window.api.localVideos.stopAnalysis()
      toast.info('正在停止分析…')
    } catch (error) {
      toast.error(`停止失败：${(error as Error).message}`)
    }
  }

  const handleRateSingle = async (id: number, rating: ManualRating): Promise<void> => {
    try {
      await window.api.localVideos.setRating(id, rating)
      setVideos((prev) => prev.map((v) => (v.id === id ? { ...v, rating } : v)))
      toast.success(rating ? `已设为 ${rating} 级` : '已清除评级')
    } catch (error) {
      toast.error(`评级失败：${(error as Error).message}`)
    }
  }

  const handleBatchRate = async (rating: ManualRating): Promise<void> => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0 || batchBusy) return
    setBatchBusy(true)
    try {
      await window.api.localVideos.batchSetRating(ids, rating)
      const idSet = new Set(ids)
      setVideos((prev) => prev.map((v) => (idSet.has(v.id) ? { ...v, rating } : v)))
      toast.success(
        rating ? `已将 ${ids.length} 个视频设为 ${rating} 级` : `已清除 ${ids.length} 个视频的评级`
      )
    } catch (error) {
      toast.error(`批量评级失败：${(error as Error).message}`)
    } finally {
      setBatchBusy(false)
    }
  }

  const openRemoveDialog = (ids: number[]): void => {
    setDeleteDiskFiles(false)
    setRemoveTargets(ids)
  }

  const openRenameVideoDialog = (video: LocalVideoItem): void => {
    setRenameTarget({ kind: 'video', id: video.id, currentName: video.title })
    setRenameInput(video.title)
  }

  const openRenameFolderDialog = (path: string, name: string): void => {
    setRenameTarget({ kind: 'folder', path, currentName: name })
    setRenameInput(name)
  }

  const handleRenameVideoDirect = async (id: number, newTitle: string): Promise<boolean> => {
    try {
      const updated = await window.api.localVideos.renameVideo(id, newTitle)
      setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
      toast.success(`已重命名为「${updated.title}」`)
      return true
    } catch (error) {
      toast.error(`重命名失败：${(error as Error).message}`)
      return false
    }
  }

  const handleConfirmRename = async (): Promise<void> => {
    if (!renameTarget || renaming) return
    const nextName = renameInput.trim()
    if (!nextName) {
      toast.error('名称不能为空')
      return
    }
    if (nextName === renameTarget.currentName) {
      setRenameTarget(null)
      return
    }
    setRenaming(true)
    try {
      if (renameTarget.kind === 'video') {
        const updated = await window.api.localVideos.renameVideo(renameTarget.id, nextName)
        setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
        toast.success(`已重命名为「${updated.title}」`)
      } else {
        const res = await window.api.localVideos.renameFolder(renameTarget.path, nextName)
        const oldLower = res.oldPath.toLowerCase()
        const replacePrefix = (p: string): string => {
          const lower = p.toLowerCase()
          if (lower === oldLower) return res.newPath
          if (lower.startsWith(`${oldLower}\\`) || lower.startsWith(`${oldLower}/`)) {
            return res.newPath + p.slice(res.oldPath.length)
          }
          return p
        }
        setSelectedFolder((prev) => (prev ? replacePrefix(prev) : prev))
        setExpandedTreePaths((prev) => {
          const next = new Set<string>()
          prev.forEach((p) => next.add(replacePrefix(p)))
          return next
        })
        await loadVideos(true)
        toast.success(`文件夹已重命名为「${nextName}」`)
      }
      setRenameTarget(null)
    } catch (error) {
      toast.error(`重命名失败：${(error as Error).message}`)
    } finally {
      setRenaming(false)
    }
  }

  const handleConfirmRemove = async (): Promise<void> => {
    if (!removeTargets || removeTargets.length === 0 || removing) return
    setRemoving(true)
    try {
      const targetSet = new Set(removeTargets)
      const count = await window.api.localVideos.remove(removeTargets, deleteDiskFiles)
      setVideos((prev) => prev.filter((v) => !targetSet.has(v.id)))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        removeTargets.forEach((id) => next.delete(id))
        return next
      })
      if (activeVideoId !== null && targetSet.has(activeVideoId)) {
        setActiveVideoId(null)
      }
      setRemoveTargets(null)
      toast.success(
        deleteDiskFiles ? `已移出 ${count} 个视频并删除原文件` : `已从列表移出 ${count} 个视频`
      )
    } catch (error) {
      toast.error(`移除失败：${(error as Error).message}`)
    } finally {
      setRemoving(false)
    }
  }

  const handleGridMouseDown = (event: React.MouseEvent<HTMLElement>): void => {
    if (event.button !== 0 || filteredVideos.length === 0) return
    const main = mainScrollRef.current
    if (!main) return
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

  const handleCardClick = (video: LocalVideoItem, event: React.MouseEvent): void => {
    if (justDraggedRef.current) return
    if (event.shiftKey && lastClickedId !== null) {
      const startIdx = filteredVideos.findIndex((v) => v.id === lastClickedId)
      const endIdx = filteredVideos.findIndex((v) => v.id === video.id)
      if (startIdx >= 0 && endIdx >= 0) {
        const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
        setSelectedIds((prev) => {
          const next = new Set(prev)
          for (let i = from; i <= to; i++) next.add(filteredVideos[i].id)
          return next
        })
        setLastClickedId(video.id)
        return
      }
    }
    if (event.ctrlKey || event.metaKey || selectedIds.size > 0) {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (next.has(video.id)) next.delete(video.id)
        else next.add(video.id)
        return next
      })
      setLastClickedId(video.id)
      return
    }
    setActiveVideoId(video.id)
  }

  return (
    <div
      className="relative flex h-full min-h-0 flex-col bg-[var(--bg)]"
      onDragOver={(event) => {
        event.preventDefault()
        if (!dragOver) setDragOver(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragOver(false)
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      {/* 拖放提示遮罩 */}
      {dragOver && (
        <div
          className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#0A84FF] bg-[#0A84FF]/10 backdrop-blur-[2px]"
          onDragLeave={() => setDragOver(false)}
        >
          <Upload size={32} className="text-[#0A84FF]" />
          <p className="text-sm font-semibold text-[#0A84FF]">松开鼠标导入视频文件或文件夹</p>
          <p className="text-xs text-[#6E6E73]">仅记录原文件路径，不会复制或修改原视频</p>
        </div>
      )}

      {/* Header */}
      <div className="flex shrink-0 flex-col gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-6 pb-3.5 pt-[18px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-end gap-2.5">
            <h1 className="text-[22px] font-bold leading-7 text-[var(--text-primary)]">本地视频</h1>
            <span className="text-xs leading-[1.75] text-[var(--text-tertiary)]">
              共 {videos.length} 个 · 已分析 {analyzedCount} 个 · 仅引用原路径，不混入作品库
            </span>
            {metaPending > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F0FE] px-2 py-0.5 text-[11px] font-medium text-[#0A84FF]">
                <Loader2 size={11} className="animate-spin" />
                正在逐个生成封面（剩余 {metaPending} 个）
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={importing}
              onClick={() => void handleImportFiles()}
              className="h-8 gap-1.5 border-[var(--border)] text-xs"
            >
              {importing ? <Loader2 size={13} className="animate-spin" /> : <FileVideo size={13} />}
              导入视频
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={importing}
              onClick={() => void handleImportFolder()}
              className="h-8 gap-1.5 border-[var(--border)] text-xs"
            >
              <FolderPlus size={13} />
              导入文件夹
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={syncing || videos.length === 0}
              onClick={() => void handleSyncFolders()}
              className="h-8 gap-1.5 border-[var(--border)] text-xs"
              title="重新扫描已导入目录：自动识别移动的视频并保留评级/AI分析，补入新视频"
            >
              <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
              {syncing ? '同步中…' : '同步目录'}
            </Button>
            {analyzingCount > 0 ? (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void handleStopAnalysis()}
                className="h-8 gap-1.5 text-xs"
              >
                <Square size={12} />
                停止分析 ({analyzingCount})
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={unanalyzedIds.length === 0}
                onClick={() => void handleAnalyzeIds(unanalyzedIds)}
                className="h-8 gap-1.5 bg-[#0A84FF] text-xs text-white hover:bg-[#0060D5]"
              >
                <Sparkles size={13} />
                AI 分析未分析 ({unanalyzedIds.length})
              </Button>
            )}
          </div>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索文件名、目录、AI 摘要或标签…"
              className="h-8 w-full rounded-[7px] border border-[var(--border)] bg-[var(--surface-muted)]/60 pl-8 pr-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 rounded-[7px] bg-[var(--surface-muted)] p-0.5 text-xs">
            {(
              [
                { value: 'all', label: '全部评级' },
                ...RATING_TIERS.map((t) => ({ value: t, label: t })),
                { value: 'unrated', label: '未评' }
              ] as { value: RatingFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRatingFilter(opt.value)}
                className={`h-7 rounded-[5px] px-2 text-xs transition-colors ${
                  ratingFilter === opt.value
                    ? 'bg-white font-semibold text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-[7px] bg-[var(--surface-muted)] p-0.5 text-xs">
            {(
              [
                { value: 'all', label: '全部状态' },
                { value: 'done', label: '已分析' },
                { value: 'idle', label: '未分析' },
                { value: 'failed', label: '失败' }
              ] as { value: AnalysisFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setAnalysisFilter(opt.value)}
                className={`h-7 rounded-[5px] px-2 text-xs transition-colors ${
                  analysisFilter === opt.value
                    ? 'bg-white font-semibold text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex-1" />

          {missingIds.length > 0 && (
            <button
              type="button"
              onClick={() => openRemoveDialog(missingIds)}
              className="flex h-8 items-center gap-1.5 rounded-[7px] border border-[#FF9500]/40 bg-[#FF9500]/10 px-2.5 text-xs font-medium text-[#C96B00] hover:bg-[#FF9500]/20"
              title="这些记录在磁盘上找不到原文件；如果是移动了文件夹，请先点「同步目录」自动无损迁移"
            >
              <CircleAlert size={13} />
              清理失效 ({missingIds.length})
            </button>
          )}

          {folderTree.roots.length > 0 && (
            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-0.5 rounded-[7px] bg-[var(--surface-muted)] p-0.5 text-xs">
                {(
                  [
                    { value: 'name', label: '按名称' },
                    { value: 'count_desc', label: '视频数多→少' },
                    { value: 'count_asc', label: '视频数少→多' }
                  ] as { value: FolderSortMode; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleChangeFolderSort(opt.value)}
                    className={`h-7 rounded-[5px] px-2 text-xs transition-colors ${
                      folderSortMode === opt.value
                        ? 'bg-white font-semibold text-[var(--text-primary)] shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowFolderSidebar((v) => !v)}
                className={`flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-xs transition-colors ${
                  showFolderSidebar
                    ? 'border-[#0A84FF]/40 bg-[#E8F0FE] font-medium text-[#0A84FF]'
                    : 'border-[var(--border)] bg-white text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                }`}
                title="显示或隐藏左侧目录树"
              >
                <Folder size={13} />
                目录树
              </button>
              <button
                type="button"
                onClick={() =>
                  setFolderViewMode((m) => (m === 'folders' ? 'flat' : 'folders'))
                }
                className={`flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-xs transition-colors ${
                  folderViewMode === 'folders'
                    ? 'border-[#0A84FF]/40 bg-[#E8F0FE] font-medium text-[#0A84FF]'
                    : 'border-[var(--border)] bg-white text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                }`}
                title="切换按文件夹卡片收纳 / 平铺展开当前目录下所有视频"
              >
                <LayoutGrid size={13} />
                {folderViewMode === 'folders' ? '文件夹收纳' : '平铺全部'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 主体：左侧树形目录栏 + 右侧文件夹/视频区 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showFolderSidebar && folderTree.roots.length > 0 && (
          <aside className="flex w-[236px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]/70">
            <div className="flex items-center justify-between px-3.5 py-2.5 text-[11px] font-semibold text-[var(--text-tertiary)]">
              <span>目录树</span>
              {expandedTreePaths.size > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedTreePaths(new Set())}
                  className="font-normal text-[#0A84FF] hover:underline"
                >
                  全部收起
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
              <button
                type="button"
                onClick={() => enterFolder('')}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                  selectedFolder === ''
                    ? 'bg-[#E8F0FE] font-semibold text-[#0A84FF]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                <FolderOpen size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">全部目录</span>
                <span className="shrink-0 font-mono text-[11px] opacity-75">{videos.length}</span>
              </button>
              {folderTree.roots.map((node) => (
                <FolderTreeRow
                  key={node.path}
                  node={node}
                  depth={0}
                  selectedPath={selectedFolder}
                  expandedPaths={expandedTreePaths}
                  onSelect={enterFolder}
                  onToggleExpand={toggleTreeExpanded}
                  onRename={openRenameFolderDialog}
                  onAnalyze={(ids) => void handleAnalyzeIds(ids)}
                  onRemove={openRemoveDialog}
                />
              ))}
            </div>
          </aside>
        )}

      {/* 主内容区 */}
      <main
        ref={mainScrollRef}
        onMouseDown={handleGridMouseDown}
        className={`relative min-h-0 flex-1 overflow-y-auto px-6 py-4 ${
          marqueeRect ? 'select-none' : ''
        }`}
      >
        {loading ? (
          <div className="grid h-full place-items-center text-sm text-[var(--text-tertiary)]">
            加载中…
          </div>
        ) : videos.length === 0 ? (
          <div className="grid h-full min-h-80 place-items-center text-center">
            <div className="max-w-sm">
              <Video className="mx-auto mb-3 text-[var(--text-tertiary)]" size={42} />
              <p className="text-sm font-medium text-[var(--text-primary)]">还没有导入本地视频</p>
              <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                可直接把视频文件或文件夹拖到这里，或点击上方按钮导入。导入后仅作本地播放与 AI 分析，不影响创作者和作品库。
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <Button
                  size="sm"
                  onClick={() => void handleImportFiles()}
                  className="h-8 bg-[#0A84FF] text-xs text-white hover:bg-[#0060D5]"
                >
                  <FileVideo size={13} className="mr-1.5" />
                  选择视频文件
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleImportFolder()}
                  className="h-8 text-xs"
                >
                  <FolderPlus size={13} className="mr-1.5" />
                  选择文件夹
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* 面包屑导航条 */}
            {folderTrail.length > 0 && (
              <div
                data-no-marquee
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => enterFolder('')}
                    className="rounded px-1.5 py-0.5 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
                  >
                    全部目录
                  </button>
                  {folderTrail.map((crumb, idx) => {
                    const isLast = idx === folderTrail.length - 1
                    return (
                      <span key={crumb.path} className="flex items-center gap-1">
                        <ChevronRight size={13} className="text-[var(--text-tertiary)]" />
                        <button
                          type="button"
                          title={crumb.path}
                          onClick={() => !isLast && enterFolder(crumb.path)}
                          className={`max-w-[220px] truncate rounded px-1.5 py-0.5 ${
                            isLast
                              ? 'font-semibold text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {crumb.name}
                        </button>
                      </span>
                    )
                  })}
                  {currentFolderNode && (
                    <span className="ml-1.5 rounded-full bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                      {currentFolderNode.totalCount} 个视频
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      enterFolder(
                        folderTrail.length >= 2 ? folderTrail[folderTrail.length - 2].path : ''
                      )
                    }
                    className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-white px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    <ChevronLeft size={12} />
                    返回上一级
                  </button>
                  {currentFolderNode && currentFolderNode.unanalyzedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleAnalyzeIds(currentFolderNode.unanalyzedIds)}
                      className="flex items-center gap-1 rounded-md bg-[#E8F0FE] px-2 py-1 text-[11px] font-medium text-[#0A84FF] hover:bg-[#D2E3FC]"
                    >
                      <Sparkles size={11} />
                      分析此目录 ({currentFolderNode.unanalyzedIds.length})
                    </button>
                  )}
                  {currentFolderNode && (
                    <button
                      type="button"
                      onClick={() =>
                        openRenameFolderDialog(currentFolderNode.path, currentFolderNode.name)
                      }
                      className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-white px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                    >
                      <Pencil size={11} />
                      重命名目录
                    </button>
                  )}
                  {currentFolderNode && (
                    <button
                      type="button"
                      onClick={() => openRemoveDialog(currentFolderNode.allIds)}
                      className="rounded-md border border-[#FF3B30]/30 bg-white px-2 py-1 text-[11px] text-[#FF3B30] hover:bg-[#FF3B30]/10"
                    >
                      移出此目录
                    </button>
                  )}
                </div>
              </div>
            )}

            {showFolderCards ? (
              <div className="space-y-6">
                {/* 文件夹卡片区 */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-[var(--text-tertiary)]">
                    <span>文件夹（{currentSubFolders.length}）— 点击进入</span>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                    {currentSubFolders.map((folder) => (
                      <FolderCard
                        key={folder.path}
                        node={folder}
                        onEnter={enterFolder}
                        onRename={openRenameFolderDialog}
                        onAnalyze={(ids) => void handleAnalyzeIds(ids)}
                        onRemove={openRemoveDialog}
                      />
                    ))}
                  </div>
                </section>

                {/* 当前目录直属视频 */}
                {currentDirectVideos.length > 0 && (
                  <section className="space-y-2.5">
                    <div className="text-xs text-[var(--text-tertiary)]">
                      当前目录视频（{currentDirectVideos.length}）
                    </div>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-4">
                      {currentDirectVideos.map((video) => (
                        <LocalVideoCard
                          key={video.id}
                          video={video}
                          isSelected={selectedIds.has(video.id)}
                          multiSelectMode={selectedIds.size > 0}
                          stageText={stageMap[video.id]}
                          onClick={handleCardClick}
                          onPlay={(id) => setActiveVideoId(id)}
                          onRate={(id, rating) => void handleRateSingle(id, rating)}
                          onAnalyze={(id) => void handleAnalyzeIds([id])}
                          onRename={openRenameVideoDialog}
                          onMove={(id) => void handleMoveIds([id])}
                          onOpenFolder={(id) =>
                            void window.api.localVideos
                              .openFolder(id)
                              .catch((e) => toast.error((e as Error).message))
                          }
                          onOpenExternal={(id) =>
                            void window.api.localVideos
                              .openExternal(id)
                              .catch((e) => toast.error(`打开外部播放器失败：${(e as Error).message}`))
                          }
                          onRemove={(id) => openRemoveDialog([id])}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </div>
            ) : filteredVideos.length === 0 ? (
              <div className="grid min-h-72 place-items-center text-center">
                <div className="max-w-sm">
                  <Video className="mx-auto mb-3 text-[var(--text-tertiary)]" size={38} />
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    没有符合筛选条件的视频
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                    试试清空搜索词或切换评级 / 分析状态筛选
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-4">
                {filteredVideos.map((video) => (
                  <LocalVideoCard
                    key={video.id}
                    video={video}
                    isSelected={selectedIds.has(video.id)}
                    multiSelectMode={selectedIds.size > 0}
                    stageText={stageMap[video.id]}
                    onClick={handleCardClick}
                    onPlay={(id) => setActiveVideoId(id)}
                    onRate={(id, rating) => void handleRateSingle(id, rating)}
                    onAnalyze={(id) => void handleAnalyzeIds([id])}
                    onRename={openRenameVideoDialog}
                    onMove={(id) => void handleMoveIds([id])}
                    onOpenFolder={(id) =>
                      void window.api.localVideos
                        .openFolder(id)
                        .catch((e) => toast.error((e as Error).message))
                    }
                    onOpenExternal={(id) =>
                      void window.api.localVideos
                        .openExternal(id)
                        .catch((e) => toast.error(`打开外部播放器失败：${(e as Error).message}`))
                    }
                    onRemove={(id) => openRemoveDialog([id])}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>
      </div>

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

      {/* 批量操作条 */}
      {selectedIds.size > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#0A84FF]/25 bg-[#F0F7FF] px-6 py-2.5">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-[#0A84FF]">已选 {selectedIds.size} 个视频</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(filteredVideos.map((v) => v.id)))}
              className="rounded-md border border-[#0A84FF]/30 bg-white px-2 py-1 text-[11px] font-medium text-[#1D1D1F] hover:bg-[#E8F0FE]"
            >
              全选当前 ({filteredVideos.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-md border border-[var(--border)] bg-white px-2 py-1 text-[11px] text-[var(--text-secondary)]"
            >
              取消选择 (Esc)
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-[var(--text-secondary)]">评级：</span>
            {RATING_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                disabled={batchBusy}
                onClick={() => void handleBatchRate(tier)}
                className={`h-7 min-w-7 rounded-md px-2 text-xs font-bold transition hover:opacity-90 disabled:opacity-50 ${RATING_BADGE_CLASSES[tier]}`}
              >
                {tier}
              </button>
            ))}
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => void handleBatchRate('')}
              className="h-7 rounded-md border border-[var(--border)] bg-white px-2 text-xs text-[var(--text-secondary)]"
            >
              清除
            </button>
            <span className="mx-1 h-4 w-px bg-[var(--border)]" />
            <Button
              size="sm"
              onClick={() => void handleAnalyzeIds(Array.from(selectedIds))}
              className="h-7 gap-1 bg-[#0A84FF] px-2.5 text-xs text-white hover:bg-[#0060D5]"
            >
              <Sparkles size={12} />
              AI 分析
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={moving}
              onClick={() => void handleMoveIds(Array.from(selectedIds))}
              className="h-7 gap-1 border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <FolderInput size={12} />
              {moving ? '移动中…' : '移动到文件夹'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openRemoveDialog(Array.from(selectedIds))}
              className="h-7 gap-1 border-[#FF3B30]/40 px-2.5 text-xs text-[#FF3B30] hover:bg-[#FF3B30]/10"
            >
              <Trash2 size={12} />
              移出
            </Button>
          </div>
        </div>
      )}

      {/* 播放器与 AI 分析弹窗 */}
      {activeVideo && (
        <LocalVideoPlayerModal
          video={activeVideo}
          allVideos={filteredVideos}
          stageText={stageMap[activeVideo.id]}
          onClose={() => setActiveVideoId(null)}
          onSelectVideo={(id) => setActiveVideoId(id)}
          onRate={(rating) => void handleRateSingle(activeVideo.id, rating)}
          onAnalyze={() => void handleAnalyzeIds([activeVideo.id])}
          onStopAnalysis={() => void handleStopAnalysis()}
          onOpenFolder={() =>
            void window.api.localVideos
              .openFolder(activeVideo.id)
              .catch((e) => toast.error((e as Error).message))
          }
          onOpenExternal={() =>
            void window.api.localVideos
              .openExternal(activeVideo.id)
              .catch((e) => toast.error(`打开外部播放器失败：${(e as Error).message}`))
          }
          onMove={() => handleMoveIds([activeVideo.id])}
          onRename={(newTitle) => handleRenameVideoDirect(activeVideo.id, newTitle)}
          onRequestRemove={() => openRemoveDialog([activeVideo.id])}
        />
      )}

      {/* 重命名对话框（视频 / 文件夹共用） */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open && !renaming) setRenameTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>
              {renameTarget?.kind === 'folder' ? '重命名文件夹' : '重命名视频'}
            </DialogTitle>
            <DialogDescription>
              {renameTarget?.kind === 'folder'
                ? '将同时重命名磁盘文件夹，并自动更新该目录及子目录下所有记录路径（保留全部评级与 AI 分析）。'
                : '将同时重命名磁盘上的视频文件（保留原扩展名，不影响评级与 AI 分析）。'}
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <Input
              autoFocus
              value={renameInput}
              disabled={renaming}
              onChange={(e) => setRenameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleConfirmRename()
                }
              }}
              placeholder={renameTarget?.kind === 'folder' ? '输入新文件夹名…' : '输入新视频名…'}
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" disabled={renaming} onClick={() => setRenameTarget(null)}>
              取消
            </Button>
            <Button
              disabled={renaming || !renameInput.trim()}
              onClick={() => void handleConfirmRename()}
              className="bg-[#0A84FF] text-white hover:bg-[#0060D5]"
            >
              {renaming ? '保存中…' : '确认重命名'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 移出/删除确认对话框 */}
      <Dialog
        open={Boolean(removeTargets)}
        onOpenChange={(open) => {
          if (!open && !removing) setRemoveTargets(null)
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>移出本地视频</DialogTitle>
            <DialogDescription>
              确定将选中的 {removeTargets?.length ?? 0} 个视频从本地视频列表中移出吗？
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3 py-2.5 text-xs text-[var(--text-primary)]">
            <Checkbox
              checked={deleteDiskFiles}
              onCheckedChange={(checked) => setDeleteDiskFiles(Boolean(checked))}
            />
            <span>同时永久删除磁盘上的原视频文件（谨慎勾选，无法撤销）</span>
          </label>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" disabled={removing} onClick={() => setRemoveTargets(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={removing}
              onClick={() => void handleConfirmRemove()}
            >
              {removing ? '处理中…' : deleteDiskFiles ? '移出并删除原文件' : '仅移出列表'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function FolderTreeRow({
  node,
  depth,
  selectedPath,
  expandedPaths,
  onSelect,
  onToggleExpand,
  onRename,
  onAnalyze,
  onRemove
}: {
  node: FolderTreeNode
  depth: number
  selectedPath: string
  expandedPaths: Set<string>
  onSelect: (path: string) => void
  onToggleExpand: (path: string) => void
  onRename: (path: string, name: string) => void
  onAnalyze: (ids: number[]) => void
  onRemove: (ids: number[]) => void
}): React.JSX.Element {
  const hasChildren = node.children.length > 0
  const expanded = expandedPaths.has(node.path)
  const active = selectedPath.toLowerCase() === node.path.toLowerCase()

  return (
    <div>
      <div
        className={`group flex items-center gap-0.5 rounded-lg py-1.5 pr-1.5 transition-colors ${
          active
            ? 'bg-[#E8F0FE] text-[#0A84FF]'
            : 'text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
        }`}
        style={{ paddingLeft: `${Math.min(depth, 5) * 14 + 6}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggleExpand(node.path)
            }}
            className="grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-black/5"
            aria-label={expanded ? '收起子目录' : '展开子目录'}
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="h-5 w-5 shrink-0" />
        )}
        <button
          type="button"
          title={node.path}
          onClick={() => onSelect(node.path)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs"
        >
          {expanded && hasChildren ? (
            <FolderOpen
              size={14}
              className={`shrink-0 ${active ? 'text-[#0A84FF]' : 'text-[#0A84FF]/80'}`}
            />
          ) : (
            <Folder
              size={14}
              className={`shrink-0 ${active ? 'text-[#0A84FF]' : 'text-[var(--text-tertiary)]'}`}
            />
          )}
          <span className={`min-w-0 flex-1 truncate ${active ? 'font-semibold' : ''}`}>
            {node.name}
          </span>
          <span className="shrink-0 font-mono text-[11px] opacity-70">{node.totalCount}</span>
        </button>
        <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
          <button
            type="button"
            title="重命名此文件夹"
            onClick={(e) => {
              e.stopPropagation()
              onRename(node.path, node.name)
            }}
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-white hover:text-[#0A84FF]"
          >
            <Pencil size={11} />
          </button>
          {node.unanalyzedIds.length > 0 && (
            <button
              type="button"
              title={`AI 分析该目录及子目录下 ${node.unanalyzedIds.length} 个未分析视频`}
              onClick={(e) => {
                e.stopPropagation()
                onAnalyze(node.unanalyzedIds)
              }}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-white hover:text-[#0A84FF]"
            >
              <Sparkles size={11} />
            </button>
          )}
          <button
            type="button"
            title="移出该目录及子目录下全部视频"
            onClick={(e) => {
              e.stopPropagation()
              onRemove(node.allIds)
            }}
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-white hover:text-[#FF3B30]"
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>
      {hasChildren && expanded && (
        <div className="space-y-0.5">
          {node.children.map((child) => (
            <FolderTreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expandedPaths={expandedPaths}
              onSelect={onSelect}
              onToggleExpand={onToggleExpand}
              onRename={onRename}
              onAnalyze={onAnalyze}
              onRemove={onRemove}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function FolderCard({
  node,
  onEnter,
  onRename,
  onAnalyze,
  onRemove
}: {
  node: FolderTreeNode
  onEnter: (path: string) => void
  onRename: (path: string, name: string) => void
  onAnalyze: (ids: number[]) => void
  onRemove: (ids: number[]) => void
}): React.JSX.Element {
  const covers = node.previewCovers
  return (
    <div
      data-no-marquee
      onClick={() => onEnter(node.path)}
      className="group relative flex cursor-pointer flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-left transition hover:border-[#0A84FF]/50 hover:shadow-sm"
    >
      <div className="relative aspect-video overflow-hidden rounded-lg bg-[#1D1D1F]">
        {covers.length >= 2 ? (
          <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-[#121214]">
            {Array.from({ length: 4 }).map((_, i) =>
              covers[i] ? (
                <img
                  key={i}
                  src={toMediaSrc(covers[i])}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  className="h-full w-full object-cover select-none"
                />
              ) : (
                <div key={i} className="bg-[#242428]" />
              )
            )}
          </div>
        ) : covers.length === 1 ? (
          <img
            src={toMediaSrc(covers[0])}
            alt=""
            loading="lazy"
            draggable={false}
            className="h-full w-full object-cover select-none"
          />
        ) : (
          <div className="grid h-full place-items-center bg-[#F2F2F7] text-[#0A84FF]">
            <Folder size={36} />
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/65 to-transparent" />
        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
          <Folder size={11} />
          {node.children.length > 0
            ? `${node.children.length} 个子目录 · ${node.totalCount} 视频`
            : `${node.totalCount} 个视频`}
        </span>
        <div
          className="absolute right-1.5 top-1.5 hidden items-center gap-1 group-hover:flex"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title="重命名此文件夹"
            onClick={() => onRename(node.path, node.name)}
            className="grid h-6 w-6 place-items-center rounded-md bg-black/60 text-white hover:bg-[#0A84FF]"
          >
            <Pencil size={12} />
          </button>
          {node.unanalyzedIds.length > 0 && (
            <button
              type="button"
              title={`AI 分析此目录未分析的 ${node.unanalyzedIds.length} 个视频`}
              onClick={() => onAnalyze(node.unanalyzedIds)}
              className="grid h-6 w-6 place-items-center rounded-md bg-black/60 text-white hover:bg-[#0A84FF]"
            >
              <Sparkles size={12} />
            </button>
          )}
          <button
            type="button"
            title="移出此目录及子目录下全部视频"
            onClick={() => onRemove(node.allIds)}
            className="grid h-6 w-6 place-items-center rounded-md bg-black/60 text-white hover:bg-[#FF3B30]"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <p className="truncate text-sm font-semibold text-[var(--text-primary)]" title={node.name}>
          {node.name}
        </p>
        <p className="truncate text-[11px] text-[var(--text-tertiary)]" title={node.path}>
          {node.path}
        </p>
      </div>
    </div>
  )
}

function LocalVideoCard({
  video,
  isSelected,
  multiSelectMode,
  stageText,
  onClick,
  onPlay,
  onRate,
  onAnalyze,
  onRename,
  onMove,
  onOpenFolder,
  onOpenExternal,
  onRemove
}: {
  video: LocalVideoItem
  isSelected: boolean
  multiSelectMode: boolean
  stageText?: string
  onClick: (video: LocalVideoItem, event: React.MouseEvent) => void
  onPlay: (id: number) => void
  onRate: (id: number, rating: ManualRating) => void
  onAnalyze: (id: number) => void
  onRename: (video: LocalVideoItem) => void
  onMove: (id: number) => void
  onOpenFolder: (id: number) => void
  onOpenExternal: (id: number) => void
  onRemove: (id: number) => void
}): React.JSX.Element {
  const isAnalyzing = video.analysis_status === 'analyzing'
  const level = video.analysis_content_level
  const levelPill =
    level == null
      ? null
      : level >= 8
        ? 'bg-[var(--success-soft)] text-[var(--success)]'
        : level >= 5
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'bg-[var(--surface-muted)] text-[var(--text-secondary)]'

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          data-local-video-id={video.id}
          onClick={(e) => onClick(video, e)}
          className={`group flex min-w-0 flex-col gap-2 rounded-xl border bg-[var(--surface)] p-2 text-left transition ${
            isSelected
              ? 'border-[#0A84FF] ring-2 ring-[#0A84FF]/30 bg-[#F0F7FF]/60'
              : 'border-[var(--border)] hover:border-[#0A84FF]/40 hover:shadow-sm'
          }`}
        >
          <div className="relative aspect-video overflow-hidden rounded-lg bg-[#1D1D1F]">
            {video.cover_url_path ? (
              <img
                src={toMediaSrc(video.cover_url_path)}
                alt=""
                loading="lazy"
                draggable={false}
                className="h-full w-full object-cover select-none"
              />
            ) : (
              <div className="grid h-full place-items-center text-white/40">
                <Video size={28} />
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/65 to-transparent" />
            {video.duration > 0 && (
              <span className="absolute bottom-1.5 right-1.5 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
                {fmtTime(video.duration)}
              </span>
            )}
            {video.file_missing ? (
              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-md bg-[#FF9500]/95 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <CircleAlert size={10} />
                文件已丢失
              </span>
            ) : isAnalyzing ? (
              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-md bg-[#0A84FF]/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <Loader2 size={10} className="animate-spin" />
                {stageText || '分析中'}
              </span>
            ) : video.analysis_status === 'failed' ? (
              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-md bg-[#FF3B30]/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <CircleAlert size={10} />
                分析失败
              </span>
            ) : null}
            {isSelected ? (
              <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-[#0A84FF] text-white shadow">
                <Check size={12} strokeWidth={2.5} />
              </span>
            ) : multiSelectMode ? (
              <span className="absolute right-1.5 top-1.5 h-5 w-5 rounded-full border-2 border-white/85 bg-black/25" />
            ) : (
              <span className="absolute inset-0 grid place-items-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-white/90 text-[#1D1D1F]">
                  <Play size={18} className="ml-0.5" />
                </span>
              </span>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-1 px-0.5">
            <p className="truncate text-xs font-medium text-[var(--text-primary)]" title={video.title}>
              {video.title}
            </p>
            <div className="flex items-center gap-1">
              <span
                className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-tertiary)]"
                title={video.folder}
              >
                {folderBasename(video.folder) || '本地文件'}
              </span>
              <RatingBadge rating={video.rating} size="xs" />
              {levelPill && (
                <span
                  className={`rounded px-1 text-[10px] font-semibold ${levelPill}`}
                  title="AI 内容评分"
                >
                  ★ {level}
                </span>
              )}
            </div>
            {video.analysis_tags.length > 0 && (
              <div className="flex gap-1 overflow-hidden">
                {video.analysis_tags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="max-w-full truncate rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56 rounded-[10px] border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-lg">
        <ContextMenuItem
          onClick={() => onPlay(video.id)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--accent)] focus:text-white"
        >
          <Play size={13} className="mr-2" />
          内置播放
        </ContextMenuItem>
        <ContextMenuItem
          disabled={video.file_missing}
          onClick={() => onOpenExternal(video.id)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <ExternalLink size={13} className="mr-2" />
          用本机默认播放器打开
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onAnalyze(video.id)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <Sparkles size={13} className="mr-2" />
          {video.analysis_status === 'done' ? '重新 AI 分析' : 'AI 分析'}
        </ContextMenuItem>
        <ContextMenuSeparator className="bg-[var(--border)]" />
        <div className="px-2 py-1.5" onClick={(e) => e.stopPropagation()}>
          <p className="mb-1 text-[11px] text-[var(--text-tertiary)]">手动评级</p>
          <RatingPicker
            value={normalizeRating(video.rating)}
            onChange={(rating) => onRate(video.id, rating)}
          />
        </div>
        <ContextMenuSeparator className="bg-[var(--border)]" />
        <ContextMenuItem
          disabled={video.file_missing}
          onClick={() => onRename(video)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <Pencil size={13} className="mr-2" />
          重命名…
        </ContextMenuItem>
        <ContextMenuItem
          disabled={video.file_missing}
          onClick={() => onMove(video.id)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <FolderInput size={13} className="mr-2" />
          移动到文件夹…
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onOpenFolder(video.id)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <FolderOpen size={13} className="mr-2" />
          在文件管理器中定位
        </ContextMenuItem>
        <ContextMenuSeparator className="bg-[var(--border)]" />
        <ContextMenuItem
          onClick={() => onRemove(video.id)}
          className="h-7 rounded-[6px] px-2 text-xs text-[#FF3B30] focus:bg-[#FF3B30]/10 focus:text-[#FF3B30]"
        >
          <Trash2 size={13} className="mr-2" />
          移出列表
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function LocalVideoPlayerModal({
  video,
  allVideos,
  stageText,
  onClose,
  onSelectVideo,
  onRate,
  onAnalyze,
  onStopAnalysis,
  onOpenFolder,
  onOpenExternal,
  onMove,
  onRename,
  onRequestRemove
}: {
  video: LocalVideoItem
  allVideos: LocalVideoItem[]
  stageText?: string
  onClose: () => void
  onSelectVideo: (id: number) => void
  onRate: (rating: ManualRating) => void
  onAnalyze: () => void
  onStopAnalysis: () => void
  onOpenFolder: () => void
  onOpenExternal: () => void
  onMove: () => Promise<boolean>
  onRename: (newTitle: string) => Promise<boolean>
  onRequestRemove: () => void
}): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const progressRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const seekingRef = useRef(false)
  const volumeDragRef = useRef(false)

  const [playing, setPlaying] = useState(false)
  const [playbackError, setPlaybackError] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(video.duration || 0)
  const [buffered, setBuffered] = useState(0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [rate, setRate] = useState(1)
  const [rateMenuOpen, setRateMenuOpen] = useState(false)
  const [loop, setLoop] = useState(false)
  const [showTranscript, setShowTranscript] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(video.title)
  const [savingTitle, setSavingTitle] = useState(false)

  const position = allVideos.findIndex((item) => item.id === video.id)
  const showNav = position >= 0 && allVideos.length > 1

  const selectAdjacent = useCallback(
    (offset: number): void => {
      if (!showNav) return
      const next = (position + offset + allVideos.length) % allVideos.length
      onSelectVideo(allVideos[next].id)
    },
    [showNav, position, allVideos, onSelectVideo]
  )

  useEffect(() => {
    setPlaying(false)
    setPlaybackError(false)
    setCurrentTime(0)
    setDuration(video.duration || 0)
    setBuffered(0)
    setRate(1)
    setRateMenuOpen(false)
    setShowTranscript(false)
    setEditingTitle(false)
    setTitleDraft(video.title)
  }, [video.id, video.duration, video.title])

  const togglePlay = useCallback((): void => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) void el.play()
    else el.pause()
  }, [])

  const handleMoveReleaseAndRun = async (): Promise<void> => {
    // Windows 下播放中的 <video> 会占用文件句柄导致 rename 报 EBUSY，先释放播放句柄再移动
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isTypingTarget(e.target)) return
      if (e.key === 'Escape') {
        onClose()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        selectAdjacent(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        selectAdjacent(1)
      } else if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, selectAdjacent, togglePlay])

  const playedPct = duration > 0 ? (currentTime / duration) * 100 : 0
  const bufferedPct = duration > 0 ? (buffered / duration) * 100 : 0
  const isAnalyzing = video.analysis_status === 'analyzing'
  const overlayRoot = document.querySelector<HTMLElement>('[data-overlay-root]')

  return createPortal(
    <div
      className={`${overlayRoot ? 'absolute' : 'fixed'} inset-0 z-50 flex bg-[#0B0B0F]/70 p-5`}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full overflow-hidden rounded-[14px] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 左侧播放器 */}
        <div className="flex min-w-0 flex-1 flex-col bg-[#0E0E11]">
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
            <div className="flex-1" />
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1.5 text-white/70 hover:text-white"
            >
              <kbd className="rounded border border-white/20 px-1.5 py-0.5 text-[10px]">Esc</kbd>
              <span className="text-[11px]">关闭</span>
            </button>
          </div>

          <div
            ref={stageRef}
            className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${
              showNav ? 'px-[72px]' : ''
            }`}
          >
            {video.cover_url_path && (
              <img
                src={toMediaSrc(video.cover_url_path)}
                alt=""
                className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-2xl"
              />
            )}
            {playbackError ? (
              <div className="relative z-10 flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/65 px-6 py-6 text-center text-white backdrop-blur-md">
                <CircleAlert size={28} className="text-[#FF9500]" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold">内置播放器无法解码此视频格式</p>
                  <p className="text-xs text-white/65">
                    .MOV / HEVC / ProRes / 部分 MKV 等格式受浏览器内核限制，请直接用本机默认播放器播放
                  </p>
                </div>
                <button
                  type="button"
                  disabled={video.file_missing}
                  onClick={onOpenExternal}
                  className="flex h-9 items-center gap-1.5 rounded-lg bg-[#0A84FF] px-4 text-xs font-medium text-white hover:bg-[#0060D5] disabled:opacity-40"
                >
                  <ExternalLink size={14} />
                  用本机默认播放器打开
                </button>
              </div>
            ) : (
              <video
                ref={videoRef}
                key={video.file_url_path}
                src={toMediaSrc(video.file_url_path)}
                poster={video.cover_url_path ? toMediaSrc(video.cover_url_path) : undefined}
                className="relative h-full max-w-full object-contain"
                autoPlay
                loop={loop}
                playsInline
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onError={() => setPlaybackError(true)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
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
              />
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

          {/* 播放控制条 */}
          <div className="flex shrink-0 flex-col gap-2 px-5 pb-3.5 pt-1.5">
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
              <div
                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                style={{ left: `${playedPct}%` }}
              />
            </div>

            <div className="flex items-center gap-3">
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
                onClick={() => setLoop((v) => !v)}
                className={loop ? 'text-[var(--accent)]' : 'text-white/70 hover:text-white'}
                title="循环播放"
              >
                <Repeat size={16} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (document.fullscreenElement) void document.exitFullscreen()
                  else void stageRef.current?.requestFullscreen()
                }}
                className="text-white/70 hover:text-white"
                title="全屏"
              >
                <Maximize size={16} />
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
              onClick={onClose}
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
                        setTitleDraft(video.title)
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
                      setTitleDraft(video.title)
                    }}
                    className="h-8 shrink-0 px-2 text-xs"
                  >
                    取消
                  </Button>
                </div>
              ) : (
                <div className="flex items-start gap-1.5">
                  <h3 className="min-w-0 flex-1 break-words text-base font-bold text-[var(--text-primary)]">
                    {video.title}
                  </h3>
                  {!video.file_missing && (
                    <button
                      type="button"
                      title="重命名视频"
                      onClick={() => {
                        setTitleDraft(video.title)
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
                  video.duration > 0 ? fmtTime(video.duration) : null,
                  video.width && video.height ? `${video.width}×${video.height}` : null,
                  video.file_size > 0 ? formatBytes(video.file_size) : null
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p
                className="mt-1 truncate text-[11px] text-[var(--text-tertiary)]"
                title={video.file_path}
              >
                {video.file_path}
              </p>
            </div>

            {/* 手动评级 */}
            <div className="flex flex-col gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)]/50 px-3 py-2.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">手动评级</span>
              <RatingPicker value={normalizeRating(video.rating)} onChange={onRate} />
            </div>

            {/* 操作栏 */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={video.file_missing}
                onClick={onOpenExternal}
                className="col-span-2 flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[#0A84FF]/35 bg-[#E8F0FE] text-xs font-medium text-[#0A84FF] hover:bg-[#D2E3FC] disabled:opacity-40"
              >
                <ExternalLink size={12} />
                用本机默认播放器打开
              </button>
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
                  {video.analysis_status === 'done' ? (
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
                disabled={video.file_missing}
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
                className="flex h-8 items-center justify-center gap-1 rounded-[6px] border border-[#FF3B30]/35 bg-[#FF3B30]/8 text-xs font-medium text-[#FF3B30] hover:bg-[#FF3B30] hover:text-white transition-colors"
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
                {video.analyzed_at && (
                  <span className="text-[10px] text-[var(--text-tertiary)]">
                    {formatMillisTime(video.analyzed_at)}
                  </span>
                )}
              </div>

              {isAnalyzing ? (
                <div className="flex items-center gap-2 py-2 text-xs text-[#0A84FF]">
                  <Loader2 size={14} className="animate-spin" />
                  <span>{stageText || '正在调用 AI 分析…'}</span>
                </div>
              ) : video.analysis_status === 'failed' ? (
                <div className="rounded-lg bg-[#FF3B30]/10 p-2.5 text-xs text-[#FF3B30]">
                  分析失败：{video.analysis_error || '未知错误'}
                </div>
              ) : video.analysis_status === 'done' ? (
                <>
                  {video.analysis_content_level != null && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[var(--text-tertiary)]">评分</span>
                      <div className="flex items-center gap-[3px]">
                        {Array.from({ length: 10 }).map((_, i) => (
                          <span
                            key={i}
                            className={`h-2 w-3 rounded-sm ${
                              i < (video.analysis_content_level ?? 0)
                                ? 'bg-[var(--success)]'
                                : 'bg-[var(--border)]'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-sm font-bold text-[var(--success)]">
                        {video.analysis_content_level}
                      </span>
                      <span className="text-[11px] text-[var(--text-tertiary)]">/ 10</span>
                    </div>
                  )}

                  {(video.analysis_category || video.analysis_scene) && (
                    <div className="flex flex-wrap gap-1.5">
                      {video.analysis_category && (
                        <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                          {video.analysis_category}
                        </span>
                      )}
                      {video.analysis_scene && (
                        <span className="rounded bg-white px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          {video.analysis_scene}
                        </span>
                      )}
                    </div>
                  )}

                  {video.analysis_summary && (
                    <p className="text-xs leading-5 text-[var(--text-primary)]">
                      {video.analysis_summary}
                    </p>
                  )}

                  {video.analysis_content && video.analysis_content !== video.analysis_summary && (
                    <p className="whitespace-pre-wrap text-xs leading-5 text-[var(--text-secondary)]">
                      {video.analysis_content}
                    </p>
                  )}

                  {video.analysis_tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {video.analysis_tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-white px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                        >
                          # {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {video.analysis_chapters.length > 0 && (
                    <div className="mt-1 space-y-1.5 border-t border-[var(--border)] pt-2.5">
                      <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        章节（点击跳转播放）
                      </p>
                      {video.analysis_chapters.map((ch, idx) => (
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

                  {video.analysis_transcript.length > 0 && (
                    <div className="mt-1 border-t border-[var(--border)] pt-2">
                      <button
                        type="button"
                        onClick={() => setShowTranscript((v) => !v)}
                        className="flex w-full items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]"
                      >
                        <span>语音转写（{video.analysis_transcript.length} 段）</span>
                        {showTranscript ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                      {showTranscript && (
                        <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                          {video.analysis_transcript.map((seg, idx) => (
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
    </div>,
    overlayRoot ?? document.body
  )
}
