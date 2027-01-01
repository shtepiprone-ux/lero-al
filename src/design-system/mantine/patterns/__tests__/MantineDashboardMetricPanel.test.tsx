/**
 * MantineDashboardMetricPanel (Task 1258, AC2): one tab per metric with its label, total and change over one chart, that of the chosen
 * tab; a failed, empty, loading or stale metric shows its own state and the others stay.
 */
import React from 'react'
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { formatDayNumber } from '@/lib/formatters'
import { chartState, stubMatchMedia, type ApexProps } from './chartTestKit'

vi.mock('next/dynamic', () => ({
  default: () => function ApexStub(props: ApexProps) { chartState.last = props; return <div data-testid="apex" /> },
}))
vi.mock('../useApexFluidBox', () => ({
  useApexFluidBox: () => ({ ref: () => {}, boxWidth: 450, chartWidth: 450 }),
}))

import { MantineDashboardMetricPanel, type DashboardMetric } from '../MantineDashboardMetricPanel'

beforeAll(() => {
  stubMatchMedia()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
beforeEach(() => { chartState.last = null })

const points = (base: number) => ['2026-09-01', '2026-09-02', '2026-09-03'].map((date, i) => ({ date, value: base + i }))

const METRICS: DashboardMetric[] = [
  { key: 'views', label: 'Recorded views', total: '1,204', change: { text: '+12%', tone: 'success' }, note: '+129 vs the previous 30 days', description: 'A view is one opening of a listing page', color: 'brand.4', points: points(10), state: 'ready' },
  { key: 'whatsapp', label: 'WhatsApp clicks', total: '86', change: { text: '-4%', tone: 'danger' }, color: 'gray.4', points: points(20), state: 'ready' },
  { key: 'listings', label: 'New listings', total: '41', color: 'brand.4', points: points(30), state: 'ready' },
]

function renderPanel(metrics: DashboardMetric[] = METRICS, onRetry = vi.fn()) {
  render(
    <MantineProvider theme={theme} env="test">
      <MantineDashboardMetricPanel
        title="Platform activity"
        scopeLabel="Sep 1 – Sep 3"
        metrics={metrics}
        dateLabel={formatDayNumber}
        tooltipDateLabel={(d) => d}
        valueLabel={String}
        errorText="Couldn't load this block"
        retryLabel="Retry"
        onRetry={onRetry}
        loadingAriaLabel="Loading"
      />
    </MantineProvider>,
  )
  return onRetry
}

const tab = (label: string) => screen.getByRole('tab', { name: new RegExp(`^${label}`) })
const drawn = () => (chartState.last!.series as { name: string; data: number[] }[]).map((s) => [s.name, s.data])

describe('MantineDashboardMetricPanel (Task 1258)', () => {
  it('[AC2] shows one tab per metric with its label, total and change, and one chart, that of the first metric', () => {
    renderPanel()
    expect(screen.getAllByRole('tab')).toHaveLength(3)
    expect(tab('Recorded views')).toHaveTextContent('1,204')
    expect(tab('Recorded views')).toHaveTextContent('+12%')
    // A tab is a button, which takes phrasing content only: its change badge is in it as a `span`.
    expect(tab('Recorded views').querySelector('.mantine-Badge-root')).toHaveTextContent('+12%')
    expect(tab('Recorded views').querySelector('div')).toBeNull()
    expect(tab('WhatsApp clicks')).toHaveTextContent('86')
    expect(tab('WhatsApp clicks')).toHaveTextContent('-4%')
    expect(tab('Recorded views')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByTestId('apex')).toHaveLength(1)
    expect(drawn()).toEqual([['Recorded views', [10, 11, 12]]])
    expect(screen.getByRole('heading', { name: 'Platform activity' })).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: 'Platform activity' })).toBeInTheDocument()
    expect(screen.getByText('+129 vs the previous 30 days')).toBeInTheDocument()
    expect(screen.getByText('A view is one opening of a listing page')).toBeInTheDocument()
  })

  it('[AC2] a click chooses another metric and its chart', () => {
    renderPanel()
    fireEvent.click(tab('New listings'))
    expect(tab('New listings')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByTestId('apex')).toHaveLength(1)
    expect(drawn()).toEqual([['New listings', [30, 31, 32]]])
    expect(screen.queryByText('+129 vs the previous 30 days')).toBeNull()
  })

  it('[AC2] the arrow keys choose the next and the previous metric', () => {
    renderPanel()
    fireEvent.keyDown(tab('Recorded views'), { key: 'ArrowRight' })
    expect(tab('WhatsApp clicks')).toHaveAttribute('aria-selected', 'true')
    expect(drawn()).toEqual([['WhatsApp clicks', [20, 21, 22]]])
    fireEvent.keyDown(tab('WhatsApp clicks'), { key: 'ArrowLeft' })
    expect(tab('Recorded views')).toHaveAttribute('aria-selected', 'true')
  })

  it('[AC2] a failed metric shows a dash and the error with Retry, and the others stay', () => {
    const onRetry = renderPanel([{ ...METRICS[0], state: 'error' }, METRICS[1], METRICS[2]])
    expect(tab('Recorded views')).toHaveTextContent('—')
    expect(tab('Recorded views')).not.toHaveTextContent('1,204')
    expect(tab('Recorded views')).not.toHaveTextContent('+12%')
    expect(screen.getByText("Couldn't load this block")).toBeInTheDocument()
    expect(screen.queryByTestId('apex')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(tab('WhatsApp clicks')).toHaveTextContent('86')
    fireEvent.click(tab('WhatsApp clicks'))
    expect(screen.getByTestId('apex')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load this block")).toBeNull()
  })

  it('[AC2] an empty metric shows its own text and no chart', () => {
    renderPanel([{ ...METRICS[0], state: 'empty', emptyText: 'No activity in this period' }, METRICS[1]])
    expect(screen.getByText('No activity in this period')).toBeInTheDocument()
    expect(screen.queryByTestId('apex')).toBeNull()
    fireEvent.click(tab('WhatsApp clicks'))
    expect(screen.getByTestId('apex')).toBeInTheDocument()
    expect(screen.queryByText('No activity in this period')).toBeNull()
  })

  it('[AC2] a stale metric shows its badge with the time, a current one does not', () => {
    renderPanel([{ ...METRICS[0], stale: { label: 'Data from', time: '09/17/2026, 10:05 AM' } }, METRICS[1]])
    expect(screen.getByText('Data from 09/17/2026, 10:05 AM')).toBeInTheDocument()
    fireEvent.click(tab('WhatsApp clicks'))
    expect(screen.queryByText('Data from 09/17/2026, 10:05 AM')).toBeNull()
  })

  it('[AC2] a loading metric draws no chart and is announced', () => {
    renderPanel([{ ...METRICS[0], state: 'loading' }, METRICS[1]])
    expect(screen.queryByTestId('apex')).toBeNull()
    expect(screen.getByLabelText('Loading')).toHaveAttribute('aria-busy', 'true')
  })
})
