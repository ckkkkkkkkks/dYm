import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  Film,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  ScanSearch,
  Search,
  Square,
  Zap
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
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
import type { IncompatibleScanResult } from '@shared/local-videos'

type ModeFilter = 'all' | 'remux' | 'transcode'

function folderBasename(folder: string): string {
  if (!folder) return ''
  const parts = folder.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || folder
}

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function FormatScanDialog({
  open,
  onOpenChange,
  scanning,
  scanProgress,
  verifyingText,
  verifiedPlayableFormats,
  result,
  convertMap,
  convertedDoneIds,
  onStartScan,
  onStopScan,
  onVerifyAllItems,
  onConvertIds,
  onStopConvert,
  onPlayVideo,
  onOpenExternal,
  onOpenFolder
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  scanning: boolean
  scanProgress: { scanned: number; total: number; found: number } | null
  verifyingText: string
  verifiedPlayableFormats: string[]
  result: IncompatibleScanResult | null
  convertMap: Record<number, { percent: number; detail: string }>
  convertedDoneIds: Set<number>
  onStartScan: (forceRescan?: boolean) => void
  onStopScan: () => void
  onVerifyAllItems: () => void
  onConvertIds: (ids: number[], replaceOriginal: boolean) => Promise<void>
  onStopConvert: () => void
  onPlayVideo: (id: number) => void
  onOpenExternal: (id: number) => void
  onOpenFolder: (id: number) => void
}): React.JSX.Element {
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all')
  const [query, setQuery] = useState('')
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set())
  const [replaceOriginal, setReplaceOriginal] = useState(true)

  const remainingItems = useMemo(
    () => (result?.items ?? []).filter((item) => !convertedDoneIds.has(item.id)),
    [result, convertedDoneIds]
  )

  const remuxItems = useMemo(
    () => remainingItems.filter((item) => item.recommendedMode === 'remux'),
    [remainingItems]
  )
  const transcodeItems = useMemo(
    () => remainingItems.filter((item) => item.recommendedMode === 'transcode'),
    [remainingItems]
  )

  const visibleItems = useMemo(() => {
    const base =
      modeFilter === 'remux'
        ? remuxItems
        : modeFilter === 'transcode'
          ? transcodeItems
          : remainingItems
    const q = query.trim().toLowerCase()
    if (!q) return base
    return base.filter((item) =>
      [item.title, item.folder, item.ext, item.videoCodec, item.audioCodec, item.pixFmt, item.diagnosis]
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
  }, [modeFilter, remuxItems, transcodeItems, remainingItems, query])

  // 扫描完成或已转换掉时自动同步有效勾选
  useEffect(() => {
    setCheckedIds((prev) => {
      if (prev.size === 0) return prev
      const valid = new Set(remainingItems.map((i) => i.id))
      const next = new Set([...prev].filter((id) => valid.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [remainingItems])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setModeFilter('all')
    }
  }, [open])

  const activeConvertCount = Object.keys(convertMap).length

  const toggleId = (id: number): void => {
    setCheckedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allVisibleSelected =
    visibleItems.length > 0 && visibleItems.every((item) => checkedIds.has(item.id))

  const toggleSelectAllVisible = (): void => {
    if (allVisibleSelected) {
      setCheckedIds(new Set())
    } else {
      setCheckedIds(new Set(visibleItems.map((item) => item.id)))
    }
  }

  const selectedBytes = useMemo(() => {
    let sum = 0
    for (const item of remainingItems) {
      if (checkedIds.has(item.id)) sum += item.file_size || 0
    }
    return sum
  }, [remainingItems, checkedIds])

  const scanPct =
    scanProgress && scanProgress.total > 0
      ? Math.min(100, Math.round((scanProgress.scanned / scanProgress.total) * 100))
      : 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col overflow-hidden sm:max-w-[780px]">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <ScanSearch size={16} className="text-[#0A84FF]" />
            不兼容格式检测与批量转换
          </DialogTitle>
          <DialogDescription>
            按当前本机内置播放器的实际解码能力，自动筛出真正播放不了的视频（已扫描过的 8000+ 条记录直接读取本地编码缓存，秒级出结果，无需重扫）。
          </DialogDescription>
        </DialogHeader>

        {scanning || verifyingText ? (
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-xs text-[var(--text-secondary)]">
            <Loader2 size={24} className="animate-spin text-[#0A84FF]" />
            <div className="w-full max-w-md space-y-1.5 text-center">
              <p className="text-sm font-medium text-[var(--text-primary)]">
                {verifyingText ? '正在用内置播放器实测可播性…' : '正在读取本地视频编码…'}
              </p>
              {verifyingText ? (
                <p className="text-xs text-[var(--text-tertiary)]">{verifyingText}</p>
              ) : (
                <>
                  <p className="text-xs text-[var(--text-tertiary)]">
                    已检测 {scanProgress?.scanned ?? 0} / {scanProgress?.total ?? 0} 个 · 待实测{' '}
                    <b className="text-[#C96B00]">{scanProgress?.found ?? 0}</b> 个
                  </p>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                    <div
                      className="h-full rounded-full bg-[#0A84FF] transition-all duration-200"
                      style={{ width: `${Math.max(3, scanPct)}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--text-tertiary)]">
                    已检测的编码已缓存在本地数据库，无需重复扫盘
                  </p>
                </>
              )}
            </div>
            {scanning && (
              <Button variant="outline" size="sm" onClick={onStopScan} className="gap-1.5 text-xs">
                <Square size={12} />
                停止扫描（查看已检出结果）
              </Button>
            )}
          </div>
        ) : !result ? (
          <div className="py-10 text-center text-xs text-[var(--text-tertiary)]">准备扫描…</div>
        ) : remainingItems.length === 0 ? (
          <div className="flex flex-col items-center gap-2.5 py-10 text-center">
            <CheckCircle2 size={32} className="text-[#22C55E]" />
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              所有已扫描视频均为通用兼容格式！
            </p>
            <p className="text-xs text-[var(--text-tertiary)]">
              已检查 {result.scanned} / {result.total} 个视频，均可在本机内置播放器直接播放。
            </p>
            {verifiedPlayableFormats.length > 0 && (
              <p className="max-w-lg text-[11px] text-[var(--text-tertiary)]">
                已实测通过并自动排除：{verifiedPlayableFormats.join('、')}
              </p>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => onStartScan(true)}
              className="mt-1 gap-1.5 text-xs"
            >
              <RefreshCw size={12} />
              强制重新全量检测
            </Button>
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
            {/* 顶部统计与快捷筛选 */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-muted)] px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  共检出 <b>{remainingItems.length}</b> 个非通用格式
                  {result.canceled ? `（已扫描 ${result.scanned}/${result.total}）` : ''}
                </span>
                <span className="rounded bg-[#22C55E]/15 px-1.5 py-0.5 text-[11px] font-medium text-[#15803D]">
                  极速无损转封装 {remuxItems.length}
                </span>
                <span className="rounded bg-[#FF9500]/15 px-1.5 py-0.5 text-[11px] font-medium text-[#C96B00]">
                  需转码 H.264 {transcodeItems.length}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onVerifyAllItems}
                  className="font-medium text-[#0A84FF] hover:underline"
                  title="用隐藏播放器逐个试播当前列表里的每一条视频，把实际能播的彻底剔除"
                >
                  逐条实测过滤
                </button>
                {result.canceled && (
                  <button
                    type="button"
                    onClick={() => onStartScan(false)}
                    className="font-medium text-[#0A84FF] hover:underline"
                  >
                    继续扫剩余
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onStartScan(true)}
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  强制重扫
                </button>
              </div>
            </div>

            {verifiedPlayableFormats.length > 0 && (
              <div className="shrink-0 truncate rounded-md bg-[#22C55E]/10 px-2.5 py-1 text-[11px] text-[#15803D]">
                已通过本机播放器实测并自动跳过可播格式：{verifiedPlayableFormats.join('、')}
              </div>
            )}

            {/* 分类切换 + 搜索 + 快捷勾选 */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-0.5 rounded-md bg-[var(--surface-muted)] p-0.5">
                <button
                  type="button"
                  onClick={() => setModeFilter('all')}
                  className={`rounded px-2.5 py-1 text-[11px] ${
                    modeFilter === 'all'
                      ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  全部 ({remainingItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setModeFilter('remux')}
                  className={`flex items-center gap-1 rounded px-2.5 py-1 text-[11px] ${
                    modeFilter === 'remux'
                      ? 'bg-white font-medium text-[#15803D] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Zap size={11} />
                  极速无损 ({remuxItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setModeFilter('transcode')}
                  className={`rounded px-2.5 py-1 text-[11px] ${
                    modeFilter === 'transcode'
                      ? 'bg-white font-medium text-[#C96B00] shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  需转码 ({transcodeItems.length})
                </button>
              </div>

              <div className="flex flex-1 items-center justify-end gap-2">
                <div className="relative w-44">
                  <Search
                    size={12}
                    className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
                  />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜文件名 / HEVC / MOV…"
                    className="h-7 pl-7 text-[11px]"
                  />
                </div>
                {remuxItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCheckedIds(new Set(remuxItems.map((i) => i.id)))}
                    className="shrink-0 text-[11px] text-[#15803D] hover:underline"
                  >
                    仅选极速无损
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  className="shrink-0 text-[11px] text-[#0A84FF] hover:underline"
                >
                  {allVisibleSelected ? '取消全选' : `全选当前 (${visibleItems.length})`}
                </button>
              </div>
            </div>

            {/* 视频列表 */}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden pr-1">
              {visibleItems.slice(0, 300).map((item) => {
                const checked = checkedIds.has(item.id)
                const conv = convertMap[item.id]
                return (
                  <div
                    key={item.id}
                    className={`flex min-w-0 items-center gap-2.5 overflow-hidden rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      conv
                        ? 'border-[#0A84FF]/50 bg-[#E8F0FE]/50'
                        : checked
                          ? 'border-[#0A84FF]/40 bg-[#F0F7FF]'
                          : 'border-[var(--border)] bg-white hover:bg-[var(--surface-muted)]/40'
                    }`}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={Boolean(conv)}
                      onCheckedChange={() => toggleId(item.id)}
                    />
                    <div className="h-10 w-16 shrink-0 overflow-hidden rounded bg-[#1D1D1F]">
                      {item.cover_url_path ? (
                        <img
                          src={toMediaSrc(item.cover_url_path)}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="grid h-full w-full place-items-center text-white/40">
                          <Film size={14} />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 overflow-hidden">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]"
                          title={item.title}
                        >
                          {item.title}
                        </span>
                        <RatingBadge rating={item.rating} size="xs" />
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            item.recommendedMode === 'remux'
                              ? 'bg-[#22C55E]/15 text-[#15803D]'
                              : 'bg-[#FF9500]/15 text-[#C96B00]'
                          }`}
                        >
                          {item.recommendedMode === 'remux' ? '极速无损' : '转码 H.264'}
                        </span>
                      </div>

                      {conv ? (
                        <div className="mt-1 space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-[#0A84FF]">
                            <span className="truncate">{conv.detail}</span>
                            <span className="font-mono font-semibold">{conv.percent}%</span>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-[#0A84FF]/15">
                            <div
                              className="h-full rounded-full bg-[#0A84FF] transition-all duration-200"
                              style={{ width: `${Math.max(4, conv.percent)}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-tertiary)]">
                          <span className="shrink-0 rounded bg-[var(--surface-muted)] px-1 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                            .{item.ext || '?'}
                          </span>
                          {item.videoCodec && (
                            <span className="shrink-0 font-mono text-[10px] text-[var(--text-secondary)]">
                              {item.videoCodec.toUpperCase()}
                              {item.pixFmt ? `/${item.pixFmt}` : ''}
                            </span>
                          )}
                          {item.audioCodec && (
                            <span className="shrink-0 font-mono text-[10px]">
                              {item.audioCodec.toUpperCase()}
                            </span>
                          )}
                          <span className="shrink-0 font-mono">
                            {formatBytes(item.file_size)} · {fmtDuration(item.duration)}
                          </span>
                          <span className="min-w-0 flex-1 truncate" title={item.folder}>
                            {folderBasename(item.folder)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        title="内置播放器试播"
                        onClick={() => {
                          onOpenChange(false)
                          onPlayVideo(item.id)
                        }}
                        className="grid h-7 w-7 place-items-center rounded-md border border-[var(--border)] bg-white text-[var(--text-secondary)] hover:border-[#0A84FF]/40 hover:text-[#0A84FF]"
                      >
                        <Play size={12} className="ml-0.5" />
                      </button>
                      <button
                        type="button"
                        title="用本机默认播放器打开"
                        onClick={() => onOpenExternal(item.id)}
                        className="grid h-7 w-7 place-items-center rounded-md border border-[var(--border)] bg-white text-[var(--text-secondary)] hover:border-[#0A84FF]/40 hover:text-[#0A84FF]"
                      >
                        <ExternalLink size={12} />
                      </button>
                      <button
                        type="button"
                        title="在文件管理器中定位"
                        onClick={() => onOpenFolder(item.id)}
                        className="grid h-7 w-7 place-items-center rounded-md border border-[var(--border)] bg-white text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                      >
                        <FolderOpen size={12} />
                      </button>
                    </div>
                  </div>
                )
              })}
              {visibleItems.length > 300 && (
                <p className="py-2 text-center text-[11px] text-[var(--text-tertiary)]">
                  仅展示前 300 条，点击「全选当前」可勾选全部 {visibleItems.length} 条进行批量转换
                </p>
              )}
            </div>

            <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3 py-2 text-xs">
              <Checkbox
                checked={replaceOriginal}
                onCheckedChange={(c) => setReplaceOriginal(Boolean(c))}
              />
              <span className="min-w-0 flex-1">
                转换成功后替换原文件（自动保留评级、标签、备注与 AI 分析，不占双份空间；取消勾选则保留原文件另存一份 MP4）
              </span>
            </label>
          </div>
        )}

        <DialogFooter className="shrink-0 flex-wrap justify-between gap-2 sm:justify-between">
          <div className="flex items-center gap-2 text-xs text-[var(--text-tertiary)]">
            {activeConvertCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={onStopConvert}
                className="h-8 gap-1 border-[#FF3B30]/40 text-xs text-[#FF3B30] hover:bg-[#FF3B30]/10"
              >
                <Square size={11} />
                停止当前转码 ({activeConvertCount})
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
            {!scanning && remainingItems.length > 0 && (
              <Button
                disabled={checkedIds.size === 0}
                onClick={() => void onConvertIds(Array.from(checkedIds), replaceOriginal)}
                className="gap-1.5 bg-[#0A84FF] text-white hover:bg-[#0060D5]"
              >
                <RefreshCw size={13} />
                一键转换所选 {checkedIds.size} 个（{formatBytes(selectedBytes)}）
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
