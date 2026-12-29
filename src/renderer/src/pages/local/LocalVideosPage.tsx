import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  ExternalLink,
  Eye,
  FileVideo,
  Folder,
  FolderArchive,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  ListPlus,
  Loader2,
  Pencil,
  PencilLine,
  Play,
  RefreshCw,
  ScanSearch,
  Search,
  Settings,
  Shuffle,
  Sparkles,
  Square,
  StickyNote,
  Tag,
  Trash2,
  Upload,
  Video,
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
import { toMediaSrc } from '@/lib/utils'
import {
  buildFolderTree,
  findFolderTrail,
  type FolderSortMode,
  type FolderTreeNode
} from './folder-tree'
import {
  BatchTagDialog,
  DuplicatesDialog,
  MoveTargetDialog,
  SyncRootsDialog
} from './LocalVideoDialogs'
import { DiskHealthDialog } from './DiskHealthDialog'
import { FormatScanDialog } from './FormatScanDialog'
import { LocalVideoPlayerModal } from './LocalVideoPlayerModal'
import { ArchiveByRuleDialog, BatchRenameDialog } from './LocalOrganizeDialogs'
import { HoverVideoPreview } from '@/components/media/HoverVideoPreview'
import { AddToPlaylistDialog } from '@/components/playlists/AddToPlaylistDialog'
import type { PlaylistItemRef } from '@shared/playlists'
import { ANALYSIS_STAGE_LABELS, type AnalysisStage } from '@shared/analysis'
import {
  RATING_BADGE_CLASSES,
  RATING_TIERS,
  normalizeRating,
  ratingRank,
  type ManualRating,
  type RatingFilter
} from '@shared/rating'
import type {
  IncompatibleLocalVideoItem,
  IncompatibleScanResult,
  LocalVideoDuplicateScanResult,
  LocalVideoItem,
  LocalVideoRootInfo
} from '@shared/local-videos'

type AnalysisFilter = 'all' | 'done' | 'idle' | 'failed'
type VideoSortField =
  | 'created_at'
  | 'file_size'
  | 'duration'
  | 'title'
  | 'analysis_content_level'
  | 'rating'
  | 'last_played_at'
  | 'play_count'
  | 'random'
type VideoSortOrder = 'DESC' | 'ASC'
type DurationFilter = 'all' | 'short' | 'medium' | 'long'
type QualityFilter = 'all' | 'portrait' | 'landscape' | 'hd1080'
type ExtFilter = 'all' | 'mp4' | 'mov' | 'mkv' | 'other'
type WatchFilter = 'all' | 'unwatched' | 'watched' | 'in_progress'

const PAGE_BATCH_SIZE = 80
const RECENT_MOVE_DIRS_KEY = 'local_videos_recent_move_dirs'

const VIDEO_SORT_OPTIONS: { value: VideoSortField; label: string }[] = [
  { value: 'created_at', label: '导入时间' },
  { value: 'file_size', label: '文件大小' },
  { value: 'duration', label: '时长' },
  { value: 'title', label: '名称' },
  { value: 'analysis_content_level', label: 'AI 评分' },
  { value: 'rating', label: '手动评级' },
  { value: 'last_played_at', label: '最近观看' },
  { value: 'play_count', label: '播放次数' },
  { value: 'random', label: '随机漫游' }
]

function deterministicHash(id: number, seed: number): number {
  let x = (id ^ seed) >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0
  return (x ^ (x >>> 16)) >>> 0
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

function folderBasename(folder: string): string {
  if (!folder) return ''
  const parts = folder.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || folder
}

function getFileExt(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() || ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

function coverSrcWithVersion(video: LocalVideoItem): string {
  if (!video.cover_url_path) return ''
  const base = toMediaSrc(video.cover_url_path)
  return video.cover_version ? `${base}?v=${video.cover_version}` : base
}

function loadRecentMoveDirs(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_MOVE_DIRS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 5)
  } catch {
    return []
  }
}

function saveRecentMoveDir(dir: string, prev: string[]): string[] {
  const trimmed = dir.trim()
  if (!trimmed) return prev
  const lower = trimmed.toLowerCase()
  const next = [trimmed, ...prev.filter((item) => item.toLowerCase() !== lower)].slice(0, 5)
  try {
    localStorage.setItem(RECENT_MOVE_DIRS_KEY, JSON.stringify(next))
  } catch {
    // ignore storage quota errors
  }
  return next
}

function isValidSortField(val: string | null): val is VideoSortField {
  return VIDEO_SORT_OPTIONS.some((o) => o.value === val)
}

const SILENT_BROWSER_AUDIO_CODECS = new Set([
  'ac3',
  'eac3',
  'dts',
  'truehd',
  'mlp',
  'wmav1',
  'wmav2',
  'wmapro',
  'alac',
  'amr_nb',
  'amr_wb'
])

/** 用真实的隐藏 <video> 标签实测本机内置播放器能否解出画面（测试后立即释放文件句柄） */
function testVideoPlayableInBrowser(fileUrlPath: string, timeoutMs = 3500): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const el = document.createElement('video')
    el.muted = true
    el.playsInline = true
    el.preload = 'auto'
    let settled = false

    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      el.onloadeddata = null
      el.onerror = null
      try {
        el.pause()
        el.removeAttribute('src')
        el.load()
      } catch {
        /* ignore */
      }
      resolve(ok)
    }

    const timer = window.setTimeout(() => finish(false), timeoutMs)
    el.onloadeddata = () => {
      finish(el.videoWidth > 0 && el.videoHeight > 0)
    }
    el.onerror = () => finish(false)
    el.src = toMediaSrc(fileUrlPath)
  })
}

function formatProfileKey(item: IncompatibleLocalVideoItem): string {
  return `${item.ext}|${item.videoCodec}|${item.audioCodec}|${item.pixFmt}`
}

function formatProfileLabel(item: IncompatibleLocalVideoItem): string {
  const parts = [`.${item.ext || '?'}`]
  if (item.videoCodec) {
    parts.push(`${item.videoCodec.toUpperCase()}${item.pixFmt ? `/${item.pixFmt}` : ''}`)
  }
  if (item.audioCodec) parts.push(item.audioCodec.toUpperCase())
  return parts.join(' ')
}

