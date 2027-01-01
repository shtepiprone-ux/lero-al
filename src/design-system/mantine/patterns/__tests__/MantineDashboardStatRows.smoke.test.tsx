/**
 * MantineDashboardStatRows — allZeroState gate smoke (Task 843 Revision 1, F1)
 *
 * Review 1 found that `allZeroState` replaced the rows whenever the caller PASSED it, regardless
 * of whether any row's count was actually non-zero — a consumer that always passes the empty
 * state (the natural AGT-01 call in 854) would hide real non-zero action counts. The fix
 * evaluates `rows.every((r) => r.count === 0)` itself; `count` became `number` (was `ReactNode`,
 * which made that evaluation impossible), with an optional `displayCount` for caller formatting.
 *
 * Covers:
 *   (a) mixed counts [3, 0, 1] + allZeroState passed → 3 row links render, no empty-state text.
 *   (b) all-zero counts [0, 0, 0] + allZeroState passed → the empty-state text renders, 0 links.
 *   (c) all-zero counts [0, 0, 0] with NO allZeroState → the 3 rows still render as links.
 *   (d) `displayCount` renders in place of the raw `count`.
 *   (e) two rows with one `href` render with their own keys (Task 1256, the owner's "fix now", 2026-12-27).
 *
 * Planted-violation (documented, verified once and reverted, see the task's session log for the
 * hash-witness pair): reverting the render condition to `if (allZeroState)` (the pre-fix defect)
 * makes case (a) FAIL — the empty state wrongly replaces the 3 real rows.
 */

import React from 'react'
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { MantineDashboardStatRows, type DashboardStatRow } from '../MantineDashboardStatRows'

beforeAll(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  )
})

function withProvider(children: React.ReactNode) {
  return <MantineProvider theme={theme} env="test">{children}</MantineProvider>
}

const ALL_ZERO_STATE = { icon: <span data-testid="empty-icon">icon</span>, text: 'Nothing needs your attention' }

describe('MantineDashboardStatRows — allZeroState gate (Revision 1, F1)', () => {
  it('(a) mixed counts + allZeroState passed → rows render, not the empty state', () => {
    const rows: DashboardStatRow[] = [
      { label: 'Pending', count: 3, href: '/a', tone: 'warning' },
      { label: 'In review', count: 0, href: '/b', tone: 'neutral' },
      { label: 'Rejected', count: 1, href: '/c', tone: 'danger' },
    ]
    render(withProvider(<MantineDashboardStatRows rows={rows} allZeroState={ALL_ZERO_STATE} state="ready" />))
    expect(screen.getAllByRole('link')).toHaveLength(3)
    expect(screen.queryByText(ALL_ZERO_STATE.text)).not.toBeInTheDocument()
  })

  it('(b) all-zero counts + allZeroState passed → the empty state renders, no row links', () => {
    const rows: DashboardStatRow[] = [
      { label: 'Pending', count: 0, href: '/a', tone: 'warning' },
      { label: 'In review', count: 0, href: '/b', tone: 'neutral' },
      { label: 'Rejected', count: 0, href: '/c', tone: 'danger' },
    ]
    render(withProvider(<MantineDashboardStatRows rows={rows} allZeroState={ALL_ZERO_STATE} state="ready" />))
    expect(screen.getByText(ALL_ZERO_STATE.text)).toBeInTheDocument()
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    // The icon stands beside its text: their row never wraps (Task 1258 Revision 1, owner 2026-12-27).
    expect(screen.getByTestId('empty-icon').parentElement!.style.getPropertyValue('--group-wrap')).toBe('nowrap')
    // The text takes the free space only, so a long one never squeezes the icon.
    expect(screen.getByText(ALL_ZERO_STATE.text).style.flex).toMatch(/^1( 1 0(%|px)?)?$/)
  })

  it('(c) all-zero counts with NO allZeroState → the 3 rows still render as links', () => {
    const rows: DashboardStatRow[] = [
      { label: 'Pending', count: 0, href: '/a', tone: 'warning' },
      { label: 'In review', count: 0, href: '/b', tone: 'neutral' },
      { label: 'Rejected', count: 0, href: '/c', tone: 'danger' },
    ]
    render(withProvider(<MantineDashboardStatRows rows={rows} state="ready" />))
    expect(screen.getAllByRole('link')).toHaveLength(3)
  })

  // AGT-01's hidden and expiring rows drill down to one list, so a row's key cannot be its target.
  it('(e) two rows with the same href keep their own React keys', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows: DashboardStatRow[] = [
      { label: 'Not visible', count: 2, href: '/listings?filter=VISIBLE', tone: 'danger' },
      { label: 'Expiring', count: 3, href: '/listings?filter=VISIBLE', tone: 'warning' },
    ]
    render(withProvider(<MantineDashboardStatRows rows={rows} state="ready" />))
    expect(screen.getAllByRole('link')).toHaveLength(2)
    expect(errors.mock.calls.filter((call) => String(call[0]).includes('same key'))).toEqual([])
    errors.mockRestore()
  })

  it('(d) displayCount renders in place of the raw count', () => {
    const rows: DashboardStatRow[] = [
      { label: 'Pending', count: 1234, displayCount: '1 234', href: '/a', tone: 'warning' },
    ]
    render(withProvider(<MantineDashboardStatRows rows={rows} state="ready" />))
    expect(screen.getByText('1 234')).toBeInTheDocument()
    expect(screen.queryByText('1234')).not.toBeInTheDocument()
  })
})

