import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ExternalLink,
  Film,
  Folder,
  FolderOpen,
  HardDrive,
  Play,
  Sparkles,
  Trash2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { RatingBadge } from '@/components/common/RatingBadge'
import { formatBytes } from '@/lib/format'
import { toMediaSrc } from '@/lib/utils'
import type { LocalVideoItem } from '@shared/local-videos'

type HealthTab = 'folders' | 'large' | 'low_quality' | 'broken'
type LargeThreshold = 0 | 200 | 500 | 1024 | 2048
type LowQualitySub = 'low_res' | 'tiny_duration' | 'rated_d'
type BrokenSub = 'all' | 'missing' | 'zero_bytes' | 'unprobed'

const MB = 1024 * 1024

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function folderBasename(folder: string): string {
  if (!folder) return '未分类目录'
  const parts = folder.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || folder
}

function coverSrc(video: LocalVideoItem): string {
  if (!video.cover_url_path) return ''
  const base = toMediaSrc(video.cover_url_path)
  return video.cover_version ? `${base}?v=${video.cover_version}` : base
}

function isLowRes(v: LocalVideoItem): boolean {
  if (v.file_missing || v.width <= 0 || v.height <= 0) return false
  return Math.min(v.width, v.height) < 720
}

function isTinyDuration(v: LocalVideoItem): boolean {
  if (v.file_missing) return false
  return v.duration > 0 && v.duration < 5
}

function isZeroBytes(v: LocalVideoItem): boolean {
  return !v.file_missing && v.file_size <= 0
}

function isUnprobedOrCorrupt(v: LocalVideoItem): boolean {
  return !v.file_missing && v.file_size > 0 && v.duration <= 0 && v.width <= 0 && v.height <= 0
}

interface FolderSizeStat {
  path: string
  name: string
  count: number
  totalBytes: number
}