export default function LocalVideosPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams()
  const [videos, setVideos] = useState<LocalVideoItem[]>([])
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [moving, setMoving] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  // 搜索与多维筛选
  const [search, setSearch] = useState(() => searchParams.get('q') || '')
  const deferredSearch = useDeferredValue(search)
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>(() => {
    const r = searchParams.get('rating')
    if (r === 'S' || r === 'A' || r === 'B' || r === 'C' || r === 'D' || r === 'unrated') return r
    return 'all'
  })
  const [analysisFilter, setAnalysisFilter] = useState<AnalysisFilter>('all')
  const [durationFilter, setDurationFilter] = useState<DurationFilter>('all')
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>('all')
  const [extFilter, setExtFilter] = useState<ExtFilter>('all')
  const [watchFilter, setWatchFilter] = useState<WatchFilter>('all')
  const [selectedTag, setSelectedTag] = useState(() => searchParams.get('tag') || '')
  const [randomSeed, setRandomSeed] = useState<number>(() => Math.floor(Math.random() * 1e9))
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState<boolean>(
    () => localStorage.getItem('hover_preview_enabled') !== '0'
  )

  // 视频排序 & 文件夹排序
  const [videoSortField, setVideoSortField] = useState<VideoSortField>(() => {
    const saved = localStorage.getItem('local_videos_sort_field')
    return isValidSortField(saved) ? saved : 'created_at'
  })
  const [videoSortOrder, setVideoSortOrder] = useState<VideoSortOrder>(() => {
    const saved = localStorage.getItem('local_videos_sort_order')
    return saved === 'ASC' ? 'ASC' : 'DESC'
  })
  const [selectedFolder, setSelectedFolder] = useState<string>('')
  const [folderViewMode, setFolderViewMode] = useState<'folders' | 'flat'>('folders')
  const [folderSortMode, setFolderSortMode] = useState<FolderSortMode>(() => {
    const saved = localStorage.getItem('local_videos_folder_sort')
    return saved === 'count_desc' || saved === 'count_asc' ? saved : 'name'
  })
  const [showFolderSidebar, setShowFolderSidebar] = useState(true)
  const [expandedTreePaths, setExpandedTreePaths] = useState<Set<string>>(new Set())

  // 后台状态与播放器
  const [stageMap, setStageMap] = useState<Record<number, string>>({})
  const [convertMap, setConvertMap] = useState<Record<number, { percent: number; detail: string }>>(
    {}
  )
  const [metaPending, setMetaPending] = useState(0)
  const [activeVideoId, setActiveVideoId] = useState<number | null>(null)
  const [convertTargets, setConvertTargets] = useState<number[] | null>(null)
  const [convertReplaceOriginal, setConvertReplaceOriginal] = useState(true)

  // 无限滚动分批渲染（8000+ 视频零卡顿）
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH_SIZE)
  const loadMoreRef = useRef<HTMLDivElement | null>(null)

  // 500ms 合并封面/元信息刷新缓冲，避免逐个触发整棵目录树重算
  const pendingMetaPatchRef = useRef<Map<number, LocalVideoItem>>(new Map())
  const metaFlushTimerRef = useRef<number | null>(null)

  // 多选、移出、重命名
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

  // 新增弹窗：重复检测、磁盘空间体检、不兼容格式扫描、快捷移动、同步根目录管理、批量标签
  const [duplicatesOpen, setDuplicatesOpen] = useState(false)
  const [duplicatesLoading, setDuplicatesLoading] = useState(false)
  const [duplicateResult, setDuplicateResult] = useState<LocalVideoDuplicateScanResult | null>(null)
  const [healthOpen, setHealthOpen] = useState(false)
  const [formatScanOpen, setFormatScanOpen] = useState(false)
  const [formatScanning, setFormatScanning] = useState(false)
  const [formatScanProgress, setFormatScanProgress] = useState<{
    scanned: number
    total: number
    found: number
  } | null>(null)
  const [formatScanResult, setFormatScanResult] = useState<IncompatibleScanResult | null>(null)
  const [formatVerifyingText, setFormatVerifyingText] = useState('')
  const [verifiedPlayableFormats, setVerifiedPlayableFormats] = useState<string[]>([])
  const [convertedDoneIds, setConvertedDoneIds] = useState<Set<number>>(new Set())

  const [recentMoveDirs, setRecentMoveDirs] = useState<string[]>(() => loadRecentMoveDirs())
  const [movePrompt, setMovePrompt] = useState<{ ids: number[] } | null>(null)
  const moveResolveRef = useRef<((moved: boolean) => void) | null>(null)

  const [rootsOpen, setRootsOpen] = useState(false)
  const [rootsList, setRootsList] = useState<LocalVideoRootInfo[]>([])
  const [rootsBusy, setRootsBusy] = useState(false)

  const [batchTagOpen, setBatchTagOpen] = useState(false)
  const [batchTagBusy, setBatchTagBusy] = useState(false)
  const [batchRenameOpen, setBatchRenameOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [playlistTargets, setPlaylistTargets] = useState<{
    items: PlaylistItemRef[]
    title?: string
  } | null>(null)

  // 响应 URL 参数跳转（如 Ctrl+K 全局搜索直接定位并打开指定本地视频）
  useEffect(() => {
    const openIdStr = searchParams.get('openId')
    if (openIdStr) {
      const parsed = Number(openIdStr)
      if (Number.isFinite(parsed) && parsed > 0) {
        setActiveVideoId(parsed)
      }
      const next = new URLSearchParams(searchParams)
      next.delete('openId')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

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

  const flushMetaPatches = useCallback((): void => {
    if (metaFlushTimerRef.current !== null) {
      window.clearTimeout(metaFlushTimerRef.current)
      metaFlushTimerRef.current = null
    }
    if (pendingMetaPatchRef.current.size === 0) return
    const patches = pendingMetaPatchRef.current
    pendingMetaPatchRef.current = new Map()
    setVideos((prev) => {
      let changed = false
      const next = prev.map((v) => {
        const patch = patches.get(v.id)
        if (!patch) return v
        changed = true
        return patch
      })
      return changed ? next : prev
    })
  }, [])

  useEffect(() => {
    void loadVideos()
    const unsubscribe = window.api.localVideos.onProgress((event) => {
      if (event.formatScan) {
        setFormatScanProgress({
          scanned: event.formatScan.scanned,
          total: event.formatScan.total,
          found: event.formatScan.found
        })
        return
      }
      if (event.converting !== undefined || event.convertDone || event.convertError) {
        if (event.converting) {
          setConvertMap((prev) => ({
            ...prev,
            [event.id]: {
              percent: event.convertPercent ?? prev[event.id]?.percent ?? 0,
              detail: event.convertDetail ?? prev[event.id]?.detail ?? '转换中…'
            }
          }))
          return
        }
        setConvertMap((prev) => {
          if (!(event.id in prev)) return prev
          const next = { ...prev }
          delete next[event.id]
          return next
        })
        if (event.convertDone) {
          setConvertedDoneIds((prev) => new Set(prev).add(event.id))
          if (event.item) {
            const updated = event.item
            setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
            toast.success(`「${updated.title}」已转为通用 MP4`)
          } else if (event.convertedNewItem) {
            const created = event.convertedNewItem
            setVideos((prev) => [created, ...prev.filter((v) => v.id !== created.id)])
            toast.success(`已另存通用 MP4：「${created.title}」`)
          }
        } else if (event.convertError) {
          toast.error(`转码失败：${event.convertError}`)
        }
        return
      }
      if (event.metaUpdated) {
        const pending = event.metaPending ?? 0
        setMetaPending(pending)
        if (event.item) {
          pendingMetaPatchRef.current.set(event.item.id, event.item)
          if (pending === 0) {
            flushMetaPatches()
          } else if (metaFlushTimerRef.current === null) {
            metaFlushTimerRef.current = window.setTimeout(flushMetaPatches, 500)
          }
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
    return () => {
      unsubscribe()
      if (metaFlushTimerRef.current !== null) {
        window.clearTimeout(metaFlushTimerRef.current)
        metaFlushTimerRef.current = null
      }
    }
  }, [loadVideos, flushMetaPatches])

  const hasActiveFilter = Boolean(
    deferredSearch.trim() ||
      ratingFilter !== 'all' ||
      analysisFilter !== 'all' ||
      durationFilter !== 'all' ||
      qualityFilter !== 'all' ||
      extFilter !== 'all' ||
      watchFilter !== 'all' ||
      selectedTag
  )

  const clearAllFilters = (): void => {
    setSearch('')
    setRatingFilter('all')
    setAnalysisFilter('all')
    setDurationFilter('all')
    setQualityFilter('all')
    setExtFilter('all')
    setWatchFilter('all')
    setSelectedTag('')
  }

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

      if (durationFilter === 'short' && !(v.duration > 0 && v.duration < 60)) return false
      if (durationFilter === 'medium' && !(v.duration >= 60 && v.duration <= 600)) return false
      if (durationFilter === 'long' && !(v.duration > 600)) return false

      if (qualityFilter === 'portrait' && !(v.width > 0 && v.height > v.width)) return false
      if (qualityFilter === 'landscape' && !(v.width > 0 && v.height > 0 && v.width >= v.height)) {
        return false
      }
      if (
        qualityFilter === 'hd1080' &&
        !(Math.max(v.width, v.height) >= 1920 || Math.min(v.width, v.height) >= 1080)
      ) {
        return false
      }

      if (extFilter !== 'all') {
        const ext = getFileExt(v.file_path)
        if (extFilter === 'other') {
          if (ext === 'mp4' || ext === 'mov' || ext === 'mkv') return false
        } else if (ext !== extFilter) {
          return false
        }
      }

      if (selectedTag) {
        if (!v.manual_tags.includes(selectedTag) && !v.analysis_tags.includes(selectedTag)) {
          return false
        }
      }

      if (watchFilter === 'unwatched' && (v.play_count ?? 0) > 0) return false
      if (watchFilter === 'watched' && (v.play_count ?? 0) === 0) return false
      if (watchFilter === 'in_progress' && !(v.last_position > 3 && v.duration >= 60)) return false

      const q = deferredSearch.trim().toLowerCase()
      if (q) {
        const haystack = [
          v.title,
          v.folder,
          v.remark || '',
          v.manual_tags.join(' '),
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
    [
      deferredSearch,
      ratingFilter,
      analysisFilter,
      durationFilter,
      qualityFilter,
      extFilter,
      watchFilter,
      selectedTag
    ]
  )

  const sortVideosList = useCallback(
    (list: LocalVideoItem[]): LocalVideoItem[] => {
      if (list.length <= 1) return list
      if (videoSortField === 'random') {
        return [...list].sort(
          (a, b) => deterministicHash(a.id, randomSeed) - deterministicHash(b.id, randomSeed)
        )
      }
      const dir = videoSortOrder === 'ASC' ? 1 : -1
      return [...list].sort((a, b) => {
        let diff = 0
        if (videoSortField === 'created_at') {
          diff = (a.created_at - b.created_at) * dir
        } else if (videoSortField === 'file_size') {
          diff = (a.file_size - b.file_size) * dir
        } else if (videoSortField === 'duration') {
          diff = (a.duration - b.duration) * dir
        } else if (videoSortField === 'title') {
          diff =
            a.title.localeCompare(b.title, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }) *
            dir
        } else if (videoSortField === 'analysis_content_level') {
          const aNull = a.analysis_content_level == null
          const bNull = b.analysis_content_level == null
          if (aNull !== bNull) return aNull ? 1 : -1
          diff = ((a.analysis_content_level ?? 0) - (b.analysis_content_level ?? 0)) * dir
        } else if (videoSortField === 'rating') {
          const ar = ratingRank(a.rating)
          const br = ratingRank(b.rating)
          if ((ar === 0) !== (br === 0)) return ar === 0 ? 1 : -1
          diff = (ar - br) * dir
        } else if (videoSortField === 'last_played_at') {
          const ap = a.last_played_at || 0
          const bp = b.last_played_at || 0
          if ((ap === 0) !== (bp === 0)) return ap === 0 ? 1 : -1
          diff = (ap - bp) * dir
        } else if (videoSortField === 'play_count') {
          diff = ((a.play_count || 0) - (b.play_count || 0)) * dir
        }
        return diff !== 0 ? diff : b.id - a.id
      })
    },
    [videoSortField, videoSortOrder, randomSeed]
  )

  const handleChangeVideoSortField = (field: VideoSortField): void => {
    setVideoSortField(field)
    localStorage.setItem('local_videos_sort_field', field)
  }

  const handleToggleVideoSortOrder = (): void => {
    setVideoSortOrder((prev) => {
      const next: VideoSortOrder = prev === 'DESC' ? 'ASC' : 'DESC'
      localStorage.setItem('local_videos_sort_order', next)
      return next
    })
  }

  const folderTree = useMemo(
    () => buildFolderTree(videos, folderSortMode),
    [videos, folderSortMode]
  )

  const handleChangeFolderSort = (mode: FolderSortMode): void => {
    setFolderSortMode(mode)
    localStorage.setItem('local_videos_folder_sort', mode)
  }

  // 所有已有目录统计（供「快捷移动」弹窗搜索）
  const knownDirs = useMemo(() => {
    const counts = new Map<string, { path: string; count: number }>()
    for (const v of videos) {
      if (!v.folder) continue
      const key = v.folder.toLowerCase()
      const existing = counts.get(key)
      if (existing) existing.count += 1
      else counts.set(key, { path: v.folder, count: 1 })
    }
    return Array.from(counts.values()).sort(
      (a, b) => b.count - a.count || a.path.localeCompare(b.path, 'zh-Hans-CN')
    )
  }, [videos])

  // 热门标签统计（合并手动标签与 AI 标签）
  const popularTags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const v of videos) {
      const seen = new Set<string>()
      for (const t of v.manual_tags) {
        if (t && !seen.has(t)) {
          seen.add(t)
          counts.set(t, (counts.get(t) ?? 0) + 1)
        }
      }
      for (const t of v.analysis_tags) {
        if (t && !seen.has(t)) {
          seen.add(t)
          counts.set(t, (counts.get(t) ?? 0) + 1)
        }
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .slice(0, 30)
      .map(([tag, count]) => ({ tag, count }))
  }, [videos])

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
    return sortVideosList(base.filter(matchesNonFolderFilters))
  }, [currentFolderNode, videos, matchesNonFolderFilters, sortVideosList])

  const currentSubFolders = useMemo(
    () => (currentFolderNode ? currentFolderNode.children : folderTree.roots),
    [currentFolderNode, folderTree.roots]
  )

  const currentDirectVideos = useMemo(() => {
    const direct = currentFolderNode ? currentFolderNode.directVideos : folderTree.looseVideos
    return sortVideosList(direct.filter(matchesNonFolderFilters))
  }, [currentFolderNode, folderTree.looseVideos, matchesNonFolderFilters, sortVideosList])

  // 是否以「文件夹收纳卡片」形态渲染（有筛选/搜索或切到平铺视图时直接平铺匹配视频）
  const showFolderCards =
    folderViewMode === 'folders' &&
    !hasActiveFilter &&
    videoSortField !== 'random' &&
    currentSubFolders.length > 0

  // 当前界面可见的视频列表（用于播放器 ←/→ 切换、全选当前、Shift 区间连选）
  const filteredVideos = showFolderCards ? currentDirectVideos : scopedVideos

  // 切换目录/筛选/排序时重置分批渲染数量并滚回顶部
  useEffect(() => {
    setVisibleCount(PAGE_BATCH_SIZE)
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0
    }
  }, [
    selectedFolder,
    deferredSearch,
    ratingFilter,
    analysisFilter,
    durationFilter,
    qualityFilter,
    extFilter,
    watchFilter,
    selectedTag,
    videoSortField,
    videoSortOrder,
    randomSeed,
    folderViewMode
  ])

  const visibleVideos = useMemo(
    () => filteredVideos.slice(0, visibleCount),
    [filteredVideos, visibleCount]
  )
  const hasMoreVideos = visibleCount < filteredVideos.length

  // IntersectionObserver 自动加载下一批 80 张卡片
  useEffect(() => {
    if (!hasMoreVideos) return
    const sentinel = loadMoreRef.current
    const root = mainScrollRef.current
    if (!sentinel || !root) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(prev + PAGE_BATCH_SIZE, filteredVideos.length))
        }
      },
      { root, rootMargin: '400px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMoreVideos, filteredVideos.length, showFolderCards])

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
        if (document.querySelector('[data-slot="dialog-content"]')) return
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

  const handleSyncFolders = async (singleRoot?: string): Promise<void> => {
    if (syncing) return
    setSyncing(true)
    try {
      const res = await window.api.localVideos.syncFolders(singleRoot)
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
      if (res.targetDir) {
        setRecentMoveDirs((prev) => saveRecentMoveDir(res.targetDir, prev))
      }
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

  // 打开快捷移动弹窗（返回 Promise<boolean> 供播放器移动后恢复句柄使用）
  const openMoveDialog = (ids: number[]): Promise<boolean> => {
    if (ids.length === 0 || moving) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      moveResolveRef.current = resolve
      setMovePrompt({ ids })
    })
  }

  const closeMoveDialog = (moved: boolean): void => {
    setMovePrompt(null)
    const resolve = moveResolveRef.current
    moveResolveRef.current = null
    resolve?.(moved)
  }

  const handleSelectMoveTargetDir = async (dir: string): Promise<void> => {
    const ids = movePrompt?.ids ?? []
    if (ids.length === 0) {
      closeMoveDialog(false)
      return
    }
    const moved = await handleMoveIds(ids, dir)
    closeMoveDialog(moved)
  }

  const handleBrowseOtherMoveDir = async (): Promise<void> => {
    const ids = movePrompt?.ids ?? []
    setMovePrompt(null)
    if (ids.length === 0) {
      closeMoveDialog(false)
      return
    }
    const moved = await handleMoveIds(ids)
    const resolve = moveResolveRef.current
    moveResolveRef.current = null
    resolve?.(moved)
  }

  // 重复视频检测
  const scanDuplicates = useCallback(async (): Promise<void> => {
    setDuplicatesLoading(true)
    try {
      const res = await window.api.localVideos.findDuplicates()
      setDuplicateResult(res)
    } catch (error) {
      toast.error(`查找重复视频失败：${(error as Error).message}`)
    } finally {
      setDuplicatesLoading(false)
    }
  }, [])

  const openDuplicatesDialog = (): void => {
    setDuplicatesOpen(true)
    void scanDuplicates()
  }

  const handleRemoveDuplicates = async (ids: number[], deleteDisk: boolean): Promise<void> => {
    try {
      const count = await window.api.localVideos.remove(ids, deleteDisk)
      const idSet = new Set(ids)
      setVideos((prev) => prev.filter((v) => !idSet.has(v.id)))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        ids.forEach((id) => next.delete(id))
        return next
      })
      if (activeVideoId !== null && idSet.has(activeVideoId)) {
        setActiveVideoId(null)
      }
      toast.success(
        deleteDisk ? `已删除 ${count} 个重复视频文件` : `已从列表移出 ${count} 个重复视频`
      )
      await scanDuplicates()
    } catch (error) {
      toast.error(`清理重复视频失败：${(error as Error).message}`)
    }
  }

  const handleRemoveFromHealth = async (ids: number[], deleteDisk: boolean): Promise<void> => {
    try {
      const count = await window.api.localVideos.remove(ids, deleteDisk)
      const idSet = new Set(ids)
      setVideos((prev) => prev.filter((v) => !idSet.has(v.id)))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        ids.forEach((id) => next.delete(id))
        return next
      })
      if (activeVideoId !== null && idSet.has(activeVideoId)) {
        setActiveVideoId(null)
      }
      toast.success(
        deleteDisk ? `已永久删除 ${count} 个视频文件` : `已从列表移出 ${count} 个视频`
      )
    } catch (error) {
      toast.error(`清理失败：${(error as Error).message}`)
    }
  }

  // 同步根目录管理
  const refreshRoots = useCallback(async (): Promise<void> => {
    try {
      const list = await window.api.localVideos.getRoots()
      setRootsList(list)
    } catch (error) {
      toast.error(`读取同步目录失败：${(error as Error).message}`)
    }
  }, [])

  const openRootsDialog = (): void => {
    setRootsOpen(true)
    void refreshRoots()
  }

  const handleAddSyncRoot = async (): Promise<void> => {
    setRootsBusy(true)
    try {
      await handleImportFolder()
      await refreshRoots()
    } finally {
      setRootsBusy(false)
    }
  }

  const handleSyncSingleRoot = async (rootPath: string): Promise<void> => {
    setRootsBusy(true)
    try {
      await handleSyncFolders(rootPath)
      await refreshRoots()
    } finally {
      setRootsBusy(false)
    }
  }

  const handleRemoveSyncRoot = async (rootPath: string): Promise<void> => {
    setRootsBusy(true)
    try {
      await window.api.localVideos.removeRoot(rootPath)
      toast.success(`已移除同步根目录：${folderBasename(rootPath) || rootPath}`)
      await refreshRoots()
    } catch (error) {
      toast.error(`移除根目录失败：${(error as Error).message}`)
    } finally {
      setRootsBusy(false)
    }
  }

  // 手动标签、备注与截取封面
  const handleUpdateManualTags = async (id: number, tags: string[]): Promise<void> => {
    try {
      const updated = await window.api.localVideos.setManualTags(id, tags)
      setVideos((prev) =>
        prev.map((v) => (v.id === id ? { ...v, manual_tags: updated?.manual_tags ?? tags } : v))
      )
    } catch (error) {
      toast.error(`保存标签失败：${(error as Error).message}`)
    }
  }

  const handleBatchAddTags = async (tags: string[]): Promise<void> => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0 || tags.length === 0 || batchTagBusy) return
    setBatchTagBusy(true)
    try {
      await window.api.localVideos.batchAddTags(ids, tags)
      const idSet = new Set(ids)
      setVideos((prev) =>
        prev.map((v) => {
          if (!idSet.has(v.id)) return v
          const merged = Array.from(new Set([...v.manual_tags, ...tags]))
          return { ...v, manual_tags: merged }
        })
      )
      setBatchTagOpen(false)
      toast.success(`已为 ${ids.length} 个视频添加 ${tags.length} 个标签`)
    } catch (error) {
      toast.error(`批量添加标签失败：${(error as Error).message}`)
    } finally {
      setBatchTagBusy(false)
    }
  }

  const handleUpdateRemark = async (id: number, remark: string): Promise<void> => {
    try {
      await window.api.localVideos.setRemark(id, remark)
      setVideos((prev) => prev.map((v) => (v.id === id ? { ...v, remark } : v)))
      toast.success(remark.trim() ? '备注已保存' : '备注已清空')
    } catch (error) {
      toast.error(`保存备注失败：${(error as Error).message}`)
    }
  }

  const handleSetCoverAtTime = async (id: number, seconds: number): Promise<void> => {
    try {
      const updated = await window.api.localVideos.setCoverAtTime(id, seconds)
      setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
      toast.success(`已将 ${fmtTime(seconds)} 处画面设为封面`)
    } catch (error) {
      toast.error(`截取封面失败：${(error as Error).message}`)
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

  const handleConvertIds = async (ids: number[], replaceOriginal: boolean): Promise<void> => {
    if (ids.length === 0) return
    try {
      const res = await window.api.localVideos.convertToMp4(ids, replaceOriginal)
      if (res.started > 0) {
        toast.success(`已加入通用 MP4 转换队列（${res.started} 个视频）`)
      } else {
        toast.info('选中的视频已在转换中')
      }
    } catch (error) {
      toast.error(`启动转换失败：${(error as Error).message}`)
    }
  }

  const handleStopConvert = async (): Promise<void> => {
    try {
      await window.api.localVideos.stopConvert()
      toast.info('正在取消转码…')
    } catch (error) {
      toast.error(`取消失败：${(error as Error).message}`)
    }
  }

  const openConvertDialog = (ids: number[]): void => {
    setConvertReplaceOriginal(true)
    setConvertTargets(ids)
  }

  const runFormatScan = useCallback(async (forceRescan = false): Promise<void> => {
    setFormatScanning(true)
    setFormatScanProgress(null)
    setFormatVerifyingText('')
    setVerifiedPlayableFormats([])
    setConvertedDoneIds(new Set())
    try {
      // 1) 从 SQLite 编码缓存秒级拉出所有非标准 8-bit H.264 MP4 候选（绝不重扫已缓存的 8000 条）
      const raw = await window.api.localVideos.scanIncompatible(forceRescan)
      setFormatScanning(false)

      if (raw.items.length === 0) {
        setFormatScanResult(raw)
        return
      }

      // 2) 按「封装 + 视频编码 + 音频编码 + 色深」去重，每种格式抽样 1 个用真实隐藏 <video> 实测能否播放
      const sampleByProfile = new Map<string, IncompatibleLocalVideoItem>()
      for (const item of raw.items) {
        if (!item.videoCodec) continue
        if (item.audioCodec && SILENT_BROWSER_AUDIO_CODECS.has(item.audioCodec.toLowerCase())) {
          continue
        }
        const key = formatProfileKey(item)
        if (!sampleByProfile.has(key)) sampleByProfile.set(key, item)
      }

      const entries = Array.from(sampleByProfile.entries())
      const playableKeys = new Set<string>()
      const playableLabels: string[] = []
      let tested = 0
      const concurrency = 4
      let cursor = 0

      if (entries.length > 0) {
        setFormatVerifyingText(`正在抽样实测 ${entries.length} 种编码组合（0 / ${entries.length}）…`)
        await Promise.all(
          Array.from({ length: Math.min(concurrency, entries.length) }, async () => {
            while (cursor < entries.length) {
              const [key, sample] = entries[cursor++]
              const ok = await testVideoPlayableInBrowser(sample.file_url_path)
              tested++
              setFormatVerifyingText(
                `正在抽样实测 ${entries.length} 种编码组合（${tested} / ${entries.length}）…`
              )
              if (ok) {
                playableKeys.add(key)
                playableLabels.push(formatProfileLabel(sample))
              }
            }
          })
        )
      }

      const filtered = raw.items.filter((item) => !playableKeys.has(formatProfileKey(item)))
      const remuxCount = filtered.filter((i) => i.recommendedMode === 'remux').length
      setVerifiedPlayableFormats(playableLabels)
      setFormatScanResult({
        ...raw,
        items: filtered,
        remuxCount,
        transcodeCount: filtered.length - remuxCount
      })
    } catch (error) {
      toast.error(`扫描不兼容格式失败：${(error as Error).message}`)
    } finally {
      setFormatScanning(false)
      setFormatVerifyingText('')
    }
  }, [])

  /** 逐条用真实隐藏 <video> 试播当前结果中的每一条，把能正常出画的彻底剔除 */
  const handleVerifyAllFormatItems = useCallback(async (): Promise<void> => {
    if (!formatScanResult || formatScanResult.items.length === 0) return
    const list = formatScanResult.items.filter((i) => !convertedDoneIds.has(i.id))
    if (list.length === 0) return

    const playableIds = new Set<number>()
    let tested = 0
    let cursor = 0
    setFormatVerifyingText(`正在逐条实测可播性（0 / ${list.length}）…`)
    try {
      await Promise.all(
        Array.from({ length: Math.min(4, list.length) }, async () => {
          while (cursor < list.length) {
            const item = list[cursor++]
            const audioUnsafe =
              item.audioCodec && SILENT_BROWSER_AUDIO_CODECS.has(item.audioCodec.toLowerCase())
            if (!audioUnsafe) {
              const ok = await testVideoPlayableInBrowser(item.file_url_path)
              if (ok) playableIds.add(item.id)
            }
            tested++
            setFormatVerifyingText(
              `正在逐条实测可播性（${tested} / ${list.length}，已排除 ${playableIds.size} 个可播）…`
            )
          }
        })
      )
      const remaining = formatScanResult.items.filter((item) => !playableIds.has(item.id))
      const remuxCount = remaining.filter((i) => i.recommendedMode === 'remux').length
      setFormatScanResult({
        ...formatScanResult,
        items: remaining,
        remuxCount,
        transcodeCount: remaining.length - remuxCount
      })
      toast.success(
        playableIds.size > 0
          ? `实测完成：已排除 ${playableIds.size} 个可正常播放的视频，剩余 ${remaining.length} 个确实需转换`
          : '实测完成：列表中剩余视频均无法直接播放'
      )
    } finally {
      setFormatVerifyingText('')
    }
  }, [formatScanResult, convertedDoneIds])

  const openFormatScanDialog = (): void => {
    setFormatScanOpen(true)
    void runFormatScan(false)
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

  const renderVideoGrid = (list: LocalVideoItem[]): React.JSX.Element => (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-4">
        {list.map((video) => (
          <LocalVideoCard
            key={video.id}
            video={video}
            isSelected={selectedIds.has(video.id)}
            multiSelectMode={selectedIds.size > 0}
            hoverPreviewEnabled={hoverPreviewEnabled}
            stageText={stageMap[video.id]}
            convertPercent={convertMap[video.id]?.percent}
            onClick={handleCardClick}
            onPlay={(id) => setActiveVideoId(id)}
            onRate={(id, rating) => void handleRateSingle(id, rating)}
            onAnalyze={(id) => void handleAnalyzeIds([id])}
            onConvert={(id) => openConvertDialog([id])}
            onAddToPlaylist={(v) =>
              setPlaylistTargets({
                items: [{ itemType: 'local', itemId: v.id }],
                title: v.title
              })
            }
            onRename={openRenameVideoDialog}
            onMove={(id) => void openMoveDialog([id])}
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
      {hasMoreVideos && (
        <div
          ref={loadMoreRef}
          data-no-marquee
          className="mt-4 flex items-center justify-center gap-3 py-3 text-xs text-[var(--text-tertiary)]"
        >
          <span>
            已显示 {visibleVideos.length} / {filteredVideos.length} 个视频
          </span>
          <button
            type="button"
            onClick={() =>
              setVisibleCount((prev) => Math.min(prev + PAGE_BATCH_SIZE, filteredVideos.length))
            }
            className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
          >
            加载更多
          </button>
        </div>
      )}
    </>
  )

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
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-[var(--border)] bg-[var(--surface)] px-6 pb-3 pt-[18px]">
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
            {Object.keys(convertMap).length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FF9500]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#C96B00]">
                <Loader2 size={11} className="animate-spin" />
                正在转通用 MP4（{Object.keys(convertMap).length} 个）
                <button
                  type="button"
                  onClick={() => void handleStopConvert()}
                  className="ml-0.5 underline hover:text-[#FF3B30]"
                >
                  取消
                </button>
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
            <div className="flex items-center">
              <Button
                variant="outline"
                size="sm"
                disabled={syncing || videos.length === 0}
                onClick={() => void handleSyncFolders()}
                className="h-8 gap-1.5 rounded-r-none border-[var(--border)] text-xs"
                title="重新扫描已导入目录：自动识别移动的视频并保留评级/AI分析，补入新视频"
              >
                <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
                {syncing ? '同步中…' : '同步目录'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={openRootsDialog}
                className="h-8 rounded-l-none border-l-0 border-[var(--border)] px-2 text-xs"
                title="管理同步根目录"
              >
                <Settings size={13} />
              </Button>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={videos.length < 2}
              onClick={openDuplicatesDialog}
              className="h-8 gap-1.5 border-[var(--border)] text-xs"
              title="按文件大小与指纹查找完全相同的重复视频"
            >
              <Copy size={13} />
              查找重复
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={videos.length === 0}
              onClick={() => setHealthOpen(true)}
              className="h-8 gap-1.5 border-[var(--border)] text-xs"
              title="查看各目录磁盘占用、超大视频、低清/极短片段与异常失效记录"
            >
              <HardDrive size={13} />
              空间体检
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={videos.length === 0}
              onClick={openFormatScanDialog}
              className="h-8 gap-1.5 border-[var(--border)] text-xs"
              title="自动查找非通用格式（HEVC / 10-bit / AC-3 / MOV / MKV 等）并一键批量转为通用 MP4"
            >
              <ScanSearch size={13} />
              格式检测
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={videos.length === 0}
              onClick={() => setArchiveOpen(true)}
              className="h-8 gap-1.5 border-[var(--border)] text-xs"
              title="按评级 / 标签一键复制到移动硬盘或归档整理目录"
            >
              <FolderArchive size={13} />
              归档整理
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

        {/* Filter bar row 1: search + rating + analysis + view/folder controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索文件名、目录、备注或标签…"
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
                    { value: 'name', label: '目录按名称' },
                    { value: 'count_desc', label: '视频多→少' },
                    { value: 'count_asc', label: '视频少→多' }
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

        {/* Filter bar row 2: video sort + duration / orientation / ext filters + tag chips */}
        {videos.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* 视频排序 */}
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-[var(--text-tertiary)]">排序</span>
              <select
                value={videoSortField}
                onChange={(e) => handleChangeVideoSortField(e.target.value as VideoSortField)}
                className="h-7 rounded-[6px] border border-[var(--border)] bg-white px-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                {VIDEO_SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {videoSortField === 'random' ? (
                <button
                  type="button"
                  onClick={() => setRandomSeed(Math.floor(Math.random() * 1e9))}
                  className="flex h-7 items-center gap-1 rounded-[6px] border border-[#0A84FF]/40 bg-[#E8F0FE] px-2 text-[11px] font-medium text-[#0A84FF] hover:bg-[#D2E3FC]"
                  title="重新洗牌换一批随机顺序"
                >
                  <Shuffle size={12} />
                  换一批
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleToggleVideoSortOrder}
                  className="flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border)] bg-white px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
                  title={videoSortOrder === 'DESC' ? '当前降序，点击切换升序' : '当前升序，点击切换降序'}
                >
                  {videoSortOrder === 'DESC' ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
                  {videoSortOrder === 'DESC' ? '降序' : '升序'}
                </button>
              )}
            </div>

            <span className="h-4 w-px bg-[var(--border)]" />

            {/* 观看状态 */}
            <select
              value={watchFilter}
              onChange={(e) => setWatchFilter(e.target.value as WatchFilter)}
              className={`h-7 rounded-[6px] border px-2 text-xs focus:outline-none ${
                watchFilter !== 'all'
                  ? 'border-[#0A84FF]/40 bg-[#E8F0FE] font-medium text-[#0A84FF]'
                  : 'border-[var(--border)] bg-white text-[var(--text-secondary)]'
              }`}
              aria-label="按观看记录筛选"
            >
              <option value="all">全部观看状态</option>
              <option value="unwatched">从未看过</option>
              <option value="watched">已看过</option>
              <option value="in_progress">未看完（有续播）</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setHoverPreviewEnabled((prev) => {
                  const next = !prev
                  localStorage.setItem('hover_preview_enabled', next ? '1' : '0')
                  return next
                })
              }}
              className={`flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] transition-colors ${
                hoverPreviewEnabled
                  ? 'border-[#0A84FF]/40 bg-[#E8F0FE] font-medium text-[#0A84FF]'
                  : 'border-[var(--border)] bg-white text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
              }`}
              title="鼠标悬停视频卡片 0.5 秒自动静音预览，横向移动可快速扫帧"
            >
              <Eye size={12} />
              悬停预览
            </button>

            <span className="h-4 w-px bg-[var(--border)]" />

            {/* 时长 */}
            <select
              value={durationFilter}
              onChange={(e) => setDurationFilter(e.target.value as DurationFilter)}
              className={`h-7 rounded-[6px] border px-2 text-xs focus:outline-none ${
                durationFilter !== 'all'
                  ? 'border-[#0A84FF]/40 bg-[#E8F0FE] font-medium text-[#0A84FF]'
                  : 'border-[var(--border)] bg-white text-[var(--text-secondary)]'
              }`}
              aria-label="按时长筛选"
            >
              <option value="all">全部时长</option>
              <option value="short">短视频 (&lt;1分钟)</option>
              <option value="medium">中视频 (1-10分钟)</option>
              <option value="long">长视频 (&gt;10分钟)</option>
            </select>

            {/* 方向与清晰度 */}
            <select
              value={qualityFilter}
              onChange={(e) => setQualityFilter(e.target.value as QualityFilter)}
              className={`h-7 rounded-[6px] border px-2 text-xs focus:outline-none ${
                qualityFilter !== 'all'
                  ? 'border-[#0A84FF]/40 bg-[#E8F0FE] font-medium text-[#0A84FF]'
                  : 'border-[var(--border)] bg-white text-[var(--text-secondary)]'
              }`}
              aria-label="按画幅与清晰度筛选"
            >
              <option value="all">全部画幅</option>
              <option value="portrait">竖屏</option>
              <option value="landscape">横屏</option>
              <option value="hd1080">1080p 及以上</option>
            </select>

            {/* 格式 */}
            <select
              value={extFilter}
              onChange={(e) => setExtFilter(e.target.value as ExtFilter)}
              className={`h-7 rounded-[6px] border px-2 text-xs focus:outline-none ${
                extFilter !== 'all'
                  ? 'border-[#0A84FF]/40 bg-[#E8F0FE] font-medium text-[#0A84FF]'
                  : 'border-[var(--border)] bg-white text-[var(--text-secondary)]'
              }`}
              aria-label="按格式筛选"
            >
              <option value="all">全部格式</option>
              <option value="mp4">MP4</option>
              <option value="mov">MOV</option>
              <option value="mkv">MKV</option>
              <option value="other">其他格式</option>
            </select>

            {popularTags.length > 0 && (
              <>
                <span className="h-4 w-px bg-[var(--border)]" />
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5">
                  <Tag size={12} className="shrink-0 text-[var(--text-tertiary)]" />
                  {popularTags.slice(0, 14).map(({ tag, count }) => {
                    const active = selectedTag === tag
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setSelectedTag(active ? '' : tag)}
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                          active
                            ? 'bg-[#0A84FF] font-medium text-white'
                            : 'bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:bg-[#E8F0FE] hover:text-[#0A84FF]'
                        }`}
                      >
                        {tag}
                        <span className="ml-1 opacity-70">{count}</span>
                      </button>
                    )
                  })}
                </div>
              </>
            )}

            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="ml-auto shrink-0 rounded-md px-2 py-1 text-[11px] text-[#0A84FF] hover:bg-[#E8F0FE]"
              >
                清空筛选 ({scopedVideos.length})
              </button>
            )}
          </div>
        )}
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
                      {renderVideoGrid(visibleVideos)}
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
                      试试清空搜索词或调整评级 / 时长 / 画幅 / 格式 / 标签筛选
                    </p>
                    {hasActiveFilter && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={clearAllFilters}
                        className="mt-3 h-7 text-xs"
                      >
                        清空全部筛选
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                renderVideoGrid(visibleVideos)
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
                className={`h-7 min-w-7 rounded-md border px-2 text-xs font-bold transition hover:opacity-90 disabled:opacity-50 ${RATING_BADGE_CLASSES[tier].badge}`}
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
              variant="outline"
              size="sm"
              onClick={() => setBatchTagOpen(true)}
              className="h-7 gap-1 border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <Tag size={12} />
              加标签
            </Button>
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
              onClick={() =>
                setPlaylistTargets({
                  items: Array.from(selectedIds).map((id) => ({ itemType: 'local', itemId: id }))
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
              onClick={() => setBatchRenameOpen(true)}
              className="h-7 gap-1 border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <PencilLine size={12} />
              批量重命名
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setArchiveOpen(true)}
              className="h-7 gap-1 border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <FolderArchive size={12} />
              归档导出
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openConvertDialog(Array.from(selectedIds))}
              className="h-7 gap-1 border-[var(--border)] bg-white px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
            >
              <RefreshCw size={12} />
              转通用 MP4
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={moving}
              onClick={() => void openMoveDialog(Array.from(selectedIds))}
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
          convertState={convertMap[activeVideo.id]}
          onClose={() => setActiveVideoId(null)}
          onSelectVideo={(id) => setActiveVideoId(id)}
          onRate={(rating) => void handleRateSingle(activeVideo.id, rating)}
          onUpdateManualTags={(tags) => handleUpdateManualTags(activeVideo.id, tags)}
          onUpdateRemark={(remark) => handleUpdateRemark(activeVideo.id, remark)}
          onSetCoverAtTime={(seconds) => handleSetCoverAtTime(activeVideo.id, seconds)}
          onAnalyze={() => void handleAnalyzeIds([activeVideo.id])}
          onStopAnalysis={() => void handleStopAnalysis()}
          onConvertToMp4={(replaceOriginal) =>
            void handleConvertIds([activeVideo.id], replaceOriginal)
          }
          onStopConvert={() => void handleStopConvert()}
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
          onMove={() => openMoveDialog([activeVideo.id])}
          onRename={(newTitle) => handleRenameVideoDirect(activeVideo.id, newTitle)}
          onRequestRemove={() => openRemoveDialog([activeVideo.id])}
          onPlayed={(id, stats) =>
            setVideos((prev) =>
              prev.map((v) =>
                v.id === id
                  ? { ...v, play_count: stats.play_count, last_played_at: stats.last_played_at }
                  : v
              )
            )
          }
        />
      )}

      {/* 批量重命名弹窗 */}
      <BatchRenameDialog
        open={batchRenameOpen}
        onOpenChange={setBatchRenameOpen}
        targets={videos.filter((v) => selectedIds.has(v.id))}
        onCompleted={() => loadVideos(true)}
      />

      {/* 按评级/标签一键归档整理弹窗 */}
      <ArchiveByRuleDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        selectedVideos={videos.filter((v) => selectedIds.has(v.id))}
        filteredVideos={filteredVideos}
        allVideos={videos}
        onCompleted={() => loadVideos(true)}
      />

      {/* 加入跨库播单弹窗 */}
      <AddToPlaylistDialog
        open={Boolean(playlistTargets)}
        onOpenChange={(open) => {
          if (!open) setPlaylistTargets(null)
        }}
        items={playlistTargets?.items ?? []}
        title={playlistTargets?.title}
      />

      {/* 重复视频检测与清理弹窗 */}
      <DuplicatesDialog
        open={duplicatesOpen}
        onOpenChange={setDuplicatesOpen}
        loading={duplicatesLoading}
        result={duplicateResult}
        onRescan={() => void scanDuplicates()}
        onRemove={handleRemoveDuplicates}
      />

      {/* 磁盘空间体检（目录排行 / 大文件 / 低画质 / 异常清理） */}
      <DiskHealthDialog
        open={healthOpen}
        onOpenChange={setHealthOpen}
        videos={videos}
        onEnterFolder={(path) => {
          clearAllFilters()
          enterFolder(path)
        }}
        onPlayVideo={(id) => setActiveVideoId(id)}
        onOpenExternal={(id) =>
          void window.api.localVideos
            .openExternal(id)
            .catch((e) => toast.error(`打开外部播放器失败：${(e as Error).message}`))
        }
        onOpenFolder={(id) =>
          void window.api.localVideos
            .openFolder(id)
            .catch((e) => toast.error((e as Error).message))
        }
        onRemove={handleRemoveFromHealth}
      />

      {/* 不兼容格式自动检测与批量转码弹窗 */}
      <FormatScanDialog
        open={formatScanOpen}
        onOpenChange={(next) => {
          if (!next && formatScanning) {
            void window.api.localVideos.stopScanIncompatible()
          }
          setFormatScanOpen(next)
        }}
        scanning={formatScanning}
        scanProgress={formatScanProgress}
        verifyingText={formatVerifyingText}
        verifiedPlayableFormats={verifiedPlayableFormats}
        result={formatScanResult}
        convertMap={convertMap}
        convertedDoneIds={convertedDoneIds}
        onStartScan={(force) => void runFormatScan(Boolean(force))}
        onStopScan={() => void window.api.localVideos.stopScanIncompatible()}
        onVerifyAllItems={() => void handleVerifyAllFormatItems()}
        onConvertIds={handleConvertIds}
        onStopConvert={() => void handleStopConvert()}
        onPlayVideo={(id) => setActiveVideoId(id)}
        onOpenExternal={(id) =>
          void window.api.localVideos
            .openExternal(id)
            .catch((e) => toast.error(`打开外部播放器失败：${(e as Error).message}`))
        }
        onOpenFolder={(id) =>
          void window.api.localVideos
            .openFolder(id)
            .catch((e) => toast.error((e as Error).message))
        }
      />

      {/* 快捷移动到文件夹弹窗 */}
      <MoveTargetDialog
        open={Boolean(movePrompt)}
        onOpenChange={(open) => {
          if (!open) closeMoveDialog(false)
        }}
        count={movePrompt?.ids.length ?? 0}
        recentDirs={recentMoveDirs}
        knownDirs={knownDirs}
        busy={moving}
        onSelectDir={(dir) => void handleSelectMoveTargetDir(dir)}
        onBrowseOther={() => void handleBrowseOtherMoveDir()}
      />

      {/* 同步根目录管理弹窗 */}
      <SyncRootsDialog
        open={rootsOpen}
        onOpenChange={setRootsOpen}
        roots={rootsList}
        busy={rootsBusy || syncing || importing}
        onAddRoot={() => void handleAddSyncRoot()}
        onSyncRoot={(rootPath) => void handleSyncSingleRoot(rootPath)}
        onRemoveRoot={(rootPath) => void handleRemoveSyncRoot(rootPath)}
      />

      {/* 批量添加手动标签弹窗 */}
      <BatchTagDialog
        open={batchTagOpen}
        onOpenChange={setBatchTagOpen}
        count={selectedIds.size}
        suggestedTags={popularTags.map((t) => t.tag)}
        busy={batchTagBusy}
        onConfirm={handleBatchAddTags}
      />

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

      {/* 转为通用 MP4 确认弹窗 */}
      <Dialog
        open={Boolean(convertTargets)}
        onOpenChange={(open) => {
          if (!open) setConvertTargets(null)
        }}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>转为通用 MP4（H.264 + AAC）</DialogTitle>
            <DialogDescription>
              将对选中的 {convertTargets?.length ?? 0}{' '}
              个视频自动检测编码：本身为 8-bit H.264 的文件将极速无损转封装，HEVC / 10-bit / 其他编码将优先使用显卡硬件加速转码。
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3 py-2.5 text-xs text-[var(--text-primary)]">
            <Checkbox
              checked={convertReplaceOriginal}
              onCheckedChange={(checked) => setConvertReplaceOriginal(Boolean(checked))}
            />
            <span>
              转换成功后替换原文件（自动保留所有评级、标签与 AI 分析，不占双份磁盘空间；取消勾选则保留原文件并另存新 MP4）
            </span>
          </label>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setConvertTargets(null)}>
              取消
            </Button>
            <Button
              onClick={() => {
                const ids = convertTargets ?? []
                setConvertTargets(null)
                void handleConvertIds(ids, convertReplaceOriginal)
              }}
              className="bg-[#0A84FF] text-white hover:bg-[#0060D5]"
            >
              开始转换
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
  hoverPreviewEnabled,
  stageText,
  convertPercent,
  onClick,
  onPlay,
  onRate,
  onAnalyze,
  onConvert,
  onAddToPlaylist,
  onRename,
  onMove,
  onOpenFolder,
  onOpenExternal,
  onRemove
}: {
  video: LocalVideoItem
  isSelected: boolean
  multiSelectMode: boolean
  hoverPreviewEnabled: boolean
  stageText?: string
  convertPercent?: number
  onClick: (video: LocalVideoItem, event: React.MouseEvent) => void
  onPlay: (id: number) => void
  onRate: (id: number, rating: ManualRating) => void
  onAnalyze: (id: number) => void
  onConvert: (id: number) => void
  onAddToPlaylist: (video: LocalVideoItem) => void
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

  const mergedTags = useMemo(() => {
    const seen = new Set<string>()
    const list: { text: string; manual: boolean }[] = []
    for (const t of video.manual_tags) {
      if (t && !seen.has(t)) {
        seen.add(t)
        list.push({ text: t, manual: true })
      }
    }
    for (const t of video.analysis_tags) {
      if (t && !seen.has(t)) {
        seen.add(t)
        list.push({ text: t, manual: false })
      }
    }
    return list.slice(0, 3)
  }, [video.manual_tags, video.analysis_tags])

  const coverSrc = coverSrcWithVersion(video)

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
          <HoverVideoPreview
            src={!video.file_missing ? toMediaSrc(video.file_url_path) : null}
            poster={coverSrc || undefined}
            enabled={hoverPreviewEnabled && !video.file_missing && !multiSelectMode}
            className="relative aspect-video overflow-hidden rounded-lg bg-[#1D1D1F]"
          >
            {coverSrc ? (
              <img
                src={coverSrc}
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
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[4] h-12 bg-gradient-to-t from-black/65 to-transparent" />
            {video.duration > 0 && (
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-[5] rounded bg-black/55 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
                {fmtTime(video.duration)}
              </span>
            )}
            {video.last_position > 3 && video.duration >= 60 && (
              <span
                className="pointer-events-none absolute bottom-1.5 left-1.5 z-[5] rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-white/90"
                title={`上次看到 ${fmtTime(video.last_position)}`}
              >
                续播 {fmtTime(video.last_position)}
              </span>
            )}
            {video.file_missing ? (
              <span className="pointer-events-none absolute left-1.5 top-1.5 z-[5] flex items-center gap-1 rounded-md bg-[#FF9500]/95 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <CircleAlert size={10} />
                文件已丢失
              </span>
            ) : convertPercent !== undefined ? (
              <span className="pointer-events-none absolute left-1.5 top-1.5 z-[5] flex items-center gap-1 rounded-md bg-[#FF9500]/95 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <Loader2 size={10} className="animate-spin" />
                转码 {convertPercent}%
              </span>
            ) : isAnalyzing ? (
              <span className="pointer-events-none absolute left-1.5 top-1.5 z-[5] flex items-center gap-1 rounded-md bg-[#0A84FF]/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <Loader2 size={10} className="animate-spin" />
                {stageText || '分析中'}
              </span>
            ) : video.analysis_status === 'failed' ? (
              <span className="pointer-events-none absolute left-1.5 top-1.5 z-[5] flex items-center gap-1 rounded-md bg-[#FF3B30]/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <CircleAlert size={10} />
                分析失败
              </span>
            ) : null}
            {isSelected ? (
              <span className="pointer-events-none absolute right-1.5 top-1.5 z-[5] grid h-5 w-5 place-items-center rounded-full bg-[#0A84FF] text-white shadow">
                <Check size={12} strokeWidth={2.5} />
              </span>
            ) : multiSelectMode ? (
              <span className="pointer-events-none absolute right-1.5 top-1.5 z-[5] h-5 w-5 rounded-full border-2 border-white/85 bg-black/25" />
            ) : !hoverPreviewEnabled ? (
              <span className="pointer-events-none absolute inset-0 z-[5] grid place-items-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-white/90 text-[#1D1D1F]">
                  <Play size={18} className="ml-0.5" />
                </span>
              </span>
            ) : null}
          </HoverVideoPreview>

          <div className="flex min-w-0 flex-col gap-1 px-0.5">
            <div className="flex items-center gap-1">
              <p
                className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--text-primary)]"
                title={video.title}
              >
                {video.title}
              </p>
              {video.remark && (
                <span title={video.remark} className="shrink-0 text-[#0A84FF]">
                  <StickyNote size={11} />
                </span>
              )}
            </div>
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
            {mergedTags.length > 0 && (
              <div className="flex gap-1 overflow-hidden">
                {mergedTags.map((tag) => (
                  <span
                    key={tag.text}
                    className={`max-w-full truncate rounded px-1.5 py-0.5 text-[10px] ${
                      tag.manual
                        ? 'bg-[#E8F0FE] text-[#0A84FF]'
                        : 'bg-[var(--surface-muted)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {tag.text}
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
          disabled={video.file_missing}
          onClick={() => onConvert(video.id)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <RefreshCw size={13} className="mr-2" />
          转为通用 MP4…
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onAddToPlaylist(video)}
          className="h-7 rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:bg-[var(--surface-muted)]"
        >
          <ListPlus size={13} className="mr-2" />
          加入跨库播单…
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
