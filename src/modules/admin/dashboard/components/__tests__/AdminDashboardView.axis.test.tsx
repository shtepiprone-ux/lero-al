/**
 * AdminDashboardView — what its time-axis charts print (Task 923 Revision 7, owner 2026-10-17): every tick of a daily axis is the bare day of
 * the month, never a month name or a full date, and the period (with its months) is stated ONCE under the card title. The real view and the real
 * chart patterns are rendered with the Story fixtures and the real `en` messages; ApexCharts is replaced by a stub that records its options.
 * Task 1258: four tiles (owner, 2026-12-27: no visibility-check tiles), one metric panel of four tabs and two lists with bars.
 */
import React from 'react'
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider, type MantineTheme } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../../../messages/en.json'
import sqMessages from '../../../../../../messages/sq.json'
import ukMessages from '../../../../../../messages/uk.json'
import itMessages from '../../../../../../messages/it.json'
import { formatCount, formatDateRange } from '@/lib/formatters'
import { blockFail } from '@/lib/dashboard/blockResult'
import { adminHref } from '@/lib/auth/adminPages'
import { hiddenEligibleHref, pendingListingsHref, pendingReportsHref, unassignedSupportHref } from '@/modules/admin/dashboard/hrefs'
import { stubMatchMedia, type ApexProps } from '@/design-system/mantine/patterns/__tests__/chartTestKit'
import { DASHBOARD_PERIOD_NOW } from '@/stories/fixtures/dashboardPeriod.fixture'
import { adminDashboardAllOk, adminTrendsAllOk, adminCitiesAllOk } from '@/stories/fixtures/adminDashboard.fixtures'
import { activitySeriesCurrentAllOk, freshnessFresh } from '@/stories/fixtures/agentStatistics.fixtures'

const charts: ApexProps[] = []
vi.mock('next/dynamic', () => ({
  default: () => function ApexStub(props: ApexProps) { charts.push(props); return <div data-testid="apex" /> },
}))
vi.mock('@/design-system/mantine/patterns/useApexFluidBox', () => ({
  useApexFluidBox: () => ({ ref: () => {}, boxWidth: 4000, chartWidth: 4000 }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/admin',
  useSearchParams: () => new URLSearchParams(),
}))

import { AdminDashboardView } from '../AdminDashboardView'

beforeAll(() => {
  stubMatchMedia()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
beforeEach(() => { charts.length = 0 })

const trends = adminTrendsAllOk(30)
const activity = activitySeriesCurrentAllOk(30)

function renderView(series: typeof activity = activity, data = adminDashboardAllOk('en'), trendData: typeof trends = trends) {
  render(
    <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
      <MantineProvider theme={theme} env="test">
        <AdminDashboardView
          data={data}
          activity={series}
          freshness={freshnessFresh()}
          trends={trendData}
          cities={adminCitiesAllOk()}
          locale="en"
          now={DASHBOARD_PERIOD_NOW}
          period={{ kind: '30d' }}
          periodDays={30}
        />
      </MantineProvider>
    </NextIntlClientProvider>,
  )
}

/** The daily axes: the charts whose x categories are ISO dates. */
function dailyAxes() {
  return charts.filter((c) => {
    const cats = (c.options.xaxis?.categories ?? []) as unknown[]
    return cats.length >= 7 && cats.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)))
  })
}

const d = messages.admin.dashboard
const METRIC_LABELS = [d.activity_series_views, d.activity_series_whatsapp, d.trends_series_listings, d.trends_series_users]
const tab = (label: string) => screen.getByRole('tab', { name: new RegExp(`^${label}`) })
const seriesNames = () => (charts[charts.length - 1].series as { name?: string }[]).map((s) => s.name)
const card = (title: string | RegExp) => screen.getByRole('heading', { name: title }).closest<HTMLElement>('.mantine-Card-root')!
/** Chooses each metric in turn; the chart drawn last is the chosen one's. */
function eachMetric(check: (label: string) => void) {
  for (const label of METRIC_LABELS) {
    charts.length = 0
    fireEvent.click(tab(label))
    if (!charts.length) fireEvent.click(tab(label))
    check(label)
  }
}

