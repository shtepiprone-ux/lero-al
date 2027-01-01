import { describe, it, expect } from 'vitest'
import { portfolioSegments } from '../portfolio'
import type { ListingStatus } from '@/types/database'

function statusCounts(over: Partial<Record<ListingStatus, number>> = {}): Record<ListingStatus, number> {
  return {
    active: 0,
    pending: 0,
    inactive: 0,
    sold: 0,
    rented: 0,
    archived: 0,
    expired: 0,
    ...over,
  }
}

describe('portfolioSegments', () => {
  it('[AC5] the eight counts are disjoint and sum to the whole portfolio', () => {
    const counts = statusCounts({ active: 15, pending: 2, inactive: 3, sold: 1, rented: 2, archived: 1, expired: 1 })
    const hidden = 3
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    const segments = portfolioSegments(counts, hidden)
    expect(Object.keys(segments)).toEqual(['pending', 'visible', 'active_hidden', 'inactive', 'sold', 'rented', 'archived', 'expired'])
    expect(Object.values(segments).reduce((a, b) => a + b, 0)).toBe(total)
  })

  it('visible is active minus hidden', () => {
    expect(portfolioSegments(statusCounts({ active: 12 }), 2).visible).toBe(10)
  })

  it('a hidden active listing is counted as hidden, and a pending one as pending', () => {
    const segments = portfolioSegments(statusCounts({ active: 3, pending: 4 }), 3)
    expect(segments.active_hidden).toBe(3)
    expect(segments.pending).toBe(4)
  })

  it('inactive, sold, rented, archived and expired keep their own counts', () => {
    const counts = statusCounts({ inactive: 1, sold: 2, rented: 3, archived: 4, expired: 5 })
    expect(portfolioSegments(counts, 0)).toMatchObject({ inactive: 1, sold: 2, rented: 3, archived: 4, expired: 5 })
  })

  it('an all-zero portfolio is all-zero counts', () => {
    expect(portfolioSegments(statusCounts(), 0)).toEqual({ pending: 0, visible: 0, active_hidden: 0, inactive: 0, sold: 0, rented: 0, archived: 0, expired: 0 })
  })
})
