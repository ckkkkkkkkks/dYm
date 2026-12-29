import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Clapperboard,
  Database,
  Film,
  House,
  LibraryBig,
  ListTodo,
  ListVideo,
  Loader2,
  Radio,
  Search,
  Settings,
  Tag,
  UserRound,
  Users,
  X
} from 'lucide-react'
import { RatingBadge } from '@/components/common/RatingBadge'
import type { GlobalSearchResult } from '@shared/search'

export const OPEN_COMMAND_PALETTE_EVENT = 'dym:open-command-palette'

export function emitOpenCommandPalette(): void {
  window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))
}

interface PaletteRow {
  key: string
  group: string
  title: string
  subtitle?: string
  rating?: string
  icon: React.ReactNode
  onSelect: () => void
}

const QUICK_PAGES = [
  { label: '概览仪表盘', desc: '全库数据与动态', path: '/', icon: House },
  { label: '视频浏览', desc: '抖音已下载作品瀑布流', path: '/browse', icon: Clapperboard },
  { label: '本地视频', desc: '本地视频库、目录树与体检', path: '/local', icon: Film },
  { label: '跨库播单', desc: '抖音与本地视频虚拟合集', path: '/playlists', icon: ListVideo },
  { label: '内容库与标签', desc: '按标签与评级筛选作品', path: '/library/videos', icon: LibraryBig },
  { label: '创作者管理', desc: '同步、评级与批量管理', path: '/creators', icon: Users },
  { label: '下载任务', desc: '下载队列与进度', path: '/tasks', icon: ListTodo },
  { label: '直播录制', desc: '直播监控与录播回放', path: '/live', icon: Radio },
  { label: '数据备份与恢复', desc: '热备份 .db 与元数据导入导出', path: '/settings/backup', icon: Database },
  { label: '系统设置', desc: 'Cookie、下载、PIN 密码与 AI', path: '/settings/download', icon: Settings }
]

