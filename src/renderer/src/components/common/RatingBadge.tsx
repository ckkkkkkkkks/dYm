import {
  RATING_BADGE_CLASSES,
  RATING_TIERS,
  normalizeRating,
  type ManualRating,
  type RatingTier
} from '@shared/rating'
import { cn } from '@/lib/utils'

export function RatingBadge({
  rating,
  inherited = false,
  size = 'sm',
  className
}: {
  rating?: string | null
  inherited?: boolean
  size?: 'xs' | 'sm' | 'md'
  className?: string
}): React.JSX.Element | null {
  const tier = normalizeRating(rating)
  if (!tier) return null
  const style = RATING_BADGE_CLASSES[tier]
  const sizeClass =
    size === 'xs'
      ? 'h-[18px] min-w-[18px] px-1 text-[10px]'
      : size === 'md'
        ? 'h-6 min-w-[24px] px-2 text-xs'
        : 'h-5 min-w-[20px] px-1.5 text-[11px]'

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded border font-mono font-semibold leading-none',
        style.badge,
        inherited ? 'border-dashed opacity-80' : '',
        sizeClass,
        className
      )}
      title={inherited ? `继承自创作者评级：${tier} 级` : `手动评级：${tier} 级`}
    >
      {tier}
    </span>
  )
}

export function RatingPicker({
  value,
  onChange,
  disabled,
  size = 'sm',
  allowClear = true,
  className
}: {
  value?: string | null
  onChange: (next: ManualRating) => void
  disabled?: boolean
  size?: 'sm' | 'md'
  allowClear?: boolean
  className?: string
}): React.JSX.Element {
  const current = normalizeRating(value)
  const btnSize = size === 'md' ? 'h-8 min-w-[34px] px-2.5 text-xs' : 'h-7 min-w-[28px] px-2 text-xs'

  const handleClick = (tier: RatingTier): void => {
    if (disabled) return
    if (current === tier && allowClear) {
      onChange('')
    } else {
      onChange(tier)
    }
  }

  return (
    <div className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {RATING_TIERS.map((tier) => {
        const active = current === tier
        const palette = RATING_BADGE_CLASSES[tier]
        return (
          <button
            key={tier}
            type="button"
            disabled={disabled}
            onClick={() => handleClick(tier)}
            title={active && allowClear ? `再次点击清除 ${tier} 级` : `设为 ${tier} 级`}
            className={cn(
              'rounded-md border font-mono font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              btnSize,
              active
                ? palette.active
                : cn('border-[#E5E5E7] bg-white text-[#6E6E73]', palette.hover)
            )}
          >
            {tier}
          </button>
        )
      })}
      {allowClear && current ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange('')}
          className={cn(
            'rounded-md border border-[#E5E5E7] bg-white px-2 text-xs text-[#8E8E93] transition-colors hover:bg-[#F2F2F4] hover:text-[#1D1D1F] disabled:cursor-not-allowed disabled:opacity-50',
            size === 'md' ? 'h-8' : 'h-7'
          )}
        >
          清除
        </button>
      ) : null}
    </div>
  )
}