describe('MantineDashboardStatRows — bars (Task 1258)', () => {
  const RANKED: DashboardStatRow[] = [
    { label: 'Studio in Tirana', count: 10, href: '/a' },
    { label: 'Villa', count: 5 },
    { label: 'Garage', count: 0 },
  ]
  const bars = () => [...document.querySelectorAll<HTMLElement>('[data-bar]')]

  it('[AC3] the largest row is 100% wide, each other its share, a zero row has no bar, and no bar is read aloud', () => {
    render(withProvider(<MantineDashboardStatRows rows={RANKED} bars state="ready" />))
    expect(bars().map((b) => b.style.width)).toEqual(['100%', '50%'])
    for (const bar of bars()) {
      expect(bar).toHaveAttribute('aria-hidden', 'true')
      expect(bar.style.background).toContain('var(--mantine-color-brand-1)')
    }
  })

  it('[AC3] two rows with one label keep their own keys', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows: DashboardStatRow[] = [
      { key: 'l1', label: 'Studio', count: 3 },
      { key: 'l2', label: 'Studio', count: 1 },
    ]
    render(withProvider(<MantineDashboardStatRows rows={rows} bars state="ready" />))
    expect(screen.getAllByText('Studio')).toHaveLength(2)
    expect(errors.mock.calls.filter((call) => String(call[0]).includes('same key'))).toEqual([])
    errors.mockRestore()
  })

  it('[AC3] links, counts and the all-zero text stay', () => {
    const { unmount } = render(withProvider(<MantineDashboardStatRows rows={RANKED} bars state="ready" />))
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('link')).toHaveAttribute('href', '/a')
    for (const count of ['10', '5', '0']) expect(screen.getByText(count)).toBeInTheDocument()
    unmount()
    render(withProvider(<MantineDashboardStatRows rows={[{ label: 'Garage', count: 0 }]} allZeroState={ALL_ZERO_STATE} bars state="ready" />))
    expect(screen.getByText(ALL_ZERO_STATE.text)).toBeInTheDocument()
    expect(bars()).toHaveLength(0)
  })

  it('a linked row is 44px below lg, an unlinked row is the bar row token, and the rows start at the top of the card height', () => {
    render(withProvider(<MantineDashboardStatRows rows={RANKED} bars state="ready" />))
    const linked = screen.getByRole('link').querySelector<HTMLElement>('.mantine-Group-root')!
    const plain = screen.getByText('Villa').closest<HTMLElement>('.mantine-Group-root')!
    // A responsive object goes into the element's own stylesheet rule, the base value included.
    const own = [...linked.classList].find((name) => name.startsWith('__m__-'))!
    const css = [...document.querySelectorAll('style[data-mantine-styles="inline"]')].map((s) => s.textContent ?? '').filter((text) => text.includes(`.${own}{`)).join('')
    expect(css).toContain(`.${own}{min-height:2.75rem;}`)
    expect(css).toMatch(/@media\(min-width: 64em\)\{[^}]*min-height:2rem;/)
    expect(plain.style.minHeight).toBe('2rem')
    const list = screen.getByRole('link').parentElement!
    expect(list.style.flex).toBe('1 0 auto')
    // No `justify` of the pattern's own: the value is the `Stack` default.
    expect(list.style.getPropertyValue('--stack-justify')).toBe('flex-start')
  })

  it('a row without a link keeps the chevron place of the linked rows', () => {
    render(withProvider(<MantineDashboardStatRows rows={RANKED} bars state="ready" />))
    const trailing = (label: string) => screen.getByText(label).closest('.mantine-Group-root')!.lastElementChild!
    expect(trailing('Villa').childElementCount).toBe(trailing('Studio in Tirana').childElementCount)
  })

  it('[AC3] without bars no bar is rendered and the rows keep their height', () => {
    render(withProvider(<MantineDashboardStatRows rows={RANKED} state="ready" />))
    expect(bars()).toHaveLength(0)
    expect(screen.getByText('Villa').closest<HTMLElement>('.mantine-Group-root')!.style.minHeight).toBe('2.75rem')
  })
})
