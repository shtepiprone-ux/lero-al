/**
 * AgentStatisticsView — what its time-axis chart prints (Task 923 Revision 7, owner 2026-10-17): every tick of the 30-day activity axis is the
 * bare day of the month, never a month name; the period with its months is stated once under the card title. The real view and chart patterns are
 * rendered with the Story fixtures and the real `en` messages; ApexCharts is replaced by a stub that records its options.
 */
import React from 'react'
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../../../messages/en.json'
import { formatDateRange } from '@/lib/formatters'
import { blockOk } from '@/lib/dashboard/blockResult'
import { portfolioSegments } from '@/modules/cabinet/statistics/portfolio'
import { compareToPrevious } from '@/lib/dashboard/period'
import { agentCardHref } from '@/modules/cabinet/statistics/hrefs'
import { stubMatchMedia, type ApexProps } from '@/design-system/mantine/patterns/__tests__/chartTestKit'
import { DASHBOARD_PERIOD_NOW } from '@/stories/fixtures/dashboardPeriod.fixture'
import {
  agentStatisticsAllOk,
  activitySeriesCurrentAllOk,
  activitySeriesPreviousAllOk,
  freshnessFresh,
  topListingsAllOk,
  portfolioAllOk,
} from '@/stories/fixtures/agentStatistics.fixtures'

const charts: ApexProps[] = []
vi.mock('next/dynamic', () => ({
  default: () => function ApexStub(props: ApexProps) { charts.push(props); return <div data-testid="apex" data-sparkline={String(Boolean(props.options.chart?.sparkline?.enabled))} /> },
}))
vi.mock('@/design-system/mantine/patterns/useApexFluidBox', () => ({
  useApexFluidBox: () => ({ ref: () => {}, boxWidth: 4000, chartWidth: 4000 }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/en/cabinet/statistics',
  useSearchParams: () => new URLSearchParams(),
}))

import { AgentStatisticsView } from '../AgentStatisticsView'

beforeAll(() => {
  stubMatchMedia()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
beforeEach(() => { charts.length = 0 })

const current = activitySeriesCurrentAllOk()

const portfolioOf = (expired: number, hidden: number) =>
  blockOk(portfolioSegments({ active: 14, pending: 2, inactive: 3, sold: 1, rented: 2, archived: 0, expired }, hidden))

function renderView(portfolio = portfolioAllOk()) {
  render(
    <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
      <MantineProvider theme={theme} env="test">
        <AgentStatisticsView
          data={agentStatisticsAllOk('en')}
          activitySeriesCurrent={current}
          activitySeriesPrevious={activitySeriesPreviousAllOk()}
          freshness={freshnessFresh()}
          topListings={topListingsAllOk('en')}
          portfolio={portfolio}
          locale="en"
          now={DASHBOARD_PERIOD_NOW}
          period={{ kind: '30d' }}
          periodDays={30}
          table={{ sort: 'created_at', direction: 'desc', page: 1 }}
        />
      </MantineProvider>
    </NextIntlClientProvider>,
  )
}

const dailyAxes = () => charts.filter((c) => {
  const cats = (c.options.xaxis?.categories ?? []) as unknown[]
  return cats.length >= 7 && cats.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)))
})

const s = messages.cabinet.statistics
const tab = (label: string) => screen.getByRole('tab', { name: new RegExp(`^${label}`) })
const seriesNames = () => (charts[charts.length - 1].series as { name?: string }[]).map((c) => c.name)
const card = (title: string | RegExp) => screen.getByRole('heading', { name: title }).closest<HTMLElement>('.mantine-Card-root')!

describe('AgentStatisticsView — two activity metrics (Task 1256)', () => {
  it('[AC5] the activity has two metrics, recorded views and WhatsApp clicks, one chart at a time', () => {
    renderView()
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    expect(seriesNames()).toEqual([s.activity_series_views])
    fireEvent.click(tab(s.activity_series_whatsapp))
    expect(seriesNames()).toEqual([s.activity_series_whatsapp])
  })

  it('[AC5] no mini-chart, and no form-inquiries card, column or row', () => {
    renderView()
    expect(tab(s.activity_series_views)).toBeInTheDocument()
    expect(tab(s.activity_series_whatsapp)).toBeInTheDocument()
    expect(document.querySelectorAll('[data-sparkline="true"]')).toHaveLength(0)
    expect(document.body.innerHTML).not.toMatch(/form inquir/i)
  })
})

