export const RATING_TIERS = ['S', 'A', 'B', 'C', 'D'] as const

export type RatingTier = (typeof RATING_TIERS)[number]

/** 空字符串表示未评级 */
export type ManualRating = RatingTier | ''

export type RatingFilter = 'all' | 'unrated' | RatingTier

export const RATING_RANK: Record<RatingTier, number> = {
  S: 5,
  A: 4,
  B: 3,
  C: 2,
  D: 1
}

export const RATING_TIER_LABEL: Record<RatingTier, string> = {
  S: 'S 级',
  A: 'A 级',
  B: 'B 级',
  C: 'C 级',
  D: 'D 级'
}

/** 将任意输入归一化为合法的 S/A/B/C/D，或空串（未评级） */
export function normalizeRating(value: unknown): ManualRating {
  if (typeof value !== 'string') return ''
  const upper = value.trim().toUpperCase()
  return (RATING_TIERS as readonly string[]).includes(upper) ? (upper as RatingTier) : ''
}

export function isRatingTier(value: unknown): value is RatingTier {
  return normalizeRating(value) !== ''
}

export function ratingRank(value: string | null | undefined): number {
  const tier = normalizeRating(value)
  return tier ? RATING_RANK[tier] : 0
}

/** 用于 SQLite 排序（S=5 ... D=1，未评级为 NULL 配合 NULLS LAST 沉底） */
export function ratingRankSql(column = 'rating'): string {
  return `CASE ${column} WHEN 'S' THEN 5 WHEN 'A' THEN 4 WHEN 'B' THEN 3 WHEN 'C' THEN 2 WHEN 'D' THEN 1 ELSE NULL END`
}

export const RATING_BADGE_CLASSES: Record<
  RatingTier,
  { badge: string; active: string; hover: string }
> = {
  S: {
    badge: 'bg-amber-100 text-amber-800 border-amber-300',
    active: 'bg-amber-500 text-white border-amber-500',
    hover: 'hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700'
  },
  A: {
    badge: 'bg-purple-100 text-purple-800 border-purple-300',
    active: 'bg-purple-600 text-white border-purple-600',
    hover: 'hover:border-purple-300 hover:bg-purple-50 hover:text-purple-700'
  },
  B: {
    badge: 'bg-blue-100 text-blue-700 border-blue-300',
    active: 'bg-[#0A84FF] text-white border-[#0A84FF]',
    hover: 'hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700'
  },
  C: {
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    active: 'bg-emerald-600 text-white border-emerald-600',
    hover: 'hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700'
  },
  D: {
    badge: 'bg-zinc-200 text-zinc-700 border-zinc-300',
    active: 'bg-zinc-600 text-white border-zinc-600',
    hover: 'hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-700'
  }
}
