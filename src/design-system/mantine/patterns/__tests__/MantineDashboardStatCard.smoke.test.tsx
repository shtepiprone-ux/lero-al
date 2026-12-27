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
import { MantineProvider, rem, type MantineTheme } from '@mantine/core'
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

describe('MantineDashboardStatCard — the text beside a chart (Task 1256 Revision 1)', () => {
  const { dashboardChart } = (theme as unknown as MantineTheme).other

  /** The label, value and caption block: the parent of the label. */
  function textBlock(chart?: React.ReactNode): HTMLElement {
    render(withProvider(<MantineDashboardStatCard icon={<span>icon</span>} label="On moderation" value="12" state="ready" chart={chart} />))
    return screen.getByText('On moderation').parentElement!
  }

  it('beside a chart, from xs2 up, the block takes an equal share and never counts narrower than its token', () => {
    const css = responsiveCss(textBlock(<div data-testid="chart" />))
    expect(css).toContain('@media(min-width: 30em)')
    expect(css).toContain('flex:1 1 0')
    expect(css).toContain(`min-width:min(${rem(200)}, 100%)`)
    expect(dashboardChart.statTextMinWidth).toBe(200)
  })

  it('without a chart the block carries neither value', () => {
    const block = textBlock()
    expect(responsiveCss(block)).toBe('')
    expect(block.style.flex).toBe('')
    expect(block.style.minWidth).toBe('')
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