export function DiskHealthDialog({
  open,
  onOpenChange,
  videos,
  onEnterFolder,
  onPlayVideo,
  onOpenExternal,
  onOpenFolder,
  onRemove
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  videos: LocalVideoItem[]
  onEnterFolder: (folderPath: string) => void
  onPlayVideo: (id: number) => void
  onOpenExternal: (id: number) => void
  onOpenFolder: (id: number) => void
  onRemove: (ids: number[], deleteDiskFiles: boolean) => Promise<void>
}): React.JSX.Element {
  const [tab, setTab] = useState<HealthTab>('folders')
  const [folderGroupMode, setFolderGroupMode] = useState<'direct' | 'top'>('direct')
  const [largeThresholdMb, setLargeThresholdMb] = useState<LargeThreshold>(500)
  const [largeLowRatedOnly, setLargeLowRatedOnly] = useState(false)
  const [lowQualitySub, setLowQualitySub] = useState<LowQualitySub>('low_res')
  const [brokenSub, setBrokenSub] = useState<BrokenSub>('all')

  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set())
  const [deleteDisk, setDeleteDisk] = useState(false)
  const [busy, setBusy] = useState(false)

  // 切换标签页或打开弹窗时清空勾选，防止误删其他页的勾选项
  useEffect(() => {
    setCheckedIds(new Set())
  }, [tab, lowQualitySub, brokenSub, open])

  // 概览统计
  const summary = useMemo(() => {
    let totalBytes = 0
    let largeCount = 0
    let largeBytes = 0
    let lowQualityCount = 0
    let lowQualityBytes = 0
    let brokenCount = 0

    for (const v of videos) {
      if (!v.file_missing) {
        totalBytes += v.file_size || 0
        if (v.file_size >= 500 * MB) {
          largeCount++
          largeBytes += v.file_size
        }
        if (isLowRes(v) || isTinyDuration(v) || v.rating === 'D') {
          lowQualityCount++
          lowQualityBytes += v.file_size || 0
        }
      }
      if (v.file_missing || isZeroBytes(v) || isUnprobedOrCorrupt(v)) {
        brokenCount++
      }
    }

    return {
      totalBytes,
      largeCount,
      largeBytes,
      lowQualityCount,
      lowQualityBytes,
      brokenCount
    }
  }, [videos])

  // 1) 目录空间排行
  const folderStats = useMemo<FolderSizeStat[]>(() => {
    const map = new Map<string, FolderSizeStat>()
    for (const v of videos) {
      if (v.file_missing) continue
      let dir = v.folder || ''
      if (folderGroupMode === 'top' && dir) {
        // 按盘符下前两级聚合（如 E:\Videos\分类A）方便一眼看清大目录占用
        const normalized = dir.replace(/[/\\]+$/, '')
        const parts = normalized.split(/[\\/]/)
        if (parts.length > 3) {
          const sepChar = normalized.includes('\\') ? '\\' : '/'
          dir = parts.slice(0, 3).join(sepChar)
        }
      }
      const key = dir.toLowerCase()
      const entry = map.get(key)
      if (entry) {
        entry.count++
        entry.totalBytes += v.file_size || 0
      } else {
        map.set(key, {
          path: dir,
          name: folderBasename(dir),
          count: 1,
          totalBytes: v.file_size || 0
        })
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalBytes - a.totalBytes)
  }, [videos, folderGroupMode])

  // 2) 超大文件列表
  const largeVideos = useMemo(() => {
    const minBytes = largeThresholdMb * MB
    return videos
      .filter((v) => {
        if (v.file_missing || v.file_size <= 0) return false
        if (minBytes > 0 && v.file_size < minBytes) return false
        if (largeLowRatedOnly && v.rating && v.rating !== 'C' && v.rating !== 'D') return false
        return true
      })
      .sort((a, b) => b.file_size - a.file_size)
      .slice(0, 120)
  }, [videos, largeThresholdMb, largeLowRatedOnly])

  // 3) 低画质 / 极短 / D 级列表
  const lowQualityCounts = useMemo(() => {
    let lowRes = 0
    let tiny = 0
    let ratedD = 0
    for (const v of videos) {
      if (isLowRes(v)) lowRes++
      if (isTinyDuration(v)) tiny++
      if (!v.file_missing && v.rating === 'D') ratedD++
    }
    return { lowRes, tiny, ratedD }
  }, [videos])

  const lowQualityVideos = useMemo(() => {
    return videos
      .filter((v) => {
        if (lowQualitySub === 'low_res') return isLowRes(v)
        if (lowQualitySub === 'tiny_duration') return isTinyDuration(v)
        return !v.file_missing && v.rating === 'D'
      })
      .sort((a, b) => b.file_size - a.file_size)
      .slice(0, 200)
  }, [videos, lowQualitySub])

  // 4) 异常 / 丢失 / 空文件 / 未探测
  const brokenCounts = useMemo(() => {
    let missing = 0
    let zeroBytes = 0
    let unprobed = 0
    for (const v of videos) {
      if (v.file_missing) missing++
      else if (isZeroBytes(v)) zeroBytes++
      else if (isUnprobedOrCorrupt(v)) unprobed++
    }
    return { all: missing + zeroBytes + unprobed, missing, zeroBytes, unprobed }
  }, [videos])

  const brokenVideos = useMemo(() => {
    return videos
      .filter((v) => {
        if (brokenSub === 'missing') return v.file_missing
        if (brokenSub === 'zero_bytes') return isZeroBytes(v)
        if (brokenSub === 'unprobed') return isUnprobedOrCorrupt(v)
        return v.file_missing || isZeroBytes(v) || isUnprobedOrCorrupt(v)
      })
      .sort((a, b) => b.file_size - a.file_size)
      .slice(0, 200)
  }, [videos, brokenSub])

  const currentList = useMemo(() => {
    if (tab === 'large') return largeVideos
    if (tab === 'low_quality') return lowQualityVideos
    if (tab === 'broken') return brokenVideos
    return []
  }, [tab, largeVideos, lowQualityVideos, brokenVideos])

  const selectedBytes = useMemo(() => {
    if (checkedIds.size === 0) return 0
    let sum = 0
    for (const v of currentList) {
      if (checkedIds.has(v.id)) sum += v.file_size || 0
    }
    return sum
  }, [currentList, checkedIds])

  const toggleId = (id: number): void => {
    setCheckedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allCurrentSelected =
    currentList.length > 0 && currentList.every((item) => checkedIds.has(item.id))

  const toggleSelectAllCurrent = (): void => {
    if (allCurrentSelected) {
      setCheckedIds(new Set())
    } else {
      setCheckedIds(new Set(currentList.map((item) => item.id)))
    }
  }

  const handleConfirmRemove = async (): Promise<void> => {
    if (checkedIds.size === 0 || busy) return
    setBusy(true)
    try {
      await onRemove(Array.from(checkedIds), deleteDisk)
      setCheckedIds(new Set())
    } finally {
      setBusy(false)
    }
  }

  const renderVideoRow = (video: LocalVideoItem, extraTag?: string): React.JSX.Element => {
    const checked = checkedIds.has(video.id)
    const thumb = coverSrc(video)
    return (
      <div
        key={video.id}
        className={`flex min-w-0 items-center gap-2.5 overflow-hidden rounded-lg border px-2.5 py-2 text-xs transition-colors ${
          checked
            ? 'border-[#FF3B30]/45 bg-[#FF3B30]/5'
            : 'border-[var(--border)] bg-white hover:bg-[var(--surface-muted)]/40'
        }`}
      >
        <Checkbox checked={checked} onCheckedChange={() => toggleId(video.id)} />
        <button
          type="button"
          onClick={() => {
            onOpenChange(false)
            onPlayVideo(video.id)
          }}
          title="内置播放预览"
          className="group relative h-10 w-16 shrink-0 overflow-hidden rounded bg-[#1D1D1F]"
        >
          {thumb ? (
            <img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <span className="grid h-full w-full place-items-center text-white/40">
              <Film size={14} />
            </span>
          )}
          <span className="absolute inset-0 grid place-items-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100">
            <Play size={14} className="ml-0.5" />
          </span>
        </button>

        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]"
              title={video.title}
            >
              {video.title}
            </span>
            <RatingBadge rating={video.rating} size="xs" />
            {extraTag && (
              <span className="shrink-0 rounded bg-[#FF9500]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#C96B00]">
                {extraTag}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-tertiary)]">
            <span className="shrink-0 font-mono font-semibold text-[var(--text-primary)]">
              {video.file_size > 0 ? formatBytes(video.file_size) : '0 B'}
            </span>
            <span className="shrink-0">{fmtDuration(video.duration)}</span>
            {video.width > 0 && video.height > 0 && (
              <span className="shrink-0">
                {video.width}×{video.height}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate" title={video.folder}>
              {folderBasename(video.folder)}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!video.file_missing && (
            <button
              type="button"
              title="用本机默认播放器打开"
              onClick={() => onOpenExternal(video.id)}
              className="grid h-7 w-7 place-items-center rounded-md border border-[var(--border)] bg-white text-[var(--text-secondary)] hover:border-[#0A84FF]/40 hover:text-[#0A84FF]"
            >
              <ExternalLink size={12} />
            </button>
          )}
          <button
            type="button"
            title="在文件管理器中定位"
            onClick={() => onOpenFolder(video.id)}
            className="grid h-7 w-7 place-items-center rounded-md border border-[var(--border)] bg-white text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
          >
            <FolderOpen size={12} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="flex max-h-[88vh] flex-col overflow-hidden sm:max-w-[780px]">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <HardDrive size={16} className="text-[#0A84FF]" />
            本地视频磁盘空间体检
          </DialogTitle>
          <DialogDescription>
            快速排查最占空间的目录、超大低评级视频、低清/极短片段与异常失效记录，支持先预览再安全清理。
          </DialogDescription>
        </DialogHeader>

        {/* 概览指标卡 */}
        <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => setTab('folders')}
            className={`rounded-xl border p-2.5 text-left transition-colors ${
              tab === 'folders'
                ? 'border-[#0A84FF] bg-[#E8F0FE]/60'
                : 'border-[var(--border)] bg-[var(--surface-muted)]/40 hover:bg-[var(--surface-muted)]'
            }`}
          >
            <p className="text-[11px] text-[var(--text-tertiary)]">视频总占用</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-[var(--text-primary)]">
              {formatBytes(summary.totalBytes)}
            </p>
            <p className="text-[10px] text-[var(--text-tertiary)]">
              {videos.length} 个视频 · {folderStats.length} 个目录
            </p>
          </button>

          <button
            type="button"
            onClick={() => setTab('large')}
            className={`rounded-xl border p-2.5 text-left transition-colors ${
              tab === 'large'
                ? 'border-[#0A84FF] bg-[#E8F0FE]/60'
                : 'border-[var(--border)] bg-[var(--surface-muted)]/40 hover:bg-[var(--surface-muted)]'
            }`}
          >
            <p className="text-[11px] text-[var(--text-tertiary)]">超大文件 (≥500MB)</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-[#0A84FF]">
              {formatBytes(summary.largeBytes)}
            </p>
            <p className="text-[10px] text-[var(--text-tertiary)]">{summary.largeCount} 个大视频</p>
          </button>

          <button
            type="button"
            onClick={() => setTab('low_quality')}
            className={`rounded-xl border p-2.5 text-left transition-colors ${
              tab === 'low_quality'
                ? 'border-[#0A84FF] bg-[#E8F0FE]/60'
                : 'border-[var(--border)] bg-[var(--surface-muted)]/40 hover:bg-[var(--surface-muted)]'
            }`}
          >
            <p className="text-[11px] text-[var(--text-tertiary)]">低清 / 极短 / D 级</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-[#C96B00]">
              {formatBytes(summary.lowQualityBytes)}
            </p>
            <p className="text-[10px] text-[var(--text-tertiary)]">
              {summary.lowQualityCount} 个待优化项
            </p>
          </button>

          <button
            type="button"
            onClick={() => setTab('broken')}
            className={`rounded-xl border p-2.5 text-left transition-colors ${
              tab === 'broken'
                ? 'border-[#0A84FF] bg-[#E8F0FE]/60'
                : 'border-[var(--border)] bg-[var(--surface-muted)]/40 hover:bg-[var(--surface-muted)]'
            }`}
          >
            <p className="text-[11px] text-[var(--text-tertiary)]">异常 / 失效记录</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-[#FF3B30]">
              {summary.brokenCount} 个
            </p>
            <p className="text-[10px] text-[var(--text-tertiary)]">
              丢失 {brokenCounts.missing} · 空文件 {brokenCounts.zeroBytes}
            </p>
          </button>
        </div>

        {/* 主内容区 */}
        {tab === 'folders' && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <div className="flex shrink-0 items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">按磁盘占用从大到小排行</span>
              <div className="flex items-center gap-1 rounded-md bg-[var(--surface-muted)] p-0.5">
                <button
                  type="button"
                  onClick={() => setFolderGroupMode('direct')}
                  className={`rounded px-2 py-0.5 text-[11px] ${
                    folderGroupMode === 'direct'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  按最末级目录
                </button>
                <button
                  type="button"
                  onClick={() => setFolderGroupMode('top')}
                  className={`rounded px-2 py-0.5 text-[11px] ${
                    folderGroupMode === 'top'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  按上级大目录汇总
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overflow-x-hidden pr-1">
              {folderStats.length === 0 ? (
                <p className="py-10 text-center text-xs text-[var(--text-tertiary)]">
                  暂无有效本地视频目录
                </p>
              ) : (
                folderStats.slice(0, 80).map((item) => {
                  const pct =
                    summary.totalBytes > 0
                      ? Math.min(100, (item.totalBytes / summary.totalBytes) * 100)
                      : 0
                  return (
                    <div
                      key={item.path || 'root'}
                      className="min-w-0 rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Folder size={14} className="shrink-0 text-[#0A84FF]" />
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <div className="flex min-w-0 items-center justify-between gap-2">
                            <span
                              className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]"
                              title={item.path}
                            >
                              {item.name}
                            </span>
                            <span className="shrink-0 font-mono text-xs font-semibold text-[var(--text-primary)]">
                              {formatBytes(item.totalBytes)}
                              <span className="ml-1.5 font-normal text-[11px] text-[var(--text-tertiary)]">
                                ({pct.toFixed(1)}% · {item.count} 个)
                              </span>
                            </span>
                          </div>
                          <p
                            className="truncate text-[10px] text-[var(--text-tertiary)]"
                            title={item.path}
                          >
                            {item.path}
                          </p>
                        </div>
                        {item.path && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              onOpenChange(false)
                              onEnterFolder(item.path)
                            }}
                            className="h-7 shrink-0 px-2 text-[11px]"
                          >
                            进入目录
                          </Button>
                        )}
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                        <div
                          className="h-full rounded-full bg-[#0A84FF]"
                          style={{ width: `${Math.max(1.5, pct)}%` }}
                        />
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        )}

        {tab === 'large' && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-0.5 rounded-md bg-[var(--surface-muted)] p-0.5">
                  {(
                    [
                      { value: 0, label: 'Top 120' },
                      { value: 200, label: '≥200MB' },
                      { value: 500, label: '≥500MB' },
                      { value: 1024, label: '≥1GB' },
                      { value: 2048, label: '≥2GB' }
                    ] as { value: LargeThreshold; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setLargeThresholdMb(opt.value)}
                      className={`rounded px-2 py-0.5 text-[11px] ${
                        largeThresholdMb === opt.value
                          ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border)] bg-white px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                  <Checkbox
                    checked={largeLowRatedOnly}
                    onCheckedChange={(c) => setLargeLowRatedOnly(Boolean(c))}
                  />
                  <span>仅看低评级（C / D / 未评）</span>
                </label>
              </div>
              {largeVideos.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllCurrent}
                  className="text-[#0A84FF] hover:underline"
                >
                  {allCurrentSelected ? '取消全选' : `全选当前 (${largeVideos.length})`}
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
              {largeVideos.length === 0 ? (
                <p className="py-10 text-center text-xs text-[var(--text-tertiary)]">
                  当前条件下没有大文件视频
                </p>
              ) : (
                largeVideos.map((v) => renderVideoRow(v))
              )}
            </div>
          </div>
        )}

        {tab === 'low_quality' && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-0.5 rounded-md bg-[var(--surface-muted)] p-0.5">
                <button
                  type="button"
                  onClick={() => setLowQualitySub('low_res')}
                  className={`rounded px-2.5 py-1 text-[11px] ${
                    lowQualitySub === 'low_res'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  低清 &lt;720p ({lowQualityCounts.lowRes})
                </button>
                <button
                  type="button"
                  onClick={() => setLowQualitySub('tiny_duration')}
                  className={`rounded px-2.5 py-1 text-[11px] ${
                    lowQualitySub === 'tiny_duration'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  极短片段 &lt;5秒 ({lowQualityCounts.tiny})
                </button>
                <button
                  type="button"
                  onClick={() => setLowQualitySub('rated_d')}
                  className={`rounded px-2.5 py-1 text-[11px] ${
                    lowQualitySub === 'rated_d'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  D 级视频 ({lowQualityCounts.ratedD})
                </button>
              </div>
              {lowQualityVideos.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllCurrent}
                  className="text-[#0A84FF] hover:underline"
                >
                  {allCurrentSelected ? '取消全选' : `全选当前 (${lowQualityVideos.length})`}
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
              {lowQualityVideos.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 py-10 text-xs text-[var(--text-tertiary)]">
                  <Sparkles size={18} className="text-[#22C55E]" />
                  <span>当前分类下没有需要清理的视频</span>
                </div>
              ) : (
                lowQualityVideos.map((v) =>
                  renderVideoRow(
                    v,
                    lowQualitySub === 'low_res'
                      ? `${Math.min(v.width, v.height)}p`
                      : lowQualitySub === 'tiny_duration'
                        ? `${v.duration.toFixed(1)}s`
                        : undefined
                  )
                )
              )}
            </div>
          </div>
        )}

        {tab === 'broken' && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-0.5 rounded-md bg-[var(--surface-muted)] p-0.5">
                <button
                  type="button"
                  onClick={() => setBrokenSub('all')}
                  className={`rounded px-2 py-1 text-[11px] ${
                    brokenSub === 'all'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  全部异常 ({brokenCounts.all})
                </button>
                <button
                  type="button"
                  onClick={() => setBrokenSub('missing')}
                  className={`rounded px-2 py-1 text-[11px] ${
                    brokenSub === 'missing'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  文件丢失 ({brokenCounts.missing})
                </button>
                <button
                  type="button"
                  onClick={() => setBrokenSub('zero_bytes')}
                  className={`rounded px-2 py-1 text-[11px] ${
                    brokenSub === 'zero_bytes'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  0 字节空文件 ({brokenCounts.zeroBytes})
                </button>
                <button
                  type="button"
                  onClick={() => setBrokenSub('unprobed')}
                  className={`rounded px-2 py-1 text-[11px] ${
                    brokenSub === 'unprobed'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  无法读取/未探测 ({brokenCounts.unprobed})
                </button>
              </div>
              {brokenVideos.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllCurrent}
                  className="text-[#0A84FF] hover:underline"
                >
                  {allCurrentSelected ? '取消全选' : `全选当前 (${brokenVideos.length})`}
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
              {brokenVideos.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 py-10 text-xs text-[var(--text-tertiary)]">
                  <Sparkles size={18} className="text-[#22C55E]" />
                  <span>未发现异常或失效视频记录</span>
                </div>
              ) : (
                brokenVideos.map((v) =>
                  renderVideoRow(
                    v,
                    v.file_missing
                      ? '文件已丢失'
                      : isZeroBytes(v)
                        ? '0 字节'
                        : '无时长/可能损坏'
                  )
                )
              )}
            </div>
          </div>
        )}

        {/* 底部清理操作区（目录排行页仅展示关闭） */}
        {tab !== 'folders' && currentList.length > 0 && (
          <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3 py-2 text-xs">
            <Checkbox
              checked={deleteDisk}
              onCheckedChange={(c) => setDeleteDisk(Boolean(c))}
            />
            <AlertTriangle size={13} className="shrink-0 text-[#FF9500]" />
            <span className="min-w-0 flex-1">
              同时永久删除磁盘上的原视频文件（谨慎勾选，无法撤销；不勾选则仅从列表移出）
            </span>
          </label>
        )}

        <DialogFooter className="shrink-0 gap-2 sm:gap-2">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          {tab !== 'folders' && currentList.length > 0 && (
            <Button
              variant="destructive"
              disabled={busy || checkedIds.size === 0}
              onClick={() => void handleConfirmRemove()}
              className="gap-1.5"
            >
              <Trash2 size={13} />
              {busy
                ? '清理中…'
                : deleteDisk
                  ? `永久删除所选 ${checkedIds.size} 个（释放 ${formatBytes(selectedBytes)}）`
                  : `仅移出所选 ${checkedIds.size} 个`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