describe('AgentStatisticsView — the compact dashboard (Task 1258)', () => {
  it('[AC5] has three tiles: active and the two that need a step, with today’s links', () => {
    renderView()
    const data = agentStatisticsAllOk('en')
    if (!data.agt01.ok || !data.agt02.ok) throw new Error('the fixture failed')
    const visible = screen.getAllByText(s.agt02_label)[0].closest<HTMLElement>('.mantine-Card-root')!
    expect(visible).toHaveTextContent(String(data.agt02.data.visible))
    const tiles: [string, number, string][] = [
      [s.agt01_pending, data.agt01.data.pending, agentCardHref('en', 'pending')],
      [s.agt01_expiring, data.agt01.data.expiring, agentCardHref('en', 'expiring')],
    ]
    for (const [label, count, href] of tiles) {
      const tile = screen.getAllByRole('link').find((a) => a.classList.contains('mantine-Card-root') && a.textContent!.includes(label))!
      expect(tile, label).toHaveAttribute('href', href)
      expect(tile, label).toHaveTextContent(String(count))
      expect(tile, label).toHaveTextContent(s.agt01_card_title)
    }
  })

  it('[AC5] each metric has its change in per cent and the full comparison', () => {
    renderView()
    const previous = activitySeriesPreviousAllOk()
    if (!current.ok || !previous.ok) throw new Error('the fixture failed')
    for (const [label, key] of [[s.activity_series_views, 'recordedViews'], [s.activity_series_whatsapp, 'whatsappClicks']] as const) {
      const sum = (points: typeof current.data) => points.reduce((total, p) => total + p[key], 0)
      const comparison = compareToPrevious(sum(current.data), sum(previous.data))
      if (comparison.kind !== 'delta') throw new Error('the fixture has no base')
      const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`)
      expect(tab(label), label).toHaveTextContent(`${sign(comparison.percent)}%`)
      fireEvent.click(tab(label))
      const note = s.agt05_comparison.replace('{delta}', sign(comparison.delta)).replace('{days}', '30')
      expect(document.body.textContent, label).toContain(note.split('{')[0])
    }
  })

  it('[AC5] the portfolio is one row per status, six, whose counts add up to all listings', () => {
    renderView()
    const data = agentStatisticsAllOk('en')
    if (!data.agt02.ok) throw new Error('the fixture failed')
    const total = Object.values(data.agt02.data.statusCounts).reduce((a, b) => a + b, 0)
    const portfolio = card(s.portfolio_card_title)
    const counts = [...portfolio.querySelectorAll<HTMLElement>('[data-count]')].map((el) => Number(el.textContent))
    expect(counts).toHaveLength(6)
    expect(counts.reduce((a, b) => a + b, 0)).toBe(total)
  })

  const archivedRowCount = () => within(card(s.portfolio_card_title)).getByText(messages.listing.status_archived).parentElement!.querySelector('[data-count]')

  it('a listing whose date passed is not active: it is counted in Archived, with the expired ones (owner, 2026-12-27)', () => {
    renderView(portfolioOf(1, 2))
    expect(archivedRowCount()).toHaveTextContent('3')
    expect(within(card(s.portfolio_card_title)).getByText(s.portfolio_segment_visible).closest('a')).toBeNull()
  })

  it('there is no "Expired" status on the dashboard: no row and no tile of its own (owner, 2026-12-27)', () => {
    renderView(portfolioOf(3, 0))
    expect(archivedRowCount()).toHaveTextContent('3')
    expect(within(card(s.portfolio_card_title)).queryByText(/expired/i)).toBeNull()
    const tiles = screen.getAllByRole('link').filter((a) => a.classList.contains('mantine-Card-root'))
    expect(tiles).toHaveLength(2)
    for (const tile of tiles) expect(tile.textContent).not.toMatch(/expired/i)
  })
})

describe('AgentStatisticsView — time axis', () => {
  it('has the 30-day activity chart', () => {
    renderView()
    expect(dailyAxes().length).toBeGreaterThanOrEqual(1)
  })

  it('every tick of the daily axis is the bare day of the month: digits only, never a month name', () => {
    renderView()
    for (const chart of dailyAxes()) {
      const f = chart.options.xaxis?.labels?.formatter as (v: string) => string
      for (const date of chart.options.xaxis!.categories as string[]) {
        expect(f(date), `tick of ${date}`).toBe(String(Number(date.slice(8, 10))))
      }
      expect(chart.options.xaxis?.labels?.rotate).toBe(0)
    }
  })

  it('states the period once under the card title, with both months', () => {
    renderView()
    const dates = current.ok ? current.data.map((p) => p.date) : []
    expect(dates.length).toBeGreaterThan(1)
    const range = formatDateRange(dates[0], dates[dates.length - 1], 'en')
    expect(range).toMatch(/[A-Za-z]{3} \d{1,2} – [A-Za-z]{3} \d{1,2}/)
    expect(screen.getAllByText(range).length).toBeGreaterThanOrEqual(1)
  })
})
