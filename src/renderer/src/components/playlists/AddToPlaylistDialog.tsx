import { useEffect, useState } from 'react'
import { Check, ListVideo, Loader2, Plus } from 'lucide-react'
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
import type { PlaylistItemRef, PlaylistSummary } from '@shared/playlists'

interface AddToPlaylistDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: PlaylistItemRef[]
  title?: string
}

export function AddToPlaylistDialog({
  open,
  onOpenChange,
  items,
  title
}: AddToPlaylistDialogProps): React.JSX.Element {
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([])
  const [existingIds, setExistingIds] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (!open) return
    setLoading(true)
    setNewName('')
    const single = items.length === 1 ? items[0] : null
    void Promise.all([
      window.api.playlists.list(),
      single
        ? window.api.playlists.getForItem(single.itemType, single.itemId)
        : Promise.resolve<number[]>([])
    ])
      .then(([list, joined]) => {
        setPlaylists(list)
        setExistingIds(new Set(joined))
      })
      .catch((error) => toast.error(`加载播单失败：${(error as Error).message}`))
      .finally(() => setLoading(false))
  }, [open, items])

  const handleAdd = async (playlist: PlaylistSummary): Promise<void> => {
    if (busyId !== null || items.length === 0) return
    setBusyId(playlist.id)
    try {
      const added = await window.api.playlists.addItems(playlist.id, items)
      setExistingIds((prev) => new Set(prev).add(playlist.id))
      setPlaylists((prev) =>
        prev.map((p) => (p.id === playlist.id ? { ...p, item_count: p.item_count + added } : p))
      )
      toast.success(
        added > 0
          ? `已将 ${added} 项加入播单「${playlist.name}」`
          : `所选项目已在播单「${playlist.name}」中`
      )
      if (items.length > 1) onOpenChange(false)
    } catch (error) {
      toast.error(`加入播单失败：${(error as Error).message}`)
    } finally {
      setBusyId(null)
    }
  }

  const handleCreateAndAdd = async (): Promise<void> => {
    const trimmed = newName.trim()
    if (!trimmed || creating) return
    setCreating(true)
    try {
      const created = await window.api.playlists.create(trimmed)
      const added = items.length > 0 ? await window.api.playlists.addItems(created.id, items) : 0
      setPlaylists((prev) => [{ ...created, item_count: added }, ...prev])
      setExistingIds((prev) => new Set(prev).add(created.id))
      setNewName('')
      toast.success(`已创建播单「${created.name}」并加入 ${added} 项`)
      if (items.length > 1) onOpenChange(false)
    } catch (error) {
      toast.error(`创建播单失败：${(error as Error).message}`)
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] max-w-md flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListVideo className="h-4 w-4 text-[#0A84FF]" />
            加入跨库播单
          </DialogTitle>
          <DialogDescription>
            {title
              ? `将「${title}」加入播单（不会移动任何磁盘文件）`
              : `将选中的 ${items.length} 个项目加入播单（不移动磁盘文件）`}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateAndAdd()
            }}
            placeholder="新建播单名称，回车创建并加入…"
            className="h-9 text-sm"
          />
          <Button
            type="button"
            size="sm"
            disabled={!newName.trim() || creating}
            onClick={() => void handleCreateAndAdd()}
          >
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            新建
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-[#6E6E73]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              加载播单…
            </div>
          ) : playlists.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#E5E5E7] py-8 text-center text-xs text-[#8E8E93]">
              还没有播单，在上方输入名称即可创建一个
            </div>
          ) : (
            playlists.map((pl) => {
              const joined = existingIds.has(pl.id)
              return (
                <button
                  key={pl.id}
                  type="button"
                  disabled={busyId === pl.id}
                  onClick={() => void handleAdd(pl)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    joined
                      ? 'border-[#0A84FF]/40 bg-[#E8F0FE]/60'
                      : 'border-[#E5E5E7] bg-white hover:bg-[#F5F5F7]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#1D1D1F]">{pl.name}</p>
                    <p className="text-[11px] text-[#6E6E73]">
                      共 {pl.item_count} 项（抖音 {pl.post_count} · 本地 {pl.local_count}）
                    </p>
                  </div>
                  {busyId === pl.id ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0A84FF]" />
                  ) : joined ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#0A84FF]">
                      <Check className="h-3.5 w-3.5" />
                      已加入
                    </span>
                  ) : (
                    <span className="shrink-0 text-xs text-[#6E6E73]">加入</span>
                  )}
                </button>
              )
            })
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
