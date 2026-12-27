'use client'

import { useState, type ReactNode } from 'react'
import { Group, ScrollArea, Stack, Tabs, Text } from '@mantine/core'
import { MantineDashboardCard } from './MantineDashboardCard'
import { MantineDashboardLineChart } from './MantineDashboardLineChart'
import { MantineBadge } from './MantineBadge'

export interface DashboardMetric {
  key: string
  /** The tab's name and the chart series' name. */
  label: string
  /** The metric's figure for the whole period, formatted by the caller. */
  total: ReactNode
  /** The change against the period before, already formatted ("+12%"). */
  change?: { text: string; tone: 'success' | 'danger' | 'neutral' }
  /** The full comparison in words, under the chart. */
  note?: ReactNode
  /** What the metric counts, under the chart. */
  description?: ReactNode
  /** A `theme.other.chartSeries` or theme colour (`'<colour>.<shade>'`), never a hex/rgb literal. */
  color: string
  points: { date: string; value: number }[]
  state: 'ready' | 'loading' | 'empty' | 'error'
  emptyText?: string
  /** The data is older than the period asks: the label and the formatted time of the last good refresh. */
  stale?: { label: string; time: string }
}

export interface MantineDashboardMetricPanelProps {
  title: string
  scopeLabel?: ReactNode
  /** The first one is chosen at first. */
  metrics: DashboardMetric[]
  dateLabel: (date: string) => string
  tooltipDateLabel?: (date: string) => string
  valueLabel: (value: number) => string
  errorText: string
  retryLabel: string
  onRetry: () => void
  loadingAriaLabel: string
}

/**
 * Canonical dashboard metric switch over one chart (Task 1258, D78-36: the compact activity block of
 * the Supabase project page).
 *
 * One tab per metric with its label, its total and its change; under them the chart of the chosen
 * metric only, so one card holds what a chart per metric would. A failed metric shows "—" in its tab
 * and the error with Retry in its panel, and the other metrics stay (spec §17.4). An inactive panel
 * holds nothing (`keepMounted={false}`), so one chart is drawn at a time.
 *
 * Composes `MantineDashboardCard` (the shell and its title) and `MantineDashboardLineChart` (the plot
 * and its loading, empty and error frame); the tab list scrolls sideways where it does not fit.
 */
export function MantineDashboardMetricPanel({
  title,
  scopeLabel,
  metrics,
  dateLabel,
  tooltipDateLabel,
  valueLabel,
  errorText,
  retryLabel,
  onRetry,
  loadingAriaLabel,
}: MantineDashboardMetricPanelProps) {
  const [chosen, setChosen] = useState<string | null>(null)
  // A metric the caller no longer passes leaves no tab chosen, so the first one is.
  const active = metrics.some((metric) => metric.key === chosen) ? chosen : (metrics[0]?.key ?? null)

  return (
    <MantineDashboardCard title={title} scopeLabel={scopeLabel} state="ready">
      <Tabs value={active} onChange={setChosen} keepMounted={false}>
        <ScrollArea type="auto" scrollbars="x" scrollbarSize={0}>
          <Tabs.List aria-label={title}>
            {metrics.map((metric) => (
              <Tabs.Tab key={metric.key} value={metric.key}>
                {/* `span`s: a tab is a button, which takes phrasing content only. */}
                <Stack component="span" gap={0} align="flex-start">
                  <Text component="span" size="sm">
                    {metric.label}
                  </Text>
                  <Group component="span" gap="xs" wrap="nowrap">
                    <Text component="span" size="xl" fw={700} c="gray.8">
                      {metric.state === 'error' ? '—' : metric.total}
                    </Text>
                    {metric.state !== 'error' && metric.change && (
                      <MantineBadge variant="tone" tone={metric.change.tone}>
                        {metric.change.text}
                      </MantineBadge>
                    )}
                  </Group>
                </Stack>
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </ScrollArea>

        {metrics.map((metric) => (
          <Tabs.Panel key={metric.key} value={metric.key} pt="md">
            <Stack gap="xs" align="stretch">
              {metric.stale && (
                <Group>
                  <MantineBadge variant="tone" tone="warning">
                    {metric.stale.label} {metric.stale.time}
                  </MantineBadge>
                </Group>
              )}
              <MantineDashboardLineChart
                mode="single"
                data={metric.points.map((point) => ({ date: point.date, [metric.key]: point.value }))}
                series={[{ key: metric.key, label: metric.label, color: metric.color }]}
                dateLabel={dateLabel}
                tooltipDateLabel={tooltipDateLabel}
                valueLabel={valueLabel}
                state={metric.state}
                emptyTitle={metric.emptyText}
                errorText={errorText}
                retryLabel={retryLabel}
                onRetry={onRetry}
                loadingAriaLabel={loadingAriaLabel}
                ariaLabel={metric.label}
              />
              {metric.note && (
                <Text size="xs" c="gray.5">
                  {metric.note}
                </Text>
              )}
              {metric.description && (
                <Text size="xs" c="gray.5">
                  {metric.description}
                </Text>
              )}
            </Stack>
          </Tabs.Panel>
        ))}
      </Tabs>
    </MantineDashboardCard>
  )
}
