/**
 * MantineDashboardStatCard — single-link-target structure smoke (Task 843 Revision 1, F4)
 *
 * Spec §17.1's single drill-down target rule: with `href`, the whole card is exactly one `<a>`,
 * and its `error` state's Retry `<button>` is never nested inside a link (the error branch never
 * sets `href` on the card).
 *
 * Covers:
 *   1. `state="ready"` + `href` → exactly one `<a>`, containing both the label and value text, no
 *      nested `<a>`.
 *   2. `state="error"` + `onRetry` → a `<button>` whose `closest('a')` is `null`; clicking it
 *      calls `onRetry` exactly once.
 *   3. `state="error"` renders no `0`/value text (never fabricates a value on failure).
 *
 * Planted-violation (documented, verified once and reverted, see the task's session log for the
 * hash-witness pair): passing `href` through to the error branch's `Card` (the pre-fix-adjacent
 * defect this smoke test guards against) makes the `closest('a') === null` assertion FAIL.
 */

import React from 'react'
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MantineProvider, type MantineTheme } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { MantineDashboardStatCard } from '../MantineDashboardStatCard'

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

describe('MantineDashboardStatCard — single link target (Revision 1, F4)', () => {
  it('ready + href renders exactly one <a> containing the label and value, no nested <a>', () => {
    render(
      withProvider(
        <MantineDashboardStatCard
          icon={<span>icon</span>}
          label="On moderation"
          value="12"
          href="/admin/listings?status=pending"
          state="ready"
        />,
      ),
    )
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveTextContent('On moderation')
    expect(links[0]).toHaveTextContent('12')
    expect(links[0].querySelectorAll('a')).toHaveLength(0)
  })

  it('error + onRetry renders a Retry button never nested in a link, and calls onRetry once', () => {
    const onRetry = vi.fn()
    render(
      withProvider(
        <MantineDashboardStatCard
          icon={<span>icon</span>}
          label="On moderation"
          value="12"
          state="error"
          errorMessage="Couldn't load this metric"
          retryLabel="Retry"
          onRetry={onRetry}
        />,
      ),
    )
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    const button = screen.getByRole('button', { name: 'Retry' })
    expect(button.closest('a')).toBeNull()
    fireEvent.click(button)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('error state renders no value/0 text', () => {
    render(
      withProvider(
        <MantineDashboardStatCard
          icon={<span>icon</span>}
          label="On moderation"
          value="12"
          state="error"
          errorMessage="Couldn't load this metric"
        />,
      ),
    )
    expect(screen.queryByText('12')).not.toBeInTheDocument()
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })
})

/** The responsive style props of an element: Mantine writes them as a `<style data-mantine-styles="inline">` rule of the element's own `__m__-` class. */
function responsiveCss(element: Element): string {
  const own = [...element.classList].find((name) => name.startsWith('__m__-'))
  if (!own) return ''
  return [...document.querySelectorAll('style[data-mantine-styles="inline"]')].map((s) => s.textContent ?? '').filter((css) => css.includes(`.${own}{`)).join('')
}

/** What the chart shares its row with: the slot of the number with a chart, the number itself without one. */
function numberBlock(chart?: React.ReactNode): HTMLElement {
  render(withProvider(<MantineDashboardStatCard icon={<span>icon</span>} label="On moderation" value="12" state="ready" chart={chart} />))
  const number = screen.getByText('12')
  return chart ? number.parentElement! : number
}

describe('MantineDashboardStatCard — the number beside a chart (Task 1256 Revision 1, Task 1258)', () => {
  const { dashboardChart } = (theme as unknown as MantineTheme).other

  it('the label and the lines under the number keep the whole card width, outside the chart’s row', () => {
    render(withProvider(<MantineDashboardStatCard icon={<span>icon</span>} label="On moderation" value="12" state="zero" zeroText="Nothing waits" chart={<div data-testid="chart" />} />))
    const row = screen.getByTestId('chart').parentElement!.parentElement!
    expect(row).toContainElement(screen.getByText('12'))
    expect(row).not.toContainElement(screen.getByText('On moderation'))
    expect(row).not.toContainElement(screen.getByText('Nothing waits'))
  })

  it('the chart stands beside the number at every width, bottom-aligned, and wraps only under the two minimums', () => {
    const block = numberBlock(<div data-testid="chart" />)
    const row = block.parentElement!
    const chartBox = screen.getByTestId('chart').parentElement!
    expect(row.style.flexDirection).toBe('row')
    expect(row.style.flexWrap).toBe('wrap')
    expect(row.style.alignItems).toBe('flex-end')
    expect(responsiveCss(row)).toBe('')
    expect(block.style.flex).toMatch(/^1 1 0(px)?$/)
    expect(chartBox.style.flex).toMatch(/^1 1 0(px)?$/)
    expect(chartBox.style.minWidth).toContain('6rem')
    expect(dashboardChart.statTextMinWidth).toBe(112)
    expect(dashboardChart.sparklineMinWidth).toBe(96)
    expect(dashboardChart.sparklineHeight).toBe(40)
  })

  it('without a chart the number carries neither value', () => {
    const block = numberBlock()
    // its own stylesheet holds the two font sizes only, neither a flex nor a minimum width
    expect(responsiveCss(block).replaceAll(/@media\([^)]*\)/g, '')).not.toMatch(/flex|min-width/)
    expect(block.style.flex).toBe('')
    expect(block.style.minWidth).toBe('')
  })
})

describe('MantineDashboardStatCard — the compact tile (Task 1258)', () => {
  const { boxSize } = (theme as unknown as MantineTheme).other

  it('[AC1] the icon and the label stand in one row, with no icon badge', () => {
    render(withProvider(<MantineDashboardStatCard icon={<span data-testid="tile-icon">icon</span>} label="On moderation" value="12" state="ready" />))
    const row = screen.getByText('On moderation').parentElement!
    expect(row).toHaveClass('mantine-Group-root')
    expect(row).toContainElement(screen.getByTestId('tile-icon'))
    expect(document.querySelector('.mantine-ThemeIcon-root')).toBeNull()
  })

  it('[AC1] the card has the compact padding and height token, and nothing inside it repeats the height', () => {
    render(withProvider(<MantineDashboardStatCard icon={<span>icon</span>} label="On moderation" value="12" caption="Listings" state="ready" />))
    const card = document.querySelector<HTMLElement>('.mantine-Card-root')!
    expect(boxSize.dashboardStatCardMinHeight).toBe('6rem')
    expect(card.style.padding).toBe('var(--mantine-spacing-md)')
    expect(card.style.minHeight).toBe(boxSize.dashboardStatCardMinHeight)
    expect([...card.querySelectorAll<HTMLElement>('*')].filter((el) => el.style.minHeight === boxSize.dashboardStatCardMinHeight)).toHaveLength(0)
  })

  it('[AC1] the value is h5 on a phone and h4 from sm up', () => {
    render(withProvider(<MantineDashboardStatCard icon={<span>icon</span>} label="On moderation" value="12" state="ready" />))
    const value = screen.getByText('12')
    // With a responsive object Mantine writes the base value into the element's own stylesheet rule too, never inline.
    expect(responsiveCss(value)).toContain('font-size:var(--mantine-h5-font-size)')
    expect(responsiveCss(value)).toContain('font-size:var(--mantine-h4-font-size)')
  })
})

describe('MantineDashboardStatCard — the error in a stretched card (Task 1256 Revision 2)', () => {
  it('the body grows into the card and the message stands in the middle of what is left, at its own width', () => {
    render(withProvider(<MantineDashboardStatCard icon={<span>icon</span>} label="On moderation" value="12" state="error" errorMessage="Couldn't load this metric" retryLabel="Retry" />))
    const wrapper = screen.getByRole('alert').parentElement!
    expect(wrapper.style.flex).toBe('1 0 auto')
    expect(wrapper.style.getPropertyValue('--stack-justify')).toBe('center')
    expect(wrapper.style.getPropertyValue('--stack-align')).toBe('flex-start')
    expect(wrapper.parentElement!.style.flex).toBe('1 0 auto')
  })

  it('the body of a ready card carries no flex', () => {
    render(withProvider(<MantineDashboardStatCard icon={<span>icon</span>} label="On moderation" value="12" state="ready" />))
    const body = screen.getByText('On moderation').parentElement!.parentElement!
    expect(body).toHaveClass('mantine-Stack-root')
    expect(body.style.flex).toBe('')
  })
})
