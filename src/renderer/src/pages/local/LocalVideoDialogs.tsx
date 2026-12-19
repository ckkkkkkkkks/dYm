import { useEffect, useMemo, useState } from 'react'
import {
  Copy,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2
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
import type {
  LocalVideoDuplicateScanResult,
  LocalVideoRootInfo
} from '@shared/local-videos'

function folderBasename(folder: string): string {
  if (!folder) return ''
  const parts = folder.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || folder
}

/** 重复视频检测与一键去重弹窗 */
export function DuplicatesDialog({
  open,
  onOpenChange,
  loading,
  result,
  onRescan,
  onRemove
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  loading: boolean
  result: LocalVideoDuplicateScanResult | null
  onRescan: () => void
  onRemove: (ids: number[], deleteDiskFiles: boolean) => Promise<void>
}): React.JSX.Element {
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set())
  const [deleteDisk, setDeleteDisk] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!result) {
      setCheckedIds(new Set())
      return
    }
    // 默认智能选中每组除第一条（最优保留项）外的多余副本
    const next = new Set<number>()
    for (const group of result.groups) {
      for (let i = 1; i < group.items.length; i++) {
        next.add(group.items[i].id)
      }
    }
    setCheckedIds(next)
  }, [result])

  const selectedBytes = useMemo(() => {
    if (!result) return 0
    let total = 0
    for (const g of result.groups) {
      for (const item of g.items) {
        if (checkedIds.has(item.id)) total += item.file_size
      }
    }
    return total
  }, [result, checkedIds])

  const toggleId = (id: number): void => {
    setCheckedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectSmartExtras = (): void => {
    if (!result) return
    const next = new Set<number>()
    for (const group of result.groups) {
      for (let i = 1; i < group.items.length; i++) next.add(group.items[i].id)
    }
    setCheckedIds(next)
  }

  const handleApply = async (): Promise<void> => {
    if (checkedIds.size === 0 || busy) return
    setBusy(true)
    try {
      await onRemove(Array.from(checkedIds), deleteDisk)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="flex max-h-[88vh] flex-col overflow-hidden sm:max-w-[700px]">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Copy size={16} className="text-[#0A84FF]" />
            重复视频检测与清理
          </DialogTitle>
          <DialogDescription>
            按文件大小与头尾 64KB 指纹精准匹配完全相同的重复视频；每组首位自动推荐为最值得保留的版本（优先已评级 / 已 AI 分析）。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--text-secondary)]">
            <Loader2 size={16} className="animate-spin text-[#0A84FF]" />
            正在比对视频指纹…
          </div>
        ) : !result || result.groups.length === 0 ? (
          <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
            未发现完全相同的重复视频。
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-muted)] px-3 py-2 text-xs">
              <span>
                共发现 <b>{result.groups.length}</b> 组重复（多余{' '}
                <b>{result.totalDuplicateFiles}</b> 个文件，最多可释放{' '}
                <b className="text-[#0A84FF]">{formatBytes(result.totalReclaimableBytes)}</b>）
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectSmartExtras}
                  className="text-[#0A84FF] hover:underline"
                >
                  智能选中多余副本
                </button>
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set())}
                  className="text-[var(--text-secondary)] hover:underline"
                >
                  全部取消
                </button>
                <button
                  type="button"
                  onClick={onRescan}
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  重新扫描
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden pr-1">
              {result.groups.map((group) => (
                <div
                  key={group.key}
                  className="min-w-0 rounded-xl border border-[var(--border)] bg-white p-2.5"
                >
                  <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--text-tertiary)]">
                    <span>
                      {group.items.length} 份相同文件 · 单文件 {formatBytes(group.file_size)}
                    </span>
                    <span>可释放 {formatBytes(group.reclaimableBytes)}</span>
                  </div>
                  <div className="space-y-1.5">
                    {group.items.map((item, idx) => {
                      const checked = checkedIds.has(item.id)
                      return (
                        <label
                          key={item.id}
                          className={`flex min-w-0 cursor-pointer items-center gap-2.5 overflow-hidden rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                            checked
                              ? 'border-[#FF3B30]/40 bg-[#FF3B30]/5'
                              : 'border-[var(--border)] bg-[var(--surface-muted)]/40'
                          }`}
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleId(item.id)}
                          />
                          {item.cover_url_path ? (
                            <img
                              src={toMediaSrc(item.cover_url_path)}
                              alt=""
                              className="h-9 w-14 shrink-0 rounded object-cover"
                            />
                          ) : (
                            <span className="h-9 w-14 shrink-0 rounded bg-[#1D1D1F]" />
                          )}
                          <div className="min-w-0 flex-1 overflow-hidden">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">
                                {item.title}
                              </span>
                              {idx === 0 && (
                                <span className="shrink-0 rounded bg-[#E8F0FE] px-1.5 py-0.5 text-[10px] font-medium text-[#0A84FF]">
                                  推荐保留
                                </span>
                              )}
                              <RatingBadge rating={item.rating} size="xs" />
                              {item.analysis_status === 'done' && (
                                <span className="shrink-0 rounded bg-[var(--success-soft)] px-1 text-[10px] text-[var(--success)]">
                                  已分析
                                </span>
                              )}
                            </div>
                            <p
                              className="truncate text-[11px] text-[var(--text-tertiary)]"
                              title={item.file_path}
                            >
                              {item.file_path}
                            </p>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>

            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3 py-2 text-xs">
              <Checkbox
                checked={deleteDisk}
                onCheckedChange={(c) => setDeleteDisk(Boolean(c))}
              />
              <span>同时永久删除磁盘上的选中重复文件（取消勾选则仅从列表移出）</span>
            </label>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          {result && result.groups.length > 0 && (
            <Button
              variant="destructive"
              disabled={busy || checkedIds.size === 0}
              onClick={() => void handleApply()}
            >
              {busy
                ? '清理中…'
                : deleteDisk
                  ? `删除所选 ${checkedIds.size} 个（释放 ${formatBytes(selectedBytes)}）`
                  : `移出所选 ${checkedIds.size} 个`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 快捷移动到文件夹弹窗（最近常用 + 已有目录搜索 + 浏览其它目录） */
export function MoveTargetDialog({
  open,
  onOpenChange,
  count,
  recentDirs,
  knownDirs,
  busy,
  onSelectDir,
  onBrowseOther
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  recentDirs: string[]
  knownDirs: { path: string; count: number }[]
  busy: boolean
  onSelectDir: (dir: string) => void
  onBrowseOther: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (open) setQuery('')
  }, [open])

  const filteredDirs = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return knownDirs.slice(0, 60)
    return knownDirs.filter((d) => d.path.toLowerCase().includes(q)).slice(0, 60)
  }, [knownDirs, query])

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="flex max-h-[88vh] flex-col overflow-hidden sm:max-w-[500px]">
        <DialogHeader className="shrink-0">
          <DialogTitle>移动 {count} 个视频到文件夹</DialogTitle>
          <DialogDescription>
            可直接点选最近使用或已有目录快速移动，也可以浏览选择任意新文件夹。
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden py-1">
          {recentDirs.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-[var(--text-tertiary)]">最近使用的目录</p>
              <div className="flex flex-wrap gap-1.5">
                {recentDirs.map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    disabled={busy}
                    title={dir}
                    onClick={() => onSelectDir(dir)}
                    className="flex max-w-full items-center gap-1.5 rounded-lg border border-[#0A84FF]/35 bg-[#E8F0FE] px-2.5 py-1 text-xs font-medium text-[#0A84FF] hover:bg-[#D2E3FC] disabled:opacity-50"
                  >
                    <Folder size={12} className="shrink-0" />
                    <span className="truncate">{folderBasename(dir) || dir}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索已有文件夹…"
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="min-h-0 max-h-60 flex-1 space-y-1 overflow-y-auto overflow-x-hidden rounded-lg border border-[var(--border)] p-1.5">
            {filteredDirs.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--text-tertiary)]">
                没有匹配的已有目录，可点下方按钮浏览选择其他文件夹
              </p>
            ) : (
              filteredDirs.map((dir) => (
                <button
                  key={dir.path}
                  type="button"
                  disabled={busy}
                  onClick={() => onSelectDir(dir.path)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-[var(--surface-muted)] disabled:opacity-50"
                >
                  <Folder size={14} className="shrink-0 text-[#0A84FF]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-[var(--text-primary)]">
                      {folderBasename(dir.path) || dir.path}
                    </p>
                    <p className="truncate text-[10px] text-[var(--text-tertiary)]">{dir.path}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--text-tertiary)]">
                    {dir.count}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <DialogFooter className="flex-wrap justify-between gap-2 sm:justify-between">
          <Button
            variant="outline"
            disabled={busy}
            onClick={onBrowseOther}
            className="gap-1.5 text-xs"
          >
            <FolderOpen size={13} />
            浏览选择其他文件夹…
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 同步根目录管理弹窗 */
export function SyncRootsDialog({
  open,
  onOpenChange,
  roots,
  busy,
  onAddRoot,
  onSyncRoot,
  onRemoveRoot
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  roots: LocalVideoRootInfo[]
  busy: boolean
  onAddRoot: () => void
  onSyncRoot: (rootPath: string) => void
  onRemoveRoot: (rootPath: string) => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="flex max-h-[88vh] flex-col overflow-hidden sm:max-w-[540px]">
        <DialogHeader className="shrink-0">
          <DialogTitle>管理同步根目录</DialogTitle>
          <DialogDescription>
            点击「同步目录」时会扫描以下根目录。移除根目录只会停止后续扫描该目录，不会删除已导入记录或磁盘原文件。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 max-h-72 flex-1 space-y-2 overflow-y-auto overflow-x-hidden py-1">
          {roots.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--text-tertiary)]">
              暂无已记住的同步根目录，点击下方按钮添加或直接导入文件夹。
            </p>
          ) : (
            roots.map((root) => (
              <div
                key={root.path}
                className="flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/40 px-3 py-2"
              >
                <Folder size={15} className="shrink-0 text-[#0A84FF]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-[var(--text-primary)]" title={root.path}>
                    {root.path}
                  </p>
                  <p className="text-[11px] text-[var(--text-tertiary)]">
                    {root.exists ? `目录正常 · 已收录 ${root.videoCount} 个视频` : '目录当前不可访问（可能未挂载）'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !root.exists}
                    onClick={() => onSyncRoot(root.path)}
                    className="h-7 gap-1 px-2 text-[11px]"
                  >
                    <RefreshCw size={11} className={busy ? 'animate-spin' : ''} />
                    同步
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => onRemoveRoot(root.path)}
                    className="h-7 px-2 text-[11px] text-[#FF3B30] hover:bg-[#FF3B30]/10"
                  >
                    <Trash2 size={11} />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>

        <DialogFooter className="justify-between gap-2 sm:justify-between">
          <Button variant="outline" disabled={busy} onClick={onAddRoot} className="gap-1.5 text-xs">
            <FolderPlus size={13} />
            添加同步文件夹
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 批量添加手动标签弹窗 */
export function BatchTagDialog({
  open,
  onOpenChange,
  count,
  suggestedTags,
  busy,
  onConfirm
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  suggestedTags: string[]
  busy: boolean
  onConfirm: (tags: string[]) => Promise<void>
}): React.JSX.Element {
  const [input, setInput] = useState('')

  useEffect(() => {
    if (open) setInput('')
  }, [open])

  const parsedTags = useMemo(
    () =>
      input
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [input]
  )

  const appendTag = (tag: string): void => {
    if (parsedTags.includes(tag)) return
    setInput((prev) => (prev.trim() ? `${prev.trim()} ${tag}` : tag))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5">
            <Tag size={15} className="text-[#0A84FF]" />
            为 {count} 个视频批量添加标签
          </DialogTitle>
          <DialogDescription>多个标签用空格或逗号分隔，会追加到原有手动标签中。</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden py-1">
          <Input
            autoFocus
            value={input}
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && parsedTags.length > 0) {
                e.preventDefault()
                void onConfirm(parsedTags)
              }
            }}
            placeholder="例如：精选 舞蹈 4K"
          />
          {suggestedTags.length > 0 && (
            <div className="space-y-1">
              <p className="flex items-center gap-1 text-[11px] text-[var(--text-tertiary)]">
                <Sparkles size={11} />
                常用标签（点击追加）
              </p>
              <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                {suggestedTags.slice(0, 24).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => appendTag(t)}
                    className="rounded bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[#E8F0FE] hover:text-[#0A84FF]"
                  >
                    + {t}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            disabled={busy || parsedTags.length === 0}
            onClick={() => void onConfirm(parsedTags)}
            className="bg-[#0A84FF] text-white hover:bg-[#0060D5]"
          >
            {busy ? '保存中…' : `添加 ${parsedTags.length} 个标签`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
