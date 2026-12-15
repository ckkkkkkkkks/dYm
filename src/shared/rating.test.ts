import { describe, expect, it } from 'vitest'
import { isRatingTier, normalizeRating, ratingRank, ratingRankSql } from './rating'

describe('rating helpers', () => {
  it('normalizes valid tiers case-insensitively and rejects invalid values', () => {
    expect(normalizeRating('S')).toBe('S')
    expect(normalizeRating(' a ')).toBe('A')
    expect(normalizeRating('b')).toBe('B')
    expect(normalizeRating('c')).toBe('C')
    expect(normalizeRating('D')).toBe('D')
    expect(normalizeRating('')).toBe('')
    expect(normalizeRating('E')).toBe('')
    expect(normalizeRating(null)).toBe('')
    expect(normalizeRating(undefined)).toBe('')
    expect(normalizeRating(10)).toBe('')
  })

  it('checks rating tiers and ranks S > A > B > C > D > unrated', () => {
    expect(isRatingTier('S')).toBe(true)
    expect(isRatingTier('unrated')).toBe(false)
    expect(ratingRank('S')).toBeGreaterThan(ratingRank('A'))
    expect(ratingRank('A')).toBeGreaterThan(ratingRank('B'))
    expect(ratingRank('B')).toBeGreaterThan(ratingRank('C'))
    expect(ratingRank('C')).toBeGreaterThan(ratingRank('D'))
    expect(ratingRank('D')).toBeGreaterThan(ratingRank(''))
    expect(ratingRank(null)).toBe(0)
  })

  it('builds SQL rank expression for the given column', () => {
    expect(ratingRankSql('posts.rating')).toContain('CASE posts.rating')
    expect(ratingRankSql()).toContain("WHEN 'S' THEN 5")
  })
})