export function CommandPalette(): React.JSX.Element | null {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<GlobalSearchResult | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const reqSeqRef = useRef(0)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((prev) => !prev)
      } else if (e.key === 'Escape' && open) {
        e.preventDefault()
        setOpen(false)
      }
    }
    const onCustomOpen = (): void => setOpen(true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setResult(null)
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (!q) {
      setResult(null)
      setLoading(false)
      setActiveIndex(0)
      return
    }
    const seq = ++reqSeqRef.current
    setLoading(true)
    const timer = window.setTimeout(() => {
      window.api.search
        .global(q, 6)
        .then((res) => {
          if (seq === reqSeqRef.current) {
            setResult(res)
            setActiveIndex(0)
          }
        })
        .catch(() => {
          if (seq === reqSeqRef.current) setResult(null)
        })
        .finally(() => {
          if (seq === reqSeqRef.current) setLoading(false)
        })
    }, 160)
    return () => window.clearTimeout(timer)
  }, [open, query])

  const rows = useMemo<PaletteRow[]>(() => {
    const list: PaletteRow[] = []
    const q = query.trim().toLowerCase()
    const closeAndGo = (to: string): void => {
      setOpen(false)
      navigate(to)
    }

    if (result) {
      for (const c of result.creators) {
        list.push({
          key: `creator-${c.id}`,
          group: '创作者',
          title: c.nickname || c.sec_uid,
          subtitle: `${c.remark ? `${c.remark} · ` : ''}已下载 ${c.downloaded_count} 个`,
          rating: c.rating,
          icon: <UserRound size={15} className="text-[#0A84FF]" />,
          onSelect: () => closeAndGo(`/browse?author=${encodeURIComponent(c.sec_uid)}`)
        })
      }
      for (const lv of result.localVideos) {
        list.push({
          key: `local-${lv.id}`,
          group: '本地视频',
          title: lv.title,
          subtitle: lv.folder,
          rating: lv.rating,
          icon: <Film size={15} className="text-emerald-600" />,
          onSelect: () => closeAndGo(`/local?openId=${lv.id}`)
        })
      }
      for (const p of result.posts) {
        list.push({
          key: `post-${p.id}`,
          group: '抖音作品',
          title: p.desc || '无标题作品',
          subtitle: `@${p.nickname}`,
          rating: p.rating,
          icon: <Clapperboard size={15} className="text-violet-600" />,
          onSelect: () => closeAndGo(`/tags/video/${p.id}`)
        })
      }
      for (const pl of result.playlists) {
        list.push({
          key: `playlist-${pl.id}`,
          group: '跨库播单',
          title: pl.name,
          subtitle: `${pl.item_count} 项${pl.description ? ` · ${pl.description}` : ''}`,
          icon: <ListVideo size={15} className="text-amber-600" />,
          onSelect: () => closeAndGo(`/playlists?id=${pl.id}`)
        })
      }
      for (const t of result.tags) {
        list.push({
          key: `tag-${t.name}`,
          group: '标签',
          title: `#${t.name}`,
          subtitle: `${t.count} 个作品`,
          icon: <Tag size={15} className="text-[#6E6E73]" />,
          onSelect: () => closeAndGo(`/library/videos?tags=${encodeURIComponent(t.name)}`)
        })
      }
    }

    const matchedPages = QUICK_PAGES.filter(
      (page) =>
        !q ||
        page.label.toLowerCase().includes(q) ||
        page.desc.toLowerCase().includes(q) ||
        page.path.toLowerCase().includes(q)
    )
    for (const page of matchedPages) {
      const Icon = page.icon
      list.push({
        key: `page-${page.path}`,
        group: '快速跳转',
        title: page.label,
        subtitle: page.desc,
        icon: <Icon size={15} className="text-[#6E6E73]" />,
        onSelect: () => closeAndGo(page.path)
      })
    }

    return list
  }, [query, result, navigate])

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (rows.length > 0 ? (prev + 1) % rows.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (rows.length > 0 ? (prev - 1 + rows.length) % rows.length : 0))
    } else if (e.key === 'Enter' && rows[activeIndex]) {
      e.preventDefault()
      rows[activeIndex].onSelect()
    }
  }

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-black/45 px-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={() => setOpen(false)}
    >
      <div
        className="flex max-h-[70vh] w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-4 py-3">
          <Search size={17} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="搜索创作者、备注、抖音作品、本地视频、播单、标签或页面…"
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none"
          />
          {loading && <Loader2 size={15} className="shrink-0 animate-spin text-[#0A84FF]" />}
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-muted)]"
            >
              <X size={14} />
            </button>
          )}
          <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-tertiary)]">
            Esc
          </kbd>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {rows.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--text-tertiary)]">
              没有找到与「{query}」匹配的内容
            </div>
          ) : (
            rows.map((row, idx) => {
              const showHeader = idx === 0 || rows[idx - 1].group !== row.group
              const active = idx === activeIndex
              return (
                <div key={row.key}>
                  {showHeader && (
                    <div className="px-2.5 pb-1 pt-2.5 text-[11px] font-semibold text-[var(--text-tertiary)] first:pt-1">
                      {row.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={row.onSelect}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'bg-[#E8F0FE] text-[#0A84FF]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <span className="shrink-0">{row.icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{row.title}</p>
                      {row.subtitle && (
                        <p className="truncate text-[11px] text-[var(--text-tertiary)]">
                          {row.subtitle}
                        </p>
                      )}
                    </div>
                    {row.rating && <RatingBadge rating={row.rating} size="xs" />}
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--surface-muted)]/50 px-4 py-2 text-[11px] text-[var(--text-tertiary)]">
          <span>↑↓ 选择 · Enter 跳转</span>
          <span>全局快捷键 Ctrl + K</span>
        </div>
      </div>
    </div>
  )
}
