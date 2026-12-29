import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Film,
  ListVideo,
  Loader2,
  Pencil,
  Play,
  Plus,
  Shuffle,
  Trash2,
  Video
} from 'lucide-react'
import { toast } from 'sonner'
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
import { RatingBadge } from '@/components/common/RatingBadge'
import { MediaViewer } from '@/components/media/MediaViewer'
import { LocalVideoPlayerModal } from '@/pages/local/LocalVideoPlayerModal'
import { toMediaSrc } from '@/lib/utils'
import type { LocalVideoItem } from '@shared/local-videos'
import type { PlaylistItemEntry, PlaylistSummary } from '@shared/playlists'

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return ''
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export default function PlaylistsPage(): React.JSX.Element {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(() => {
    const raw = Number(searchParams.get('id'))
    return Number.isFinite(raw) && raw > 0 ? raw : null
  })
  const [items, setItems] = useState<PlaylistItemEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [itemsLoading, setItemsLoading] = useState(false)
  const [typeFilter, setTypeFilter] = useState<'all' | 'post' | 'local'>('all')

  // 创建 / 编辑播单弹窗
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftDesc, setDraftDesc] = useState('')
  const [savingPlaylist, setSavingPlaylist] = useState(false)

  // 播放器状态（分别支持播单内的抖音作品连播 & 本地视频连播）
  const [playingPost, setPlayingPost] = useState<DbPost | null>(null)
  const [postQueue, setPostQueue] = useState<DbPost[]>([])
  const [postViewerOpen, setPostViewerOpen] = useState(false)

  const [playingLocalId, setPlayingLocalId] = useState<number | null>(null)
  const [localQueue, setLocalQueue] = useState<LocalVideoItem[]>([])

  const loadPlaylists = useCallback(async (): Promise<PlaylistSummary[]> => {
    try {
      const list = await window.api.playlists.list()
      setPlaylists(list)
      setSelectedId((cur) => {
        if (cur && list.some((p) => p.id === cur)) return cur
        return list[0]?.id ?? null
      })
      return list
    } catch (error) {
      toast.error(`加载播单列表失败：${(error as Error).message}`)
      return []
    } finally {
      setLoading(false)
    }
  }, [])

  const loadItems = useCallback(async (playlistId: number): Promise<void> => {
    setItemsLoading(true)
    try {
      const rows = await window.api.playlists.getItems(playlistId)
      setItems(rows)
    } catch (error) {
      toast.error(`加载播单内容失败：${(error as Error).message}`)
      setItems([])
    } finally {
      setItemsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPlaylists()
  }, [loadPlaylists])

  useEffect(() => {
    const paramId = Number(searchParams.get('id'))
    if (Number.isFinite(paramId) && paramId > 0 && paramId !== selectedId) {
      setSelectedId(paramId)
    }
  }, [searchParams, selectedId])

  useEffect(() => {
    if (selectedId != null) {
      void loadItems(selectedId)
    } else {
      setItems([])
    }
  }, [selectedId, loadItems])

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedId) ?? null,
    [playlists, selectedId]
  )

  const visibleItems = useMemo(() => {
    if (typeFilter === 'all') return items
    return items.filter((item) => item.item_type === typeFilter)
  }, [items, typeFilter])

  const openCreateDialog = (): void => {
    setDraftName('')
    setDraftDesc('')
    setEditorMode('create')
  }

  const openEditDialog = (): void => {
    if (!selectedPlaylist) return
    setDraftName(selectedPlaylist.name)
    setDraftDesc(selectedPlaylist.description)
    setEditorMode('edit')
  }

  const handleSavePlaylist = async (): Promise<void> => {
    const name = draftName.trim()
    if (!name || savingPlaylist) return
    setSavingPlaylist(true)
    try {
      if (editorMode === 'create') {
        const created = await window.api.playlists.create(name, draftDesc)
        await loadPlaylists()
        setSelectedId(created.id)
        setSearchParams({ id: String(created.id) }, { replace: true })
        toast.success(`已创建播单「${created.name}」`)
      } else if (editorMode === 'edit' && selectedPlaylist) {
        await window.api.playlists.update(selectedPlaylist.id, { name, description: draftDesc })
        await loadPlaylists()
        toast.success('播单信息已更新')
      }
      setEditorMode(null)
    } catch (error) {
      toast.error(`保存播单失败：${(error as Error).message}`)
    } finally {
      setSavingPlaylist(false)
    }
  }

  const handleDeletePlaylist = async (pl: PlaylistSummary): Promise<void> => {
    const ok = window.confirm(`确定删除播单「${pl.name}」吗？（不会删除任何原视频文件）`)
    if (!ok) return
    try {
      await window.api.playlists.delete(pl.id)
      toast.success(`已删除播单「${pl.name}」`)
      const list = await loadPlaylists()
      if (selectedId === pl.id) {
        setSelectedId(list[0]?.id ?? null)
      }
    } catch (error) {
      toast.error(`删除失败：${(error as Error).message}`)
    }
  }

  const handleRemoveEntry = async (entryId: number): Promise<void> => {
    if (selectedId == null) return
    try {
      await window.api.playlists.removeItems(selectedId, [entryId])
      setItems((prev) => prev.filter((item) => item.id !== entryId))
      void loadPlaylists()
    } catch (error) {
      toast.error(`移除失败：${(error as Error).message}`)
    }
  }

  const handleMoveEntry = async (index: number, delta: -1 | 1): Promise<void> => {
    if (selectedId == null || typeFilter !== 'all') return
    const target = index + delta
    if (target < 0 || target >= items.length) return
    const next = [...items]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    setItems(next)
    try {
      await window.api.playlists.reorder(
        selectedId,
        next.map((item) => item.id)
      )
    } catch (error) {
      toast.error(`调整顺序失败：${(error as Error).message}`)
      void loadItems(selectedId)
    }
  }

  const launchPlayEntry = async (entry: PlaylistItemEntry, shuffle = false): Promise<void> => {
    if (entry.missing) {
      toast.error('该条目原文件或作品记录已不存在')
      return
    }
    if (entry.item_type === 'post') {
      const postEntries = visibleItems.filter((i) => i.item_type === 'post' && !i.missing)
      const fetched = await Promise.all(
        postEntries.map((e) => window.api.tag.getPost(e.item_id).catch(() => undefined))
      )
      let queue = fetched.filter((p): p is DbPost => Boolean(p))
      if (shuffle && queue.length > 1) {
        queue = [...queue].sort(() => Math.random() - 0.5)
      }
      const target = queue.find((p) => p.id === entry.item_id) ?? queue[0]
      if (!target) {
        toast.error('找不到该抖音作品')
        return
      }
      setPostQueue(queue)
      setPlayingPost(target)
      setPostViewerOpen(true)
      return
    }

    const localEntries = visibleItems.filter((i) => i.item_type === 'local' && !i.missing)
    const fetched = await Promise.all(
      localEntries.map((e) => window.api.localVideos.getDetail(e.item_id).catch(() => null))
    )
    let queue = fetched.filter((v): v is LocalVideoItem => Boolean(v))
    if (shuffle && queue.length > 1) {
      queue = [...queue].sort(() => Math.random() - 0.5)
    }
    const target = queue.find((v) => v.id === entry.item_id) ?? queue[0]
    if (!target) {
      toast.error('找不到该本地视频')
      return
    }
    setLocalQueue(queue)
    setPlayingLocalId(target.id)
  }

  const activeLocalVideo = useMemo(
    () => localQueue.find((v) => v.id === playingLocalId) ?? null,
    [localQueue, playingLocalId]
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--bg)]">
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-6 py-4">
        <div>
          <h1 className="text-[20px] font-bold text-[var(--text-primary)]">跨库播单</h1>
          <p className="mt-0.5 text-xs text-[var(--text-tertiary)]">
            虚拟合集不挪动任何硬盘文件，可将不同目录的本地视频与抖音作品自由编排连播
          </p>
        </div>
        <Button
          size="sm"
          onClick={openCreateDialog}
          className="h-8 gap-1.5 bg-[#0A84FF] text-xs text-white hover:bg-[#0060D5]"
        >
          <Plus size={14} />
          新建播单
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左侧播单列表 */}
        <aside className="flex w-[260px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]/75">
          <div className="px-4 py-3 text-xs font-semibold text-[var(--text-tertiary)]">
            我的播单 ({playlists.length})
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-4">
            {loading ? (
              <div className="flex items-center justify-center py-8 text-xs text-[var(--text-tertiary)]">
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                加载中…
              </div>
            ) : playlists.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-[var(--text-tertiary)]">
                还没有播单，点右上角新建一个吧
              </div>
            ) : (
              playlists.map((pl) => {
                const active = pl.id === selectedId
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(pl.id)
                      setSearchParams({ id: String(pl.id) }, { replace: true })
                    }}
                    className={`group flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors ${
                      active
                        ? 'bg-[#E8F0FE] text-[#0A84FF]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <ListVideo size={15} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{pl.name}</p>
                      <p className="truncate text-[11px] opacity-70">
                        共 {pl.item_count} 项 · 抖音 {pl.post_count} · 本地 {pl.local_count}
                      </p>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </aside>

        {/* 右侧播单内容 */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {!selectedPlaylist ? (
            <div className="grid flex-1 place-items-center text-center">
              <div className="max-w-sm">
                <ListVideo size={40} className="mx-auto mb-3 text-[var(--text-tertiary)]" />
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  选择或新建一个跨库播单
                </p>
                <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                  在「视频浏览」「本地视频」右键菜单、批量栏或播放器内，均可一键把视频加入播单。
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)]/60 px-6 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-base font-semibold text-[var(--text-primary)]">
                      {selectedPlaylist.name}
                    </h2>
                    <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                      {items.length} 项
                    </span>
                  </div>
                  {selectedPlaylist.description && (
                    <p className="mt-0.5 truncate text-xs text-[var(--text-tertiary)]">
                      {selectedPlaylist.description}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-md bg-[var(--surface-muted)] p-0.5 text-xs">
                    {(
                      [
                        { id: 'all', label: '全部' },
                        { id: 'post', label: '抖音' },
                        { id: 'local', label: '本地' }
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTypeFilter(opt.id)}
                        className={`rounded px-2.5 py-1 text-xs transition-colors ${
                          typeFilter === opt.id
                            ? 'bg-white font-medium text-[var(--text-primary)] shadow-sm'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <Button
                    size="sm"
                    disabled={visibleItems.filter((i) => !i.missing).length === 0}
                    onClick={() => {
                      const first = visibleItems.find((i) => !i.missing)
                      if (first) void launchPlayEntry(first, false)
                    }}
                    className="h-8 gap-1.5 bg-[#0A84FF] text-xs text-white hover:bg-[#0060D5]"
                  >
                    <Play size={13} />
                    顺序连播
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={visibleItems.filter((i) => !i.missing).length === 0}
                    onClick={() => {
                      const valid = visibleItems.filter((i) => !i.missing)
                      const pick = valid[Math.floor(Math.random() * valid.length)]
                      if (pick) void launchPlayEntry(pick, true)
                    }}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <Shuffle size={13} />
                    随机播
                  </Button>
                  <Button variant="outline" size="sm" onClick={openEditDialog} className="h-8 px-2.5 text-xs">
                    <Pencil size={13} />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleDeletePlaylist(selectedPlaylist)}
                    className="h-8 border-[#FF3B30]/40 px-2.5 text-xs text-[#FF3B30] hover:bg-[#FF3B30]/10"
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                {itemsLoading ? (
                  <div className="flex items-center justify-center py-12 text-xs text-[var(--text-tertiary)]">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    加载播单内容…
                  </div>
                ) : visibleItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border)] py-14 text-center text-xs text-[var(--text-tertiary)]">
                    该播单暂无匹配的视频，可在「视频浏览」或「本地视频」中右键添加到此播单。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visibleItems.map((entry, idx) => (
                      <div
                        key={entry.id}
                        className={`flex items-center gap-3 rounded-xl border bg-[var(--surface)] p-2.5 transition-colors ${
                          entry.missing
                            ? 'border-[#FF9500]/40 opacity-70'
                            : 'border-[var(--border)] hover:border-[#0A84FF]/40'
                        }`}
                      >
                        <span className="w-6 shrink-0 text-center font-mono text-xs text-[var(--text-tertiary)]">
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => void launchPlayEntry(entry, false)}
                          className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-[#1D1D1F]"
                        >
                          {entry.cover_url_path ? (
                            <img
                              src={toMediaSrc(entry.cover_url_path)}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="grid h-full place-items-center text-white/40">
                              <Video size={20} />
                            </div>
                          )}
                          {entry.duration > 0 && (
                            <span className="absolute bottom-1 right-1 rounded bg-black/65 px-1 font-mono text-[10px] text-white">
                              {fmtDuration(entry.duration)}
                            </span>
                          )}
                        </button>
                        <div
                          className="min-w-0 flex-1 cursor-pointer"
                          onClick={() => void launchPlayEntry(entry, false)}
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                entry.item_type === 'post'
                                  ? 'bg-[#E8F0FE] text-[#0A84FF]'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {entry.item_type === 'post' ? (
                                <Clapperboard size={10} />
                              ) : (
                                <Film size={10} />
                              )}
                              {entry.item_type === 'post' ? '抖音' : '本地'}
                            </span>
                            <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                              {entry.title}
                            </p>
                            <RatingBadge rating={entry.rating} size="xs" />
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[var(--text-tertiary)]">
                            {entry.subtitle}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {typeFilter === 'all' && (
                            <>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => void handleMoveEntry(idx, -1)}
                                className="rounded p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                                title="上移"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                disabled={idx === visibleItems.length - 1}
                                onClick={() => void handleMoveEntry(idx, 1)}
                                className="rounded p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                                title="下移"
                              >
                                <ArrowDown size={13} />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleRemoveEntry(entry.id)}
                            className="rounded p-1.5 text-[var(--text-tertiary)] hover:bg-[#FF3B30]/10 hover:text-[#FF3B30]"
                            title="从播单移出"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {/* 创建 / 编辑播单弹窗 */}
      <Dialog open={editorMode !== null} onOpenChange={(open) => !open && setEditorMode(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{editorMode === 'create' ? '新建跨库播单' : '编辑播单'}</DialogTitle>
            <DialogDescription>给合集起一个好记的名字，方便随时连播精选内容。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <Input
              autoFocus
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSavePlaylist()
              }}
              placeholder="播单名称，例如：S级精选、待剪辑素材…"
            />
            <Input
              value={draftDesc}
              onChange={(e) => setDraftDesc(e.target.value)}
              placeholder="简介说明（可选）"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditorMode(null)}>
              取消
            </Button>
            <Button
              disabled={!draftName.trim() || savingPlaylist}
              onClick={() => void handleSavePlaylist()}
              className="bg-[#0A84FF] text-white hover:bg-[#0060D5]"
            >
              {savingPlaylist ? '保存中…' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 播单内抖音视频连播弹窗 */}
      {playingPost && (
        <MediaViewer
          post={playingPost}
          allPosts={postQueue}
          open={postViewerOpen}
          onOpenChange={setPostViewerOpen}
          onSelectPost={setPlayingPost}
          onViewCreator={(secUid) => navigate(`/creators?user=${encodeURIComponent(secUid)}`)}
          onPostRated={(postId, rating) => {
            setPostQueue((prev) => prev.map((p) => (p.id === postId ? { ...p, rating } : p)))
            setItems((prev) =>
              prev.map((i) =>
                i.item_type === 'post' && i.item_id === postId ? { ...i, rating } : i
              )
            )
          }}
        />
      )}

      {/* 播单内本地视频连播弹窗 */}
      {activeLocalVideo && (
        <LocalVideoPlayerModal
          video={activeLocalVideo}
          allVideos={localQueue}
          onClose={() => setPlayingLocalId(null)}
          onSelectVideo={setPlayingLocalId}
          onRate={(rating) => {
            void window.api.localVideos.setRating(activeLocalVideo.id, rating).then(() => {
              setLocalQueue((prev) =>
                prev.map((v) => (v.id === activeLocalVideo.id ? { ...v, rating } : v))
              )
              setItems((prev) =>
                prev.map((i) =>
                  i.item_type === 'local' && i.item_id === activeLocalVideo.id
                    ? { ...i, rating }
                    : i
                )
              )
              toast.success(rating ? `已设为 ${rating} 级` : '已清除评级')
            })
          }}
          onUpdateManualTags={async (tags) => {
            const updated = await window.api.localVideos.setManualTags(activeLocalVideo.id, tags)
            if (updated) {
              setLocalQueue((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
            }
          }}
          onUpdateRemark={async (remark) => {
            const updated = await window.api.localVideos.setRemark(activeLocalVideo.id, remark)
            if (updated) {
              setLocalQueue((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
            }
          }}
          onSetCoverAtTime={async (sec) => {
            const updated = await window.api.localVideos.setCoverAtTime(activeLocalVideo.id, sec)
            setLocalQueue((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
            toast.success('已更新视频封面')
          }}
          onAnalyze={() => void window.api.localVideos.analyze([activeLocalVideo.id])}
          onStopAnalysis={() => void window.api.localVideos.stopAnalysis()}
          onConvertToMp4={(replace) =>
            void window.api.localVideos.convertToMp4([activeLocalVideo.id], replace)
          }
          onStopConvert={() => void window.api.localVideos.stopConvert()}
          onOpenFolder={() => void window.api.localVideos.openFolder(activeLocalVideo.id)}
          onOpenExternal={() => void window.api.localVideos.openExternal(activeLocalVideo.id)}
          onMove={async () => {
            const res = await window.api.localVideos.moveToFolder([activeLocalVideo.id])
            return !res.canceled && res.moved > 0
          }}
          onRename={async (newTitle) => {
            try {
              const updated = await window.api.localVideos.renameVideo(activeLocalVideo.id, newTitle)
              setLocalQueue((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
              if (selectedId != null) void loadItems(selectedId)
              return true
            } catch {
              return false
            }
          }}
          onRequestRemove={() => {
            const entry = items.find(
              (i) => i.item_type === 'local' && i.item_id === activeLocalVideo.id
            )
            if (entry) {
              void handleRemoveEntry(entry.id)
              setPlayingLocalId(null)
              toast.success('已从当前播单移除')
            }
          }}
        />
      )}
    </div>
  )
}