describe('AdminDashboardView — two activity metrics (Task 1256)', () => {
  it('[AC5] the platform activity has the tabs of recorded views and WhatsApp clicks, and no form inquiries', () => {
    renderView()
    expect(seriesNames()).toEqual([d.activity_series_views])
    fireEvent.click(tab(d.activity_series_whatsapp))
    expect(seriesNames()).toEqual([d.activity_series_whatsapp])
    expect(screen.getAllByText('Recorded views').length).toBeGreaterThanOrEqual(1)
    expect(charts.flatMap((c) => (c.series as { name?: string }[]).map((s) => s.name))).not.toContain('Form inquiries')
    expect(document.body.innerHTML).not.toMatch(/form inquir/i)
  })

  it('the chart box of the panel grows from the trend chart height (Task 1256 Revision 1, Task 1258)', () => {
    renderView()
    const box = within(card(/^Platform activity/)).getByTestId('apex').parentElement!
    expect(box.style.flex).toBe(`1 0 ${(theme as unknown as MantineTheme).other.boxSize.dashboardTrendChartMinHeight}`)
    expect(screen.getAllByTestId('apex').filter((el) => card(/^Platform activity/).contains(el))).toHaveLength(1)
  })

  it('[AC5] "no activity" needs views and WhatsApp clicks both zero', () => {
    const zero = activity.ok ? activity.data.map((p) => ({ date: p.date, recordedViews: 0, whatsappClicks: 0 })) : []
    expect(zero.length).toBeGreaterThan(0)
    renderView({ ok: true, data: zero as never })
    expect(screen.getByText(messages.admin.dashboard.activity_empty)).toBeInTheDocument()
  })
})

describe('AdminDashboardView — failed work lists (Task 1256 Revision 2)', () => {
  it('each of the four failed work-list cards takes its row height and centres its error in it', () => {
    const failed = blockFail('query_failed')
    renderView(activity, { ...adminDashboardAllOk('en'), adm01: failed, adm02: failed, adm06: failed, locationRequests: failed })
    const d = messages.admin.dashboard
    for (const title of [d.adm01_card_title, d.adm02_list_title, d.adm06_list_title, d.location_requests_title]) {
      const card = screen.getByRole('heading', { name: title }).closest<HTMLElement>('.mantine-Card-root')!
      expect(card.style.height, title).toBe('100%')
      expect(card.querySelector<HTMLElement>('.mantine-Alert-root')!.parentElement!.style.flex, title).toBe('1 0 auto')
    }
  })
})

describe('AdminDashboardView — time axes', () => {
  it('has a 30-day chart for each of the four metrics', () => {
    renderView()
    let drawn = 0
    eachMetric((label) => { expect(dailyAxes().length, label).toBeGreaterThanOrEqual(1); drawn += 1 })
    expect(drawn).toBe(4)
  })

  it('every tick of every daily axis is the bare day of the month: digits only, no month name', () => {
    renderView()
    eachMetric(() => {
      for (const chart of dailyAxes()) {
        const f = chart.options.xaxis?.labels?.formatter as (v: string) => string
        for (const date of chart.options.xaxis!.categories as string[]) {
          const text = f(date)
          expect(text, `tick of ${date}`).toMatch(/^\d{1,2}$/)
          expect(text).toBe(String(Number(date.slice(8, 10))))
        }
        expect(chart.options.xaxis?.labels?.rotate).toBe(0)
      }
    })
  })

  it('states the period once under the card title, with both months, and never in a tick', () => {
    renderView()
    const dates = activity.ok ? activity.data.map((p) => p.date) : []
    expect(dates).toHaveLength(30)
    const range = formatDateRange(dates[0], dates[dates.length - 1], 'en')
    expect(range).toMatch(/[A-Za-z]{3} \d{1,2} – [A-Za-z]{3} \d{1,2}/)
    expect(within(card(/^Platform activity/)).getAllByText(range)).toHaveLength(1)
  })
})

