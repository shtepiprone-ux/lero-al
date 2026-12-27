'use client'

import { useTranslations } from 'next-intl'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { Button, Text, useMantineTheme } from '@mantine/core'
import { Check, Eye, FileCheck2, Flag, Inbox, LifeBuoy } from 'lucide-react'
import { MantineDashboardHeader } from '@/design-system/mantine/patterns/MantineDashboardHeader'
import { MantineDashboardPeriodControl, type DashboardPeriodControlLabels } from '@/design-system/mantine/patterns/MantineDashboardPeriodControl'
import {
  MantineDashboardGrid,
  MantineDashboardGridTopRow,
  MantineDashboardGridFull,
} from '@/design-system/mantine/patterns/MantineDashboardGrid'
import { MantineDashboardStatCard } from '@/design-system/mantine/patterns/MantineDashboardStatCard'
import { MantineDashboardCard } from '@/design-system/mantine/patterns/MantineDashboardCard'
import { MantineDashboardWorkList, type DashboardWorkListRow } from '@/design-system/mantine/patterns/MantineDashboardWorkList'
import { MantineDashboardStatRows, type DashboardStatRow } from '@/design-system/mantine/patterns/MantineDashboardStatRows'
import { MantineDashboardMetricPanel, type DashboardMetric } from '@/design-system/mantine/patterns/MantineDashboardMetricPanel'
import { MantineDashboardSparkline } from '@/design-system/mantine/patterns/MantineDashboardSparkline'
import { RelativeTime } from '@/components/shared/RelativeTime'
import { tiraneAbsoluteLabel, serializePeriod, type PeriodSelection } from '@/lib/dashboard/period'
import type { BlockResult } from '@/lib/dashboard/blockResult'
import { AdminDashboardRecentListings } from '@/components/admin/AdminDashboardRecentListings'
import { formatCount, formatDateOnly, formatDateRange, formatDayNumber, formatShortDate } from '@/lib/formatters'
import {
  listingPreviewHref,
  pendingListingsHref,
  pendingReportsHref,
  unassignedSupportHref,
} from '@/modules/admin/dashboard/hrefs'
import { adminHref, type AdminRoute } from '@/lib/auth/adminPages'
import type { AdminDashboardData, Adm11SegmentKey } from '@/modules/admin/dashboard/types'
import type { AdminTrends, TrendPoint, VisibleListingsByCity } from '@/modules/admin/dashboard/trends'
import type { ActivityFreshness, ActivityPoint } from '@/modules/analytics/activity/types'

export interface AdminDashboardViewProps {
  data: AdminDashboardData
  /** The platform activity series over the selected period (849). */
  activity: BlockResult<ActivityPoint[]>
  /** When the activity aggregate was last refreshed (849); a failed read fails the two activity metrics. */
  freshness: BlockResult<ActivityFreshness>
  /** New listings / new users over the period, and the three queue sparklines (7 days). */
  trends: AdminTrends
  /** Visible listings by city (scope "Now"): top five plus Other. */
  cities: BlockResult<VisibleListingsByCity>
  locale: string
  /** The server's request time (ISO) — this view never reads the clock (791 boundary). */
  now: string
  period: PeriodSelection
  /** The resolved period's day count (7, 30, or a custom span) — for the "last N days" label. */
  periodDays: number
}

const CITY_OTHER_KEY = 'other'

const STATUS_ORDER: Exclude<Adm11SegmentKey, 'active_hidden' | 'expired'>[] = [
  'pending',
  'visible',
  'inactive',
  'sold',
  'rented',
  'archived',
]

/** Owner, 2026-12-27: "Expired" is not a status of its own — such a listing is in the archive. Until the status
 *  leaves the database, the dashboard counts it (and a lapsed `active` one) under "Archived". */
const IN_ARCHIVE: Adm11SegmentKey[] = ['expired', 'active_hidden']

function sparklineOf(points: TrendPoint[]) {
  return points.map((p) => ({ date: p.date, value: p.count }))
}

/**
 * `/admin` operations dashboard (Task 853, spec v3.3 §6.1, §16.2, §17.2; rebuilt compact by Task 1258,
 * D78-36): four statistics tiles, one metric panel, two ranked lists, the work lists and the recent
 * listings. Composes only canonical patterns and 847's `AdminDashboardData`. The 791 server→client
 * boundary lesson: this is the client boundary — it receives only serializable data/strings/numbers
 * from `src/app/[locale]/admin/page.tsx` and owns every callback itself (`onRetry` =
 * `router.refresh()`, the period change = `router.replace`).
 */
