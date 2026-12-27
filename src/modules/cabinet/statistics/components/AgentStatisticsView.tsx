'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Box, Button, Flex, Group, Stack, Text, useMantineTheme } from '@mantine/core'
import { Activity, CalendarClock, Clock, Eye, Inbox, MessageCircle } from 'lucide-react'
import { MantineDashboardHeader } from '@/design-system/mantine/patterns/MantineDashboardHeader'
import { MantineDashboardPeriodControl, type DashboardPeriodControlLabels } from '@/design-system/mantine/patterns/MantineDashboardPeriodControl'
import {
  MantineDashboardGrid,
  MantineDashboardGridTopRow,
  MantineDashboardGridFull,
} from '@/design-system/mantine/patterns/MantineDashboardGrid'
import { MantineDashboardCard, type DashboardCardState } from '@/design-system/mantine/patterns/MantineDashboardCard'
import { MantineDashboardStatCard } from '@/design-system/mantine/patterns/MantineDashboardStatCard'
import { MantineDashboardStatRows, type DashboardStatRow } from '@/design-system/mantine/patterns/MantineDashboardStatRows'
import { MantineDashboardMetricPanel, type DashboardMetric } from '@/design-system/mantine/patterns/MantineDashboardMetricPanel'
import { MantineDataTableToCards, type TableColumn, type CardConfig } from '@/design-system/mantine/patterns/MantineDataTableToCards'
import { MantinePagination } from '@/design-system/mantine/patterns/MantinePagination'
import { MantineSelect } from '@/design-system/mantine/patterns/MantineSelect'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { RelativeTime } from '@/components/shared/RelativeTime'
import { AppImage } from '@/design-system/media/AppImage'
import { getListingStatusLabel, LISTING_STATUS_CODES } from '@/lib/i18n/listingStatusLabel'
import { formatCount, formatDate, formatDateOnly, formatDateRange, formatDayNumber, formatShortDate } from '@/lib/formatters'
import { tiraneAbsoluteLabel, compareToPrevious, serializePeriod, type PeriodSelection } from '@/lib/dashboard/period'
import { agentCardHref } from '@/modules/cabinet/statistics/hrefs'
import { AGT10_SORT_TOKENS, sortTokenOf, resolveSortToken, serializeAgt10Table } from '@/modules/cabinet/statistics/tableParams'
import type { AgentStatisticsData, Agt10Row, Agt10Table } from '@/modules/cabinet/statistics/types'
import type { ActivityByListingRow, ActivityFreshness, ActivityPoint } from '@/modules/analytics/activity/types'
import type { TopListingRow } from '@/modules/cabinet/statistics/topListings'
import type { PortfolioSegments } from '@/modules/cabinet/statistics/portfolio'
import { activityStates } from '@/modules/cabinet/statistics/activityState'
import type { BlockResult } from '@/lib/dashboard/blockResult'
import type { ListingStatus, ListingType } from '@/types/database'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'

export interface AgentStatisticsViewProps {
  data: AgentStatisticsData
  /** Task 891 (R1/R3) — the owner's activity aggregate for the current and previous period; each
   * metric's total and comparison and the activity area chart are derived from these, never a
   * second, separate read. */
  activitySeriesCurrent: BlockResult<ActivityPoint[]>
  activitySeriesPrevious: BlockResult<ActivityPoint[]>
  /** Task 891 (R10) — when stale, the header and the activity panel show the last successful refresh
   * time instead of treating a stale value as current; when failed, both activity metrics show their
   * error instead of a false `0`. */
  freshness: BlockResult<ActivityFreshness>
  /** Task 891 (R5) — the already-ranked top-5-by-views rows (page.tsx: `rankTopListings`). */
  topListings: BlockResult<TopListingRow[]>
  /** Task 891 (R6), Task 1258 — the already-computed portfolio counts, one per disjoint status
   * (page.tsx: `portfolioSegments`). */
  portfolio: BlockResult<PortfolioSegments>
  locale: string
  /** The server's request time (ISO) — this view never reads the clock (791 boundary: serializable
   * props only). Drives both the "updated at" label and the period control's "yesterday" bound. */
  now: string
  period: PeriodSelection
  /** The resolved period's day count (7, 30, or a custom span) — for the "last N days" label. */
  periodDays: number
  table: Agt10Table
}

