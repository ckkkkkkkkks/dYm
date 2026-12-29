import {
  Bookmark,
  FlipHorizontal2,
  ImageDown,
  ListPlus,
  Loader2,
  RotateCw,
  X
} from 'lucide-react'
import type { MediaBookmark } from '@shared/bookmarks'
import { formatSec } from './usePlayerToolbox'

interface ProgressMarkersOverlayProps {
  duration: number
  abStart: number | null
  abEnd: number | null
  bookmarks: MediaBookmark[]
  onSeek: (sec: number) => void
}

export function ProgressMarkersOverlay({
  duration,
  abStart,
  abEnd,
  bookmarks,
  onSeek
}: ProgressMarkersOverlayProps): React.JSX.Element | null {
  if (duration <= 0) return null
  const aPct = abStart !== null ? Math.min(100, Math.max(0, (abStart / duration) * 100)) : null
  const bPct = abEnd !== null ? Math.min(100, Math.max(0, (abEnd / duration) * 100)) : null

  return (
    <>
      {aPct !== null && bPct !== null && bPct > aPct && (
        <div
          className="pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 rounded-sm bg-amber-400/80"
          style={{ left: `${aPct}%`, width: `${bPct - aPct}%` }}
        />
      )}
      {aPct !== null && (
        <div
          className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-amber-300"
          style={{ left: `${aPct}%` }}
        />
      )}
      {bPct !== null && (
        <div
          className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-amber-300"
          style={{ left: `${bPct}%` }}
        />
      )}
      {bookmarks.map((bm) => {
        const pct = Math.min(100, Math.max(0, (bm.time_sec / duration) * 100))
        return (
          <button
            key={bm.id}
            type="button"
            title={`书签 ${formatSec(bm.time_sec)}${bm.label ? ` · ${bm.label}` : ''}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onSeek(bm.time_sec)
            }}
            className="absolute top-1/2 z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-black/40 bg-emerald-400 transition-transform hover:scale-125"
            style={{ left: `${pct}%` }}
          />
        )
      })}
    </>
  )
}

interface PlayerToolboxButtonsProps {
  rotation: 0 | 90 | 180 | 270
  mirrored: boolean
  abStart: number | null
  abEnd: number | null
  savingScreenshot: boolean
  disabled?: boolean
  onRotate: () => void
  onMirror: () => void
  onSetA: () => void
  onSetB: () => void
  onClearAB: () => void
  onAddBookmark: () => void
  onScreenshot: () => void
  onAddToPlaylist?: () => void
}

export function PlayerToolboxButtons({
  rotation,
  mirrored,
  abStart,
  abEnd,
  savingScreenshot,
  disabled,
  onRotate,
  onMirror,
  onSetA,
  onSetB,
  onClearAB,
  onAddBookmark,
  onScreenshot,
  onAddToPlaylist
}: PlayerToolboxButtonsProps): React.JSX.Element {
  const abActive = abStart !== null && abEnd !== null
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        disabled={disabled}
        onClick={onRotate}
        className={`flex h-[26px] items-center gap-0.5 rounded-[5px] border px-1.5 text-[11px] transition-colors disabled:opacity-40 ${
          rotation !== 0
            ? 'border-[var(--accent)] bg-[var(--accent)]/25 text-white'
            : 'border-white/20 bg-white/10 text-white/80 hover:bg-white/20 hover:text-white'
        }`}
        title="顺时针旋转 90° (R)"
      >
        <RotateCw size={12} />
        {rotation !== 0 && <span className="font-mono text-[10px]">{rotation}°</span>}
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onMirror}
        className={`flex h-[26px] items-center rounded-[5px] border px-1.5 text-[11px] transition-colors disabled:opacity-40 ${
          mirrored
            ? 'border-[var(--accent)] bg-[var(--accent)]/25 text-white'
            : 'border-white/20 bg-white/10 text-white/80 hover:bg-white/20 hover:text-white'
        }`}
        title="水平镜像翻转 (H)"
      >
        <FlipHorizontal2 size={12} />
      </button>
      <div className="flex items-center overflow-hidden rounded-[5px] border border-white/20 bg-white/10 text-[10px] font-mono">
        <button
          type="button"
          disabled={disabled}
          onClick={onSetA}
          className={`h-[24px] px-1.5 transition-colors hover:bg-white/20 disabled:opacity-40 ${
            abStart !== null ? 'bg-amber-400/30 text-amber-200 font-semibold' : 'text-white/80'
          }`}
          title="设 A-B 循环起点 ([)"
        >
          A
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onSetB}
          className={`h-[24px] border-l border-white/15 px-1.5 transition-colors hover:bg-white/20 disabled:opacity-40 ${
            abActive ? 'bg-amber-400/30 text-amber-200 font-semibold' : 'text-white/80'
          }`}
          title="设 A-B 循环终点 (])"
        >
          B
        </button>
        {(abStart !== null || abEnd !== null) && (
          <button
            type="button"
            onClick={onClearAB}
            className="h-[24px] border-l border-white/15 px-1 text-white/70 hover:bg-white/20 hover:text-white"
            title="清除 A-B 循环 (\)"
          >
            <X size={10} />
          </button>
        )}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={onAddBookmark}
        className="flex h-[26px] items-center gap-1 rounded-[5px] border border-white/20 bg-white/10 px-1.5 text-[11px] text-white/80 hover:bg-white/20 hover:text-white disabled:opacity-40"
        title="在当前时间打书签 (M)"
      >
        <Bookmark size={12} />
      </button>
      <button
        type="button"
        disabled={disabled || savingScreenshot}
        onClick={onScreenshot}
        className="flex h-[26px] items-center gap-1 rounded-[5px] border border-white/20 bg-white/10 px-1.5 text-[11px] text-white/80 hover:bg-white/20 hover:text-white disabled:opacity-40"
        title="保存当前原画截图为 PNG (S)"
      >
        {savingScreenshot ? <Loader2 size={12} className="animate-spin" /> : <ImageDown size={12} />}
      </button>
      {onAddToPlaylist && (
        <button
          type="button"
          onClick={onAddToPlaylist}
          className="flex h-[26px] items-center gap-1 rounded-[5px] border border-white/20 bg-white/10 px-1.5 text-[11px] text-white/80 hover:bg-white/20 hover:text-white"
          title="加入跨库播单"
        >
          <ListPlus size={12} />
        </button>
      )}
    </div>
  )
}

interface BookmarksStripProps {
  bookmarks: MediaBookmark[]
  onSeek: (sec: number) => void
  onDelete: (id: number) => void
}

export function BookmarksStrip({
  bookmarks,
  onSeek,
  onDelete
}: BookmarksStripProps): React.JSX.Element | null {
  if (bookmarks.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-5 pb-2">
      <span className="text-[10px] text-white/50">书签</span>
      {bookmarks.map((bm) => (
        <span
          key={bm.id}
          className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-200"
        >
          <button
            type="button"
            onClick={() => onSeek(bm.time_sec)}
            className="font-mono hover:underline"
          >
            {formatSec(bm.time_sec)}
            {bm.label ? ` ${bm.label}` : ''}
          </button>
          <button
            type="button"
            onClick={() => onDelete(bm.id)}
            className="text-emerald-200/60 hover:text-white"
            title="删除书签"
          >
            <X size={10} />
          </button>
        </span>
      ))}
    </div>
  )
}