export function AdminDashboardView({ data, activity, freshness, trends, cities, locale, now, period, periodDays }: AdminDashboardViewProps) {
  const t = useTranslations('admin.dashboard')
  const tl = useTranslations('listing')
  const trep = useTranslations('admin.reports')
  const tsup = useTranslations('admin.support')
  const tCommon = useTranslations('dashboard.common')
  const tp = useTranslations('dashboard.period')
  const theme = useMantineTheme()
  const router = useRouter()
  const pathname = usePathname()

  const onRetry = () => router.refresh()
  // Only `period`, `from` and `to` are written; every other query param is dropped (R9).
  const onPeriodChange = (next: PeriodSelection) =>
    router.replace(`${pathname}?${new URLSearchParams(serializePeriod(next)).toString()}`, { scroll: false })
  const fc = (n: number) => formatCount(n, locale)
  // Task 988: every drill-down opens under the language slug of this page
  const to = (route: AdminRoute) => adminHref(locale, route)
  const shortDate = (d: string) => formatShortDate(d, locale)
  // Task 923 Revision 7: a time-axis tick is the bare day (the month is never repeated per tick); the period is stated ONCE under the card title.
  const rangeOf = (points: ReadonlyArray<{ date: string }>) => formatDateRange(points[0]?.date, points[points.length - 1]?.date, locale)
  const absoluteLabel = (iso: string) => tiraneAbsoluteLabel(iso, locale)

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
  const periodLabel =
    period.kind === 'custom'
      ? t('period_range', { from: formatDateOnly(period.from, locale), to: formatDateOnly(period.to, locale) })
      : t('period_days', { days: periodDays })

  // ── freshness (R8): with a stale aggregate the header reads the last refresh, never `now` ────
  const isStale = freshness.ok && freshness.data.stale
  const lastSuccessAt = freshness.ok ? freshness.data.lastSuccessAt : null
  const updatedAtIso = isStale && lastSuccessAt ? lastSuccessAt : data.refreshedAt
  const updatedAtLabel = `${tCommon('updated_at_prefix')} ${absoluteLabel(updatedAtIso)}`
  const staleTimeLabel = absoluteLabel(lastSuccessAt ?? now)

  const positiveIcon = <Check size={theme.other.iconSize.decorative} color={theme.colors.green[6]} aria-hidden="true" />
  const emptyRowsIcon = <Inbox size={theme.other.iconSize.standard} color={theme.colors.gray[5]} aria-hidden="true" />
  const tileState = (ok: boolean, count: number) => (!ok ? 'error' : count === 0 ? 'zero' : 'ready')

  // ── Row 1 — queue sparklines: new items per completed Tirane day, never a queue size (R4) ───
  function queueSparkline(result: BlockResult<TrendPoint[]>, ariaLabel: string) {
    return result.ok ? (
      <MantineDashboardSparkline
        data={sparklineOf(result.data)}
        color="brand.4"
        valueLabel={fc}
        dateLabel={shortDate}
        ariaLabel={ariaLabel}
      />
    ) : undefined
  }

  const adm02ReviewedLine =
    data.adm02.ok && data.adm02.data.reviewed > 0 ? (
      <Text size="xs" c="gray.5">
        {t('adm02_secondary', { count: data.adm02.data.reviewed })}
      </Text>
    ) : undefined

  const adm06AnomalyLine =
    data.adm06.ok && data.adm06.data.inProgressAnomaly > 0 ? (
      <Text size="xs" c="yellow.7">
        {t('adm06_anomaly', { count: data.adm06.data.inProgressAnomaly })}
      </Text>
    ) : undefined

  // ── Row 2 — the metric panel: two activity metrics (R5, R8) and new listings / new users (R6) ─
  const activityPoints = activity.ok ? activity.data : []
  const activityAllZero = activityPoints.every(
    (p) => p.recordedViews === 0 && p.whatsappClicks === 0,
  )
  // A failed freshness or series read is an error, never a chart of zeros; a stale aggregate still
  // shows its data together with the stale caption.
  const activityFailed = !activity.ok || !freshness.ok
  const activityState: DashboardMetric['state'] = activityFailed ? 'error' : activityAllZero ? 'empty' : 'ready'
  const activityStale = !activityFailed && isStale ? { label: t('activity_stale_label'), time: staleTimeLabel } : undefined
  const newListingPoints = trends.newListings.ok ? trends.newListings.data : []
  const newUserPoints = trends.newUsers.ok ? trends.newUsers.data : []

  // Four different events, four totals — never summed into one number (spec §3.1).
  const totalOf = (values: number[]) => fc(values.reduce((sum, value) => sum + value, 0))
  const activityMetric = (
    key: 'recordedViews' | 'whatsappClicks',
    label: string,
    description: string,
  ): DashboardMetric => ({
    key,
    label,
    total: totalOf(activityPoints.map((p) => p[key])),
    description,
    color: theme.other.chartSeries[key],
    points: activityPoints.map((p) => ({ date: p.date, value: p[key] })),
    state: activityState,
    emptyText: t('activity_empty'),
    stale: activityStale,
  })
  const trendMetric = (key: string, label: string, color: string, result: BlockResult<TrendPoint[]>, points: TrendPoint[]): DashboardMetric => ({
    key,
    label,
    total: totalOf(points.map((p) => p.count)),
    color,
    points: sparklineOf(points),
    state: result.ok ? 'ready' : 'error',
  })
  const metrics: DashboardMetric[] = [
    activityMetric('recordedViews', t('activity_series_views'), t('activity_desc_views')),
    activityMetric('whatsappClicks', t('activity_series_whatsapp'), t('activity_desc_whatsapp')),
    trendMetric('newListings', t('trends_series_listings'), 'brand.4', trends.newListings, newListingPoints),
    trendMetric('newUsers', t('trends_series_users'), 'gray.4', trends.newUsers, newUserPoints),
  ]

  // ── Row 3 — the listing status (ADM-11) and the visible listings by city, ranked ────────────
  // One row per status (owner, 2026-12-27): "Active" is what the public sees; a listing whose date has
  // passed is not active and is counted in "Archived" (`IN_ARCHIVE`).
  const segmentCount = (key: Adm11SegmentKey) => (data.adm11.ok ? (data.adm11.data.segments.find((s) => s.key === key)?.count ?? 0) : 0)
  const statusRows: DashboardStatRow[] = data.adm11.ok
    ? STATUS_ORDER.map((key) => {
        const count = segmentCount(key) + (key === 'archived' ? IN_ARCHIVE.reduce((sum, part) => sum + segmentCount(part), 0) : 0)
        return { key, label: t(`donut_segment_${key}`), count, displayCount: fc(count) }
      })
    : []

  const cityRows = cities.ok ? cities.data.cities : []
  const cityOther = cities.ok ? cities.data.other : 0
  const cityStatRows: DashboardStatRow[] = [
    ...cityRows.map((c) => ({ key: c.key, label: c.name, count: c.count })),
    ...(cityOther > 0 ? [{ key: CITY_OTHER_KEY, label: t('cities_other'), count: cityOther }] : []),
  ].map((row) => ({ ...row, displayCount: fc(row.count) }))

  // ── Row 4 — work lists ──────────────────────────────────────────────────────────────────────
  const adm01Rows: DashboardWorkListRow[] = data.adm01.ok
    ? data.adm01.data.rows.map((row) => ({
        id: row.id,
        href: to(listingPreviewHref(row.id)),
        primary: row.title,
        meta: [row.authorName, <RelativeTime key="t" date={row.createdAt} absoluteLabel={absoluteLabel(row.createdAt)} baseDate={now} focusable={false} />],
        ctaLabel: t('worklist_cta_preview'),
      }))
    : []

  const adm02Rows: DashboardWorkListRow[] = data.adm02.ok
    ? data.adm02.data.rows.map((row) => ({
        id: row.id,
        href: to(pendingReportsHref()),
        primary: tl(`report_reason_${row.reason}` as Parameters<typeof tl>[0]),
        meta: [
          row.listingTitle ?? '—',
          <RelativeTime key="t" date={row.createdAt} absoluteLabel={absoluteLabel(row.createdAt)} baseDate={now} focusable={false} />,
        ],
        status: { label: trep(`status_${row.status}` as Parameters<typeof trep>[0]), tone: 'warning' },
        ctaLabel: t('worklist_cta_review'),
      }))
    : []

  const adm06Rows: DashboardWorkListRow[] = data.adm06.ok
    ? data.adm06.data.rows.map((row) => ({
        id: row.id,
        href: to(unassignedSupportHref()),
        primary: tsup(row.ticketType === 'user_complaint' ? 'type_user_complaint' : 'type_support'),
        meta: [<RelativeTime key="t" date={row.createdAt} absoluteLabel={absoluteLabel(row.createdAt)} baseDate={now} focusable={false} />],
        // R57(a): the ticket's registered meaning, so "Open" / "In progress" look here as they do on /admin/support.
        status: {
          label: tsup(row.status === 'in_progress' ? 'support_status_in_progress' : 'support_status_open'),
          meaning: { variant: 'status', entity: 'ticket', value: row.status },
        },
        ctaLabel: t('worklist_cta_review'),
      }))
    : []

  const locationRows: DashboardWorkListRow[] =
    data.locationRequests.ok
      ? data.locationRequests.data.rows.map((row) => ({
          id: row.id,
          href: adminHref(locale, `/admin/users/${row.id}`),
          primary: row.displayName,
          meta: [[row.city, row.region].filter(Boolean).join(', ')],
          ctaLabel: t('worklist_cta_review'),
        }))
      : []
  const showLocationRequests = !data.locationRequests.ok || data.locationRequests.data.count > 0

  return (
    <MantineDashboardGrid framed={false}>
      <MantineDashboardHeader
        title={t('title')}
        subtitle={t('subtitle')}
        updatedAtLabel={updatedAtLabel}
        periodControl={<MantineDashboardPeriodControl value={period} onChange={onPeriodChange} now={now} labels={periodLabels} />}
      />

      {/* Row 1 — the active listings and the three queues with new-per-day mini-bars. The period control
          does not touch this row. */}
      <MantineDashboardGridTopRow wideFrom="xl">
        <MantineDashboardStatCard
          icon={<Eye size={theme.other.iconSize.standard} aria-hidden="true" />}
          label={t('adm08_label')}
          value={data.adm08.ok ? fc(data.adm08.data.visible) : ''}
          state={data.adm08.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
        <MantineDashboardStatCard
          icon={<FileCheck2 size={theme.other.iconSize.standard} aria-hidden="true" />}
          label={t('adm01_label')}
          value={data.adm01.ok ? fc(data.adm01.data.count) : ''}
          caption={t('adm01_caption')}
          chart={queueSparkline(trends.sparklines.listings, t('adm01_sparkline_aria'))}
          href={to(pendingListingsHref())}
          state={tileState(data.adm01.ok, data.adm01.ok ? data.adm01.data.count : 0)}
          zeroText={t('adm01_zero')}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
        <MantineDashboardStatCard
          icon={<Flag size={theme.other.iconSize.standard} aria-hidden="true" />}
          label={t('adm02_label')}
          value={data.adm02.ok ? fc(data.adm02.data.pending) : ''}
          secondaryLine={adm02ReviewedLine}
          chart={queueSparkline(trends.sparklines.reports, t('adm02_sparkline_aria'))}
          href={to(pendingReportsHref())}
          state={tileState(data.adm02.ok, data.adm02.ok ? data.adm02.data.pending : 0)}
          zeroText={t('adm02_zero')}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
        <MantineDashboardStatCard
          icon={<LifeBuoy size={theme.other.iconSize.standard} aria-hidden="true" />}
          label={t('adm06_label')}
          value={data.adm06.ok ? fc(data.adm06.data.unassigned) : ''}
          caption={t('adm06_caption')}
          secondaryLine={adm06AnomalyLine}
          chart={queueSparkline(trends.sparklines.tickets, t('adm06_sparkline_aria'))}
          href={to(unassignedSupportHref())}
          state={tileState(data.adm06.ok, data.adm06.ok ? data.adm06.data.unassigned : 0)}
          zeroText={t('adm06_zero')}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
      </MantineDashboardGridTopRow>

      {/* Row 2 — one panel over the selected period: a tab for each metric and the chosen one's chart. */}
      <MantineDashboardGridFull>
        <MantineDashboardMetricPanel
          title={t('activity_card_title', { period: periodLabel })}
          scopeLabel={rangeOf(activityPoints.length ? activityPoints : newListingPoints)}
          metrics={metrics}
          dateLabel={formatDayNumber}
          tooltipDateLabel={shortDate}
          valueLabel={fc}
          errorText={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          loadingAriaLabel={tCommon('loading_label')}
        />
      </MantineDashboardGridFull>

      {/* Row 3 — two ranked lists, both "Now". */}
      <MantineDashboardGridTopRow maxColumns={2}>
        <MantineDashboardCard
          title={t('adm11_card_title')}
          scopeLabel={t('scope_now')}
          state={data.adm11.ok ? 'ready' : 'error'}
          errorMessage={data.adm11.ok ? undefined : t(`adm11_error_${data.adm11.error}`)}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          fill
        >
          <MantineDashboardStatRows bars rows={statusRows} state="ready" allZeroState={{ icon: emptyRowsIcon, text: t('adm11_empty') }} />
        </MantineDashboardCard>

        <MantineDashboardCard
          title={t('cities_card_title')}
          scopeLabel={t('scope_now')}
          state={cities.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          fill
        >
          <MantineDashboardStatRows bars rows={cityStatRows} state="ready" allZeroState={{ icon: emptyRowsIcon, text: t('cities_empty') }} />
        </MantineDashboardCard>
      </MantineDashboardGridTopRow>

      {/* Row 4 — the three work lists (ADM-01 first) + conditional location requests; at most 2-up, so the
          work-list text never clips in a narrow card. */}
      <MantineDashboardGridTopRow maxColumns={2}>
        <MantineDashboardCard
          title={t('adm01_card_title')}
          state={data.adm01.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          fill
        >
          <MantineDashboardWorkList
            rows={adm01Rows}
            maxRows={5}
            footer={{ label: t('adm01_view_queue'), href: to(pendingListingsHref()) }}
            state={adm01Rows.length === 0 ? 'empty' : 'ready'}
            emptyIcon={positiveIcon}
            emptyText={t('adm01_zero')}
          />
        </MantineDashboardCard>

        <MantineDashboardCard
          title={t('adm02_list_title')}
          state={data.adm02.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          fill
        >
          <MantineDashboardWorkList
            rows={adm02Rows}
            maxRows={5}
            footer={{ label: t('adm02_view_all'), href: to(pendingReportsHref()) }}
            state={adm02Rows.length === 0 ? 'empty' : 'ready'}
            emptyIcon={positiveIcon}
            emptyText={t('adm02_zero')}
          />
        </MantineDashboardCard>

        <MantineDashboardCard
          title={t('adm06_list_title')}
          state={data.adm06.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
          fill
        >
          <MantineDashboardWorkList
            rows={adm06Rows}
            maxRows={5}
            footer={{ label: t('adm06_view_all'), href: to(unassignedSupportHref()) }}
            state={adm06Rows.length === 0 ? 'empty' : 'ready'}
            emptyIcon={positiveIcon}
            emptyText={t('adm06_zero')}
          />
        </MantineDashboardCard>

        {showLocationRequests && (
          <MantineDashboardCard
            title={t('location_requests_title')}
            state={data.locationRequests.ok ? 'ready' : 'error'}
            errorMessage={t('error_generic')}
            retryLabel={tCommon('retry')}
            onRetry={onRetry}
            fill
          >
            <MantineDashboardWorkList
              rows={locationRows}
              maxRows={5}
              footer={{ label: t('location_requests_view_all'), href: adminHref(locale, '/admin/users?location_request=1') }}
              state={locationRows.length === 0 ? 'empty' : 'ready'}
              emptyIcon={positiveIcon}
              emptyText={t('location_requests_zero')}
            />
          </MantineDashboardCard>
        )}
      </MantineDashboardGridTopRow>

      {/* Row 5 — recent listings, migrated (agent-contract 16d) */}
      <MantineDashboardGridFull>
        <MantineDashboardCard
          title={t('recent_listings_title')}
          scopeLabel={t('scope_now')}
          headerAction={
            <Button component={Link} href={adminHref(locale, '/admin/listings')} variant="transparent" size="sm">
              {t('recent_listings_all')}
            </Button>
          }
          state={data.recentListings.ok ? 'ready' : 'error'}
          errorMessage={t('error_generic')}
          retryLabel={tCommon('retry')}
          onRetry={onRetry}
        >
          {data.recentListings.ok && (
            <AdminDashboardRecentListings
              listings={data.recentListings.data}
              locale={locale}
              now={now}
              emptyText={t('recent_listings_empty')}
            />
          )}
        </MantineDashboardCard>
      </MantineDashboardGridFull>
    </MantineDashboardGrid>
  )
}
