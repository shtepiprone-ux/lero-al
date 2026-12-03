// @vitest-environment node
/**
 * Homepage grid gate, I-C computed-rule comparison (Task 1118, Review 1 F1).
 *
 * Chromium 159 (Playwright 1.65) serializes the computed `align-items: flex-start` as `flow-start` and `flex-end` as
 * `flow-end`. The gate accepts exactly those two spellings; every other difference still fails the row.
 */

import { describe, it, expect } from 'vitest'
import { computedMatches, evaluateHeaderRow } from '../check-homepage-grid.mjs'

describe('computedMatches', () => {
  it.each([
    ['flex-start', 'flex-start'],
    ['flow-start', 'flex-start'],
    ['flow-end', 'flex-end'],
    ['center', 'center'],
  ])('accepts actual=%s for expected=%s', (actual, expected) => {
    expect(computedMatches(actual, expected)).toBe(true)
  })

  it.each([
    ['center', 'flex-start'],
    ['flow-start', 'center'],
    ['start', 'flex-start'],
    ['flow-start', 'flow-end'],
  ])('rejects actual=%s for expected=%s', (actual, expected) => {
    expect(computedMatches(actual, expected)).toBe(false)
  })
})

describe('evaluateHeaderRow at width 320', () => {
  const rect = { x: 0, y: 0, width: 288, height: 48 }

  function geometryWith(alignItems: string) {
    const measured = {
      group: rect,
      title: rect,
      viewAllLink: rect,
      clientWidth: 288,
      scrollWidth: 288,
      computed: {
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        alignItems,
        flexWrap: 'nowrap',
        marginBottom: '24px',
        columnGap: '16px',
      },
    }
    return {
      infra: true,
      live: measured,
      synthetic: { ...measured, computed: { ...measured.computed, columnGap: '0px' } },
    }
  }

  it('reports a different alignItems value', () => {
    const row = evaluateHeaderRow({ geometry: geometryWith('center'), error: undefined, width: 320 })
    expect(row.pass).toBe(false)
    expect(row.reasons).toContain('computed alignItems=center expected=flex-start')
  })

  it('gives no alignItems reason for flow-start', () => {
    const row = evaluateHeaderRow({ geometry: geometryWith('flow-start'), error: undefined, width: 320 })
    expect(row.reasons.filter((reason: string) => reason.includes('alignItems'))).toEqual([])
    expect(row.pass).toBe(true)
  })
})
