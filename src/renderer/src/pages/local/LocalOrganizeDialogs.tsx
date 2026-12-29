import { useEffect, useMemo, useState } from 'react'
import { FolderArchive, Loader2, PencilLine } from 'lucide-react'
import { toast } from 'sonner'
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
import type {
  LocalVideoArchiveStructure,
  LocalVideoItem
} from '@shared/local-videos'

type RenameMode = 'replace' | 'affix' | 'template'

function folderBasename(folder: string): string {
  const parts = folder.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || '未分类'
}

export function BatchRenameDialog({
  open,
  onOpenChange,
  targets,
  onCompleted
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  targets: LocalVideoItem[]
  onCompleted: () => Promise<void>
}): React.JSX.Element {
  const [mode, setMode] = useState<RenameMode>('replace')
  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [useRegex, setUseRegex] = useState(false)
  const [prefix, setPrefix] = useState('')
  const [suffix, setSuffix] = useState('')
  const [template, setTemplate] = useState('{rating}_{index3}_{title}')
  const [startIndex, setStartIndex] = useState(1)
  const [busy, setBusy] = useState(false)

  const { previews, regexError } = useMemo(() => {
    let reg: RegExp | null = null
    if (mode === 'replace' && useRegex && findText) {
      try {
        reg = new RegExp(findText, 'g')
      } catch (error) {
        return { previews: [], regexError: (error as Error).message }
      }
    }
    const list = targets.map((video, idx) => {
      let next = video.title
      if (mode === 'replace' && findText) {
        next = reg ? next.replace(reg, replaceText) : next.split(findText).join(replaceText)
      } else if (mode === 'affix') {
        next = `${prefix}${next}${suffix}`
      } else if (mode === 'template') {
        const num = startIndex + idx
        const ratingLabel = video.rating ? `${video.rating}级` : '未评'
        next = template
          .replace(/\{index3\}/g, String(num).padStart(3, '0'))
          .replace(/\{index\}/g, String(num))
          .replace(/\{title\}/g, video.title)
          .replace(/\{rating\}/g, ratingLabel)
          .replace(/\{folder\}/g, folderBasename(video.folder))
      }
      next = next
        .trim()
        .replace(/[\\/:*?"<>|]/g, '_')
        .replace(/[. ]+$/g, '')
      return {
        id: video.id,
        oldTitle: video.title,
        newTitle: next || video.title,
        changed: Boolean(next && next !== video.title)
      }
    })
    return { previews: list, regexError: '' }
  }, [targets, mode, findText, replaceText, useRegex, prefix, suffix, template, startIndex])

  const changedItems = previews.filter((p) => p.changed)

  const handleApply = async (): Promise<void> => {
    if (busy || changedItems.length === 0 || regexError) return
    setBusy(true)
    try {
      const res = await window.api.localVideos.batchRename(
        changedItems.map((p) => ({ id: p.id, newTitle: p.newTitle }))
      )
      await onCompleted()
      if (res.failed > 0) {
        toast.warning(
          `重命名完成：成功 ${res.renamed} 个，跳过 ${res.skipped} 个，失败 ${res.failed} 个`,
          { description: res.errors[0] }
        )
      } else {
        toast.success(`已成功批量重命名 ${res.renamed} 个视频`)
      }
      onOpenChange(false)
    } catch (error) {
      toast.error(`批量重命名失败：${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PencilLine className="h-4 w-4 text-[#0A84FF]" />
            批量重命名（{targets.length} 个视频）
          </DialogTitle>
          <DialogDescription>
            将同步重命名磁盘上的原视频文件，自动保留扩展名以及所有评级、标签与 AI 分析数据。
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-1 rounded-lg bg-[#F2F2F4] p-1 text-xs">
          {(
            [
              { id: 'replace', label: '查找替换（去前缀/广告）' },
              { id: 'affix', label: '添加前缀 / 后缀' },
              { id: 'template', label: '模板编号重命名' }
            ] as { id: RenameMode; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`flex-1 rounded-md py-1.5 font-medium transition-colors ${
                mode === tab.id ? 'bg-white text-[#1D1D1F] shadow-sm' : 'text-[#6E6E73]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="space-y-2.5 text-xs">
          {mode === 'replace' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  placeholder="要查找或移除的文字（或正则）"
                  className="h-8 text-xs"
                />
                <Input
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  placeholder="替换为（留空即删除）"
                  className="h-8 text-xs"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-[#6E6E73]">
                <Checkbox
                  checked={useRegex}
                  onCheckedChange={(checked) => setUseRegex(Boolean(checked))}
                />
                <span>使用正则表达式（如 `^\[.*?\]\s*` 去掉开头方括号广告）</span>
              </label>
              {regexError && <p className="text-[#FF3B30]">正则语法错误：{regexError}</p>}
            </>
          )}

          {mode === 'affix' && (
            <div className="grid grid-cols-2 gap-2">
              <Input
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="统一前缀，如 [精选]_"
                className="h-8 text-xs"
              />
              <Input
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                placeholder="统一后缀，如 _1080p"
                className="h-8 text-xs"
              />
            </div>
          )}

          {mode === 'template' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Input
                  value={template}
                  onChange={(e) => setTemplate(e.target.value)}
                  placeholder="例如 {rating}_{index3}_{title}"
                  className="h-8 flex-1 text-xs"
                />
                <span className="text-[#6E6E73]">起始序号</span>
                <Input
                  type="number"
                  value={startIndex}
                  onChange={(e) => setStartIndex(Number(e.target.value) || 1)}
                  className="h-8 w-20 text-xs"
                />
              </div>
              <p className="text-[11px] text-[#8E8E93]">
                可用变量：<code>{'{index}'}</code> 序号 · <code>{'{index3}'}</code> 三位补零序号 ·{' '}
                <code>{'{title}'}</code> 原名 · <code>{'{rating}'}</code> 评级 ·{' '}
                <code>{'{folder}'}</code> 所在文件夹名
              </p>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-[#E5E5E7]">
          <table className="w-full table-fixed text-left text-xs">
            <thead className="sticky top-0 bg-[#F5F5F7] text-[11px] text-[#6E6E73]">
              <tr>
                <th className="w-1/2 px-3 py-2 font-medium">原名称</th>
                <th className="w-1/2 px-3 py-2 font-medium">
                  新名称（将修改 {changedItems.length} / {targets.length} 项）
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E7]">
              {previews.slice(0, 100).map((item) => (
                <tr key={item.id} className={item.changed ? 'bg-[#F0F7FF]/50' : ''}>
                  <td className="truncate px-3 py-1.5 text-[#6E6E73]" title={item.oldTitle}>
                    {item.oldTitle}
                  </td>
                  <td
                    className={`truncate px-3 py-1.5 ${item.changed ? 'font-medium text-[#0A84FF]' : 'text-[#A1A1A6]'}`}
                    title={item.newTitle}
                  >
                    {item.newTitle}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {previews.length > 100 && (
            <p className="border-t border-[#E5E5E7] bg-[#F5F5F7] px-3 py-1.5 text-center text-[11px] text-[#8E8E93]">
              预览前 100 条，点击执行后将对全部 {changedItems.length} 条生效
            </p>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={busy || changedItems.length === 0 || Boolean(regexError)}
            onClick={() => void handleApply()}
            className="bg-[#0A84FF] text-white hover:bg-[#0060D5]"
          >
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            确认重命名 ({changedItems.length})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ArchiveByRuleDialog({
  open,
  onOpenChange,
  selectedVideos,
  filteredVideos,
  allVideos,
  onCompleted
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedVideos: LocalVideoItem[]
  filteredVideos: LocalVideoItem[]
  allVideos: LocalVideoItem[]
  onCompleted: () => Promise<void>
}): React.JSX.Element {
  const sRatedVideos = useMemo(() => allVideos.filter((v) => v.rating === 'S'), [allVideos])
  const [scope, setScope] = useState<'selected' | 'filtered' | 's_only'>(() =>
    selectedVideos.length > 0 ? 'selected' : 's_only'
  )
  const [mode, setMode] = useState<'copy' | 'move'>('copy')
  const [structure, setStructure] = useState<LocalVideoArchiveStructure>('by_rating')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setScope(selectedVideos.length > 0 ? 'selected' : 's_only')
    }
  }, [open, selectedVideos.length])

  const targetList =
    scope === 'selected'
      ? selectedVideos
      : scope === 'filtered'
        ? filteredVideos
        : sRatedVideos

  const handleRun = async (): Promise<void> => {
    if (busy || targetList.length === 0) return
    setBusy(true)
    try {
      const res = await window.api.localVideos.archiveByRule({
        ids: targetList.map((v) => v.id),
        mode,
        structure
      })
      if (res.canceled) return
      if (mode === 'move') await onCompleted()
      if (res.failed > 0) {
        toast.warning(
          `归档完成：${mode === 'copy' ? '复制' : '移动'} ${res.processed} 个，跳过 ${res.skipped} 个，失败 ${res.failed} 个`,
          { description: res.errors[0] }
        )
      } else {
        toast.success(
          `归档完成：已${mode === 'copy' ? '复制' : '移动'} ${res.processed} 个视频到目标目录`,
          {
            description: res.targetDir,
            action: {
              label: '打开目录',
              onClick: () => void window.api.system.revealPath(res.targetDir)
            }
          }
        )
      }
      onOpenChange(false)
    } catch (error) {
      toast.error(`归档失败：${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderArchive className="h-4 w-4 text-[#0A84FF]" />
            按评级 / 标签一键归档整理
          </DialogTitle>
          <DialogDescription>
            可将精选或 S 级视频一键复制到移动硬盘，或按评级/标签自动分类整理到规范子目录。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-xs">
          <div className="space-y-1.5">
            <p className="font-medium text-[#1D1D1F]">1. 选择要归档的视频范围</p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={selectedVideos.length === 0}
                onClick={() => setScope('selected')}
                className={`rounded-lg border p-2.5 text-left transition-colors disabled:opacity-40 ${
                  scope === 'selected'
                    ? 'border-[#0A84FF] bg-[#E8F0FE] text-[#0A84FF]'
                    : 'border-[#E5E5E7] hover:bg-[#F5F5F7]'
                }`}
              >
                <p className="font-semibold">当前已选</p>
                <p className="mt-0.5 font-mono text-[11px]">{selectedVideos.length} 个</p>
              </button>
              <button
                type="button"
                onClick={() => setScope('s_only')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  scope === 's_only'
                    ? 'border-[#0A84FF] bg-[#E8F0FE] text-[#0A84FF]'
                    : 'border-[#E5E5E7] hover:bg-[#F5F5F7]'
                }`}
              >
                <p className="font-semibold">全库 S 级</p>
                <p className="mt-0.5 font-mono text-[11px]">{sRatedVideos.length} 个</p>
              </button>
              <button
                type="button"
                onClick={() => setScope('filtered')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  scope === 'filtered'
                    ? 'border-[#0A84FF] bg-[#E8F0FE] text-[#0A84FF]'
                    : 'border-[#E5E5E7] hover:bg-[#F5F5F7]'
                }`}
              >
                <p className="font-semibold">当前筛选</p>
                <p className="mt-0.5 font-mono text-[11px]">{filteredVideos.length} 个</p>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="font-medium text-[#1D1D1F]">2. 操作方式</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('copy')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  mode === 'copy'
                    ? 'border-[#0A84FF] bg-[#E8F0FE] text-[#0A84FF]'
                    : 'border-[#E5E5E7] hover:bg-[#F5F5F7]'
                }`}
              >
                <p className="font-semibold">复制导出（推荐）</p>
                <p className="mt-0.5 text-[11px] opacity-80">保留原位置，适合备份到移动硬盘</p>
              </button>
              <button
                type="button"
                onClick={() => setMode('move')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  mode === 'move'
                    ? 'border-[#0A84FF] bg-[#E8F0FE] text-[#0A84FF]'
                    : 'border-[#E5E5E7] hover:bg-[#F5F5F7]'
                }`}
              >
                <p className="font-semibold">移动整理</p>
                <p className="mt-0.5 text-[11px] opacity-80">挪动原文件并自动更新数据库路径</p>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="font-medium text-[#1D1D1F]">3. 目标目录组织规则</p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'by_rating', title: '按评级分目录', desc: 'S级 / A级 / 未评级' },
                  { id: 'by_tag', title: '按主标签分目录', desc: '首个手动标签或 AI 标签' },
                  { id: 'by_rating_tag', title: '评级 + 标签二级', desc: 'S级/主标签/视频.mp4' },
                  { id: 'flat', title: '直接平铺', desc: '全部放入同一个目录' }
                ] as { id: LocalVideoArchiveStructure; title: string; desc: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStructure(opt.id)}
                  className={`rounded-lg border p-2.5 text-left transition-colors ${
                    structure === opt.id
                      ? 'border-[#0A84FF] bg-[#E8F0FE] text-[#0A84FF]'
                      : 'border-[#E5E5E7] hover:bg-[#F5F5F7]'
                  }`}
                >
                  <p className="font-semibold">{opt.title}</p>
                  <p className="mt-0.5 text-[11px] opacity-80">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={busy || targetList.length === 0}
            onClick={() => void handleRun()}
            className="bg-[#0A84FF] text-white hover:bg-[#0060D5]"
          >
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            选择目标目录并开始 ({targetList.length})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