type ActivityMetric = keyof Pick<ActivityByListingRow, 'recordedViews' | 'whatsappClicks'>

function sumMetric(points: ActivityPoint[], metric: ActivityMetric): number {
  return points.reduce((sum, p) => sum + p[metric], 0)
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

/**
 * `/{locale}/cabinet/statistics` — the agent dashboard (Task 854, rebuilt compact by Task 1258,
 * D78-36): three statistics tiles, one metric panel, two ranked lists and the results table. Composes
 * only canonical patterns and 848/849's data; the 791 server→client boundary lesson: this is the
 * client boundary — it receives only serializable
 * data/strings/numbers from `src/app/[locale]/(site)/cabinet/statistics/page.tsx` and owns every callback
 * itself (period/table changes and pagination all become a `router.replace`, never a function prop
 * crossing the server/client boundary).
 */
export function AgentStatisticsView({
  data,
  activitySeriesCurrent,
  activitySeriesPrevious,
  freshness,
  topListings,
  portfolio,
  locale,
  now,
  period,
  periodDays,
  table,
}: AgentStatisticsViewProps) {
  const t = useTranslations('cabinet.statistics')
  const tl = useTranslations('listing')
  const tc = useTranslations('cabinet')
  const tp = useTranslations('dashboard.period')
  const tCommon = useTranslations('dashboard.common')
  const theme = useMantineTheme()
  const router = useRouter()
  const pathname = usePathname()

  const fc = (n: number) => formatCount(n, locale)
  const absoluteLabel = (iso: string) => tiraneAbsoluteLabel(iso, locale)
  const emptyRowsIcon = <Inbox size={theme.other.iconSize.standard} color={theme.colors.gray[5]} aria-hidden="true" />
  const tileState = (ok: boolean, count: number) => (!ok ? 'error' : count === 0 ? 'zero' : 'ready')

  function pushParams(nextPeriod: PeriodSelection, nextTable: Agt10Table) {
    const params = new URLSearchParams({ ...serializePeriod(nextPeriod), ...serializeAgt10Table(nextTable) })
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }
  const onRetry = () => router.refresh()
  const onPeriodChange = (next: PeriodSelection) => pushParams(next, table)
  const onTableChange = (patch: Partial<Agt10Table>) => pushParams(period, { ...table, ...patch, page: patch.page ?? 1 })
  const onPageChange = (page: number) => pushParams(period, { ...table, page })

  const periodLabels: DashboardPeriodControlLabels = {
    label7d: tp('label_7d'),
    label30d: tp('label_30d'),
    labelCustom: tp('label_custom'),
    rangePlaceholder: tp('range_placeholder'),
    scopeLabel: tp('scope_label'),
    errors: {
      end_after_yesterday: tp('error_end_after_yesterday'),
      start_after_end: tp('error_start_after_end'),
      longer_than_90_days: tp('error_longer_than_90_days'),
      invalid_date: tp('error_invalid_date'),
    },
  }

  // ── freshness / staleness (R10) and activity render state (review 1, F2/F3) ────────────────
  const isStale = freshness.ok && freshness.data.stale
  const lastSuccessAt = freshness.ok ? freshness.data.lastSuccessAt : null
  // With a stale aggregate the "updated at" reads the last successful refresh, never `now` — `now`
  // would claim the (stale) activity numbers are current.
  const updatedAtIso = isStale && lastSuccessAt ? lastSuccessAt : now
  const updatedAtLabel = `${tCommon('updated_at_prefix')} ${absoluteLabel(updatedAtIso)}`
  const staleTimeLabel = lastSuccessAt ? absoluteLabel(lastSuccessAt) : absoluteLabel(now)
  const headerStale = isStale ? { label: t('freshness_stale_badge', { time: staleTimeLabel }) } : undefined

  // `activityStates` (review 1, F3): a failed freshness, current- OR previous-period read all put
  // both metrics into `error` (R2 — every series R1 fetches, never a false "no base"); a genuine
  // all-zero period (F2) is `empty`, and a stale aggregate shows its badge with the data.
  const { kpiState, cardState, chartState } = activityStates(freshness, activitySeriesCurrent, activitySeriesPrevious)
  const seriesCurrent = activitySeriesCurrent.ok ? activitySeriesCurrent.data : []
  const seriesPrevious = activitySeriesPrevious.ok ? activitySeriesPrevious.data : []
  const metricState: DashboardMetric['state'] = kpiState === 'error' || chartState === 'error' ? 'error' : chartState

  const periodLabel =
    period.kind === 'custom'
      ? t('agt05_period_range', { from: formatDateOnly(period.from, locale), to: formatDateOnly(period.to, locale) })
      : t('agt05_period_days', { days: periodDays })

  // ── the two activity metrics of the panel (R3) ──────────────────────────────────────────────
  const activityMetric = (key: ActivityMetric, label: string, description: string): DashboardMetric => {
    const current = sumMetric(seriesCurrent, key)
    const comparison = kpiState === 'ready' ? compareToPrevious(current, sumMetric(seriesPrevious, key)) : null
    return {
      key,
      label,
      total: fc(current),
      change:
        comparison?.kind === 'delta'
          ? { text: `${signed(comparison.percent)}%`, tone: comparison.percent > 0 ? 'success' : comparison.percent < 0 ? 'danger' : 'neutral' }
          : undefined,
      note:
        comparison?.kind === 'delta'
          ? t('agt05_comparison', { delta: signed(comparison.delta), days: periodDays })
          : comparison
            ? t('agt05_no_base')
            : undefined,
      description,
      color: theme.other.chartSeries[key],
      points: seriesCurrent.map((p) => ({ date: p.date, value: p[key] })),
      state: metricState,
      emptyText: t('activity_empty'),
      stale: cardState === 'stale' ? { label: t('freshness_stale_label'), time: staleTimeLabel } : undefined,
    }
  }
  const metrics: DashboardMetric[] = [
    activityMetric('recordedViews', t('activity_series_views'), t('activity_desc_views')),
    activityMetric('whatsappClicks', t('activity_series_whatsapp'), t('activity_desc_whatsapp')),
  ]

  // ── top listings by views (R5) ──────────────────────────────────────────────────────────────
  const topListingRows: DashboardStatRow[] = (topListings.ok ? topListings.data : []).map((row) => ({
    key: row.listingId,
    label: row.title,
    count: row.recordedViews,
    displayCount: fc(row.recordedViews),
  }))

  // ── the portfolio, one row per status (R6, Task 1258) ───────────────────────────────────────
  // Owner, 2026-12-27: "Expired" is not a status of its own — such a listing is in the archive, and a listing whose
  // date has passed is not active. Until the status leaves the database, both are counted under "Archived".
  const archivedCount = portfolio.ok ? portfolio.data.archived + portfolio.data.expired + portfolio.data.active_hidden : 0
  const portfolioState: DashboardCardState = portfolio.ok && data.agt02.ok ? 'ready' : 'error'
  const portfolioRows: DashboardStatRow[] = portfolio.ok
    ? [
        { key: 'pending', label: t('agt02_pending'), count: portfolio.data.pending, href: agentCardHref(locale, 'pending') },
        { key: 'visible', label: t('portfolio_segment_visible'), count: portfolio.data.visible },
        { key: 'inactive', label: t('agt02_inactive'), count: portfolio.data.inactive, href: agentCardHref(locale, 'inactive') },
        { key: 'sold', label: t('agt02_sold'), count: portfolio.data.sold, href: agentCardHref(locale, 'sold') },
        { key: 'rented', label: t('agt02_rented'), count: portfolio.data.rented, href: agentCardHref(locale, 'rented') },
        { key: 'archived', label: getListingStatusLabel('archived', tl), count: archivedCount },
      ].map((row) => ({ ...row, displayCount: fc(row.count) }))
    : []

  // ── AGT-10 filters/sort data ─────────────────────────────────────────────────────────────────
  const statusData = [
    { value: '', label: t('agt10_filter_status_all') },
    ...LISTING_STATUS_CODES.map((status) => ({ value: status, label: getListingStatusLabel(status, tl) })),
  ]
  const visibilityData = [
    { value: '', label: t('agt10_filter_visibility_all') },
    { value: 'visible', label: t('agt10_visibility_visible') },
    { value: 'hidden', label: t('agt10_visibility_hidden') },
  ]
  const typeData = [
    { value: '', label: t('agt10_filter_type_all') },
    { value: 'sale', label: tl('sale') },
    { value: 'rent', label: tl('rent') },
  ]
  const sortData = Object.keys(AGT10_SORT_TOKENS).map((token) => ({
    value: token,
    label: t(`agt10_sort_${token}` as Parameters<typeof t>[0]),
  }))
  const currentSortToken = sortTokenOf(table.sort, table.direction)

  function thumbnail(row: Agt10Row): ReactNode {
    return (
      <Box w={theme.other.boxSize.dashboardListingThumb} h={theme.other.boxSize.dashboardListingThumb} bg="gray.1" flex="0 0 auto">
        <AppImage variant="listing-thumb" src={row.coverUrl} alt={row.title} />
      </Box>
    )
  }

  function titleLink(row: Agt10Row): ReactNode {
    return (
      <Text component={Link} href={`/${locale}/listings/${row.slug}`} size="sm" fw={500} c="gray.8">
        {row.title}
      </Text>
    )
  }

  function statusBadge(row: Agt10Row): ReactNode {
    return (
      <MantineBadge variant="status" entity="listing" value={row.status}>
        {getListingStatusLabel(row.status, tl)}
      </MantineBadge>
    )
  }

  function visibilityBadge(row: Agt10Row): ReactNode {
    return (
      <MantineBadge variant="status" entity="listingVisibility" value={row.visible ? 'visible' : 'hidden'}>
        {row.visible ? t('agt10_visibility_visible') : t('agt10_visibility_hidden')}
      </MantineBadge>
    )
  }

  function expiresCell(row: Agt10Row): ReactNode {
    if (!row.expiresAt) return <Text size="sm" c="gray.7">—</Text>
    return (
      <Text size="sm" c="gray.7">
        {formatDate(row.expiresAt, locale)}{' '}
        <Text component="span" size="xs" c="gray.5">
          (<RelativeTime date={row.expiresAt} baseDate={now} absoluteLabel={absoluteLabel(row.expiresAt)} focusable={false} />)
        </Text>
      </Text>
    )
  }

  function viewsCell(row: Agt10Row): ReactNode {
    return <Text size="sm" c="gray.7">{fc(row.recordedViews)}</Text>
  }

  function whatsappCell(row: Agt10Row): ReactNode {
    return <Text size="sm" c="gray.7">{fc(row.whatsappClicks)}</Text>
  }

  function lastActivityCell(row: Agt10Row): ReactNode {
    if (!row.lastActivityDate) return <Text size="sm" c="gray.7">—</Text>
    const label = formatDateOnly(row.lastActivityDate, locale)
    return (
      <Text size="sm" c="gray.7">
        {label}{' '}
        <Text component="span" size="xs" c="gray.5">
          (<RelativeTime date={row.lastActivityDate} baseDate={now} absoluteLabel={label} focusable={false} />)
        </Text>
      </Text>
    )
  }

  function editAction(row: Agt10Row): ReactNode {
    return (
      <Button component={Link} href={`/${locale}/listings/${row.slug}/edit`} variant="subtle" size="xs">
        {t('agt10_edit')}
      </Button>
    )
  }

  // §7.3 (a)/(b), Task 857 R31/R33 + the §19.1 owner decision (cards below 1024): the title wraps at the table-title
  // token width (thumbnail + two-line link); status + visibility, expiry + last activity, and the two counts each
  // stack in one cell; every other column stays `nowrap`. The card keeps every value separately labelled.
  const columns: TableColumn<Agt10Row>[] = [
    { key: 'title', label: t('agt10_col_title'), width: theme.other.layout.tableTitleColumnWidth, wrap: true, render: (row) => <Group gap="sm" wrap="nowrap">{thumbnail(row)}{titleLink(row)}</Group> },
    {
      key: 'status',
      label: t('agt10_col_status'),
      render: (row) => (
        <Stack gap="sm" align="flex-start">
          {statusBadge(row)}
          {visibilityBadge(row)}
        </Stack>
      ),
    },
    {
      key: 'dates',
      label: t('agt10_col_dates'),
      render: (row) => (
        <Stack gap="sm" align="flex-start">
          <Group gap="tight" wrap="nowrap" role="group" aria-label={t('agt10_col_expires')}>
            <CalendarClock size={theme.other.iconSize.badge} aria-hidden="true" />
            {expiresCell(row)}
          </Group>
          <Group gap="tight" wrap="nowrap" role="group" aria-label={t('agt10_col_activity')}>
            <Activity size={theme.other.iconSize.badge} aria-hidden="true" />
            {lastActivityCell(row)}
          </Group>
        </Stack>
      ),
    },
    {
      key: 'counts',
      label: t('agt10_col_activity_counts'),
      align: 'right',
      render: (row) => (
        <Stack gap="sm" align="flex-end">
          <Group gap="tight" wrap="nowrap" role="group" aria-label={t('agt10_col_views')}>
            <Eye size={theme.other.iconSize.badge} aria-hidden="true" />
            {viewsCell(row)}
          </Group>
          <Group gap="tight" wrap="nowrap" role="group" aria-label={t('agt10_col_whatsapp')}>
            <MessageCircle size={theme.other.iconSize.badge} aria-hidden="true" />
            {whatsappCell(row)}
          </Group>
        </Stack>
      ),
    },
    { key: 'actions', label: t('agt10_col_actions'), align: 'right', render: editAction },
  ]

  const card: CardConfig<Agt10Row> = {
    actions: editAction,
    avatar: thumbnail,
    title: titleLink,
    badge: statusBadge,
    meta: [
      { label: t('agt10_col_visibility'), value: visibilityBadge },
      { label: t('agt10_col_expires'), value: expiresCell },
      { label: t('agt10_col_views'), value: viewsCell },
      { label: t('agt10_col_whatsapp'), value: whatsappCell },
      { label: t('agt10_col_activity'), value: lastActivityCell },
    ],
  }

  const agt10Total = data.agt10.ok ? data.agt10.data.total : 0
  const totalPages = data.agt10.ok ? Math.max(1, Math.ceil(data.agt10.data.total / data.agt10.data.pageSize)) : 1
  // R11 (854 review 1, F1): a filter matching nothing is not "no listings yet" — the agent has
  // listings, just none matching. Keep the filter row and use the pattern's own empty path with a
  // different message instead of replacing the whole card with the Add-listing CTA.
  const filtersActive = Boolean(table.status || table.visibility || table.listingType)
  const showAgt10Empty = data.agt10.ok && agt10Total === 0 && !filtersActive

  return (
    <MantineDashboardGrid>
      <MantineDashboardHeader
        title={t('title')}
        subtitle={t('subtitle')}
        updatedAtLabel={updatedAtLabel}
        stale={headerStale}
        periodControl={<MantineDashboardPeriodControl value={period} onChange={onPeriodChange} now={now} labels={periodLabels} />}
      />

      {/* Row 1 — the active listings and the two things that need a step (AGT-02, AGT-01). The period
          control does not touch this row. */}
      <MantineDashboardGridTopRow>
        <MantineDashboardStatCard
          icon={<Eye size={theme.other.iconSize.standard} aria-hidden="true" />}
          label={t('agt02_label')}
          value={data.agt02.ok ? fc(data.agt02.data.visible) : ''}
          state={data.agt02.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
        <MantineDashboardStatCard
          icon={<Clock size={theme.other.iconSize.standard} aria-hidden="true" />}
          label={t('agt01_pending')}
          value={data.agt01.ok ? fc(data.agt01.data.pending) : ''}
          caption={t('agt01_card_title')}
          href={agentCardHref(locale, 'pending')}
          state={tileState(data.agt01.ok, data.agt01.ok ? data.agt01.data.pending : 0)}
          zeroText={t('agt01_zero')}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
        <MantineDashboardStatCard
          icon={<CalendarClock size={theme.other.iconSize.standard} aria-hidden="true" />}
          label={t('agt01_expiring')}
          value={data.agt01.ok ? fc(data.agt01.data.expiring) : ''}
          caption={t('agt01_card_title')}
          href={agentCardHref(locale, 'expiring')}
          state={tileState(data.agt01.ok, data.agt01.ok ? data.agt01.data.expiring : 0)}
          zeroText={t('agt01_zero')}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
      </MantineDashboardGridTopRow>

      {/* Row 2 — one panel over the selected period: views and WhatsApp clicks. */}
      <MantineDashboardGridFull>
        <MantineDashboardMetricPanel
          title={t('activity_card_title', { period: periodLabel })}
          // Task 923 Revision 7: the axis ticks are bare days; the period (with its month) is stated ONCE here, under the title
          scopeLabel={formatDateRange(seriesCurrent[0]?.date, seriesCurrent[seriesCurrent.length - 1]?.date, locale)}
          metrics={metrics}
          dateLabel={formatDayNumber}
          tooltipDateLabel={(d) => formatShortDate(d, locale)}
          valueLabel={fc}
          errorText={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
      </MantineDashboardGridFull>

      {/* Row 3 — two ranked lists: the most viewed listings of the period and the portfolio by status. */}
      <MantineDashboardGridTopRow maxColumns={2}>
        <MantineDashboardCard
          title={t('top_listings_card_title', { period: periodLabel })}
          state={topListings.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          fill
        >
          <MantineDashboardStatRows
            bars
            rows={topListingRows}
            state="ready"
            allZeroState={topListingRows.length === 0 ? { icon: emptyRowsIcon, text: t('top_listings_empty') } : undefined}
          />
        </MantineDashboardCard>

        <MantineDashboardCard
          title={t('portfolio_card_title')}
          state={portfolioState}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          fill
        >
          <MantineDashboardStatRows bars rows={portfolioRows} state="ready" />
        </MantineDashboardCard>
      </MantineDashboardGridTopRow>

      {/* Row 4 — AGT-10 results table/cards, now full width (D854-1 = A). */}
      <MantineDashboardGridFull>
        <MantineDashboardCard
          title={t('agt10_card_title')}
          state={data.agt10.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
        >
          {showAgt10Empty ? (
            <MantineEmptyLoadingErrorState
              state="empty"
              description={t('agt10_empty')}
              action={
                <Button component={Link} href={`/${locale}/listings/create`} color="brand">
                  {tc('add_listing')}
                </Button>
              }
            />
          ) : (
            <Stack gap="md">
              <Flex gap="sm" wrap="wrap" direction={{ base: 'column', sm: 'row' }}>
                <MantineSelect
                  data={statusData}
                  value={table.status ?? ''}
                  onChange={(val) => onTableChange({ status: (val || undefined) as ListingStatus | undefined })}
                  aria-label={t('agt10_col_status')}
                  placeholder={t('agt10_col_status')}
                />
                <MantineSelect
                  data={visibilityData}
                  value={table.visibility ?? ''}
                  onChange={(val) => onTableChange({ visibility: (val || undefined) as Agt10Table['visibility'] })}
                  aria-label={t('agt10_col_visibility')}
                  placeholder={t('agt10_col_visibility')}
                />
                <MantineSelect
                  data={typeData}
                  value={table.listingType ?? ''}
                  onChange={(val) => onTableChange({ listingType: (val || undefined) as ListingType | undefined })}
                  aria-label={tl('offer_type')}
                  placeholder={tl('offer_type')}
                />
                <MantineSelect
                  data={sortData}
                  value={currentSortToken}
                  onChange={(val) => {
                    const token = resolveSortToken(val ?? undefined)
                    onTableChange({ sort: token.sort, direction: token.direction })
                  }}
                  aria-label={t('agt10_sort_label')}
                  placeholder={t('agt10_sort_label')}
                />
              </Flex>

              <MantineDataTableToCards
                columns={columns}
                rows={data.agt10.ok ? data.agt10.data.rows : []}
                card={card}
                cardsBelow="lg"
                emptyLabel={filtersActive ? t('agt10_filtered_empty') : t('agt10_empty')}
              />

              {data.agt10.ok && totalPages > 1 && (
                <Group justify="flex-end">
                  <MantinePagination
                    total={totalPages}
                    value={data.agt10.data.page}
                    onChange={onPageChange}
                    previousLabel={t('pagination_aria_prev')}
                    nextLabel={t('pagination_aria_next')}
                  />
                </Group>
              )}
            </Stack>
          )}
        </MantineDashboardCard>
      </MantineDashboardGridFull>
    </MantineDashboardGrid>
  )
}