describe('AdminDashboardView — the compact dashboard (Task 1258)', () => {
  it('[AC4] has the four tiles, each with today’s link, and no visibility-check tile (owner, 2026-12-27)', () => {
    renderView()
    const linkOf = (href: string, label: string) => screen.queryAllByRole('link').filter((a) => a.getAttribute('href') === href && a.textContent!.includes(label))
    const tiles: [string, Parameters<typeof adminHref>[1]][] = [
      [d.adm01_label, pendingListingsHref()],
      [d.adm02_label, pendingReportsHref()],
      [d.adm06_label, unassignedSupportHref()],
    ]
    for (const [label, route] of tiles) expect(linkOf(adminHref('en', route), label), label).toHaveLength(1)
    const hrefs = screen.queryAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs).not.toContain(adminHref('en', hiddenEligibleHref('no_expiry')))
    expect(hrefs).not.toContain(adminHref('en', hiddenEligibleHref('expired')))
    // the first "Active" of the page is the tile; the status list below has a row of the same name
    const active = screen.getAllByText(d.adm08_label)[0].closest<HTMLElement>('.mantine-Card-root')!
    expect(active).toHaveTextContent('900')
    // its name and its figure only: no caption under them
    expect([...active.querySelectorAll('.mantine-Text-root')].map((text) => text.textContent)).toEqual([d.adm08_label, '900'])
    expect(active.closest('a')).toBeNull()
  })

  it('[AC4] the four metrics carry their totals', () => {
    renderView()
    expect(screen.getAllByRole('tab')).toHaveLength(4)
    const sum = (values: number[]) => formatCount(values.reduce((a, b) => a + b, 0), 'en')
    const points = activity.ok ? activity.data : []
    expect(tab(d.activity_series_views)).toHaveTextContent(sum(points.map((p) => p.recordedViews)))
    expect(tab(d.activity_series_whatsapp)).toHaveTextContent(sum(points.map((p) => p.whatsappClicks)))
    expect(tab(d.trends_series_listings)).toHaveTextContent(sum(trends.newListings.ok ? trends.newListings.data.map((p) => p.count) : []))
    expect(tab(d.trends_series_users)).toHaveTextContent(sum(trends.newUsers.ok ? trends.newUsers.data.map((p) => p.count) : []))
    expect(screen.getByText(d.activity_desc_views)).toBeInTheDocument()
  })

  it('[AC4] the listing status is one row per status, six, and the cities are the top five and Other', () => {
    renderView()
    const status = within(card(d.adm11_card_title))
    for (const label of [d.donut_segment_pending, d.donut_segment_visible, d.donut_segment_inactive, d.donut_segment_sold, d.donut_segment_rented, d.donut_segment_archived]) {
      expect(status.getByText(label), label).toBeInTheDocument()
    }
    expect(card(d.adm11_card_title).querySelectorAll('[data-bar]')).toHaveLength(6)
    // no "Expired" status (owner, 2026-12-27): an expired listing, and one whose date passed, is in the archive
    const segments = adminDashboardAllOk('en').adm11
    if (!segments.ok) throw new Error('the fixture failed')
    const of = (key: string) => segments.data.segments.find((segment) => segment.key === key)!.count
    expect(of('expired') + of('active_hidden')).toBeGreaterThan(0)
    expect(status.queryByText(/expired/i)).toBeNull()
    expect(status.getByText(d.donut_segment_archived).parentElement!.querySelector('[data-count]')).toHaveTextContent(formatCount(of('archived') + of('expired') + of('active_hidden'), 'en'))
    const cities = within(card(d.cities_card_title))
    for (const label of ['Tirana', 'Durrës', 'Vlorë', 'Shkodër', 'Berat', d.cities_other]) expect(cities.getByText(label), label).toBeInTheDocument()
  })

  it('[AC4] a failed "New users" leaves "New listings" readable', () => {
    renderView(activity, adminDashboardAllOk('en'), { ...trends, newUsers: blockFail('query_failed') })
    expect(tab(d.trends_series_users)).toHaveTextContent('—')
    fireEvent.click(tab(d.trends_series_listings))
    expect(tab(d.trends_series_listings)).not.toHaveTextContent('—')
    expect(seriesNames()).toEqual([d.trends_series_listings])
    fireEvent.click(tab(d.trends_series_users))
    expect(screen.getByText(d.error_generic)).toBeInTheDocument()
  })

  it('a pending listing has one word on the tile and in the status list, on both dashboards, in the four languages (owner, 2026-12-27)', () => {
    for (const [locale, file] of Object.entries({ en: messages, sq: sqMessages, uk: ukMessages, it: itMessages })) {
      expect(file.admin.dashboard.adm01_label, locale).toBeTruthy()
      expect(file.cabinet.statistics.agt01_pending, locale).toBeTruthy()
      expect(file.admin.dashboard.donut_segment_pending, locale).toBe(file.admin.dashboard.adm01_label)
      expect(file.cabinet.statistics.agt02_pending, locale).toBe(file.cabinet.statistics.agt01_pending)
    }
  })

  it('[AC6] "Sold" and "Rented" are one word with no bracket in the four languages', () => {
    for (const [locale, file] of Object.entries({ en: messages, sq: sqMessages, uk: ukMessages, it: itMessages })) {
      const texts = [file.admin.dashboard.donut_segment_sold, file.admin.dashboard.donut_segment_rented, file.cabinet.statistics.agt02_sold, file.cabinet.statistics.agt02_rented]
      for (const text of texts) {
        expect(text, locale).toBeTruthy()
        expect(text, locale).not.toMatch(/[()]/)
      }
    }
  })
})
