'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Box, Stack, Group, Text, Skeleton, Button, UnstyledButton, useMantineTheme } from '@mantine/core'
import { ChevronRight } from 'lucide-react'
import { MantineEmptyLoadingErrorState } from './MantineEmptyLoadingErrorState'
import { MantineBadge } from './MantineBadge'
import { BADGE_BUCKET_TONES } from '../badgeTones'

export type DashboardStatRowTone = 'positive' | 'warning' | 'danger' | 'neutral'

export interface DashboardStatRow {
  /** The row's own identity when two rows may carry one label (two listings of one title); the label when omitted. */
  key?: string
  label: string
  /** The real numeric count — `allZeroState`'s "every row is 0" test reads this, never
   * `displayCount` (Revision 1, F1: a `ReactNode` count made that test unevaluable). */
  count: number
  /** Locale-formatted count for display, when it differs from the raw number (formatting stays
   * with the caller). Falls back to `count` when omitted. */
  displayCount?: ReactNode
  /** The row's drill-down target. Omitted (Task 890, R5: the activity totals strip), the row is
   * plain text — no anchor and no chevron, because a total that links nowhere must not look like a link. */
  href?: string
  tone?: DashboardStatRowTone
}

export interface MantineDashboardStatRowsProps {
  rows: DashboardStatRow[]
  /** Rendered instead of `rows` only when every row's `count` is `0` and the caller passes this
   * (spec §17.3 — AGT-01's three actions, ADM-09's two breakdown rows). */
  allZeroState?: { icon: ReactNode; text: ReactNode }
  state: 'ready' | 'loading' | 'error'
  /** Row count for the loading skeleton (defaults to `rows.length` when omitted). */
  loadingRowCount?: number
  errorMessage?: string
  retryLabel?: string
  onRetry?: () => void
  loadingAriaLabel?: string
  /** Task 1258 (D78-36): a ranked list. Each row has a bar behind its text, `count` / the largest
   * `count` wide (none at 0); the rows are compact and start at the top of the height the list's card has. */
  bars?: boolean
}

/**
 * Canonical dashboard labelled-count-row list (spec v3.3 §17.2 ADM-09, §17.3 AGT-01/AGT-02).
 *
 * Each row is its own `next/link` anchor with a minimum height of `theme.other.touchTarget`
 * (44px), a label, a count, an optional tone `Badge` (colour is never the only carrier — the
 * badge always shows text) and a trailing chevron (`iconSize.compact`).
 *
 * `allZeroState` replaces the rows only when the caller passes it AND every row's `count` is
 * actually `0` (Revision 1, F1) — this pattern evaluates that condition itself from `count`, so a
 * caller that always passes `allZeroState` can never hide a real non-zero action count.
 *
 * A row without `href` (Task 890) renders as plain text in a `Box` — no anchor, no chevron.
 *
 * `bars` (Task 1258) turns the list into a ranked one; the bar is decoration (`aria-hidden`), the
 * count is the figure. In such a list a linked row is 44px below `lg` and 32px from `lg`, an unlinked
 * one 32px, and a list with links keeps the chevron's place empty in the rows that have none.
 *
 * Production consumers: 853, 854 (not wired in this task).
 */
export function MantineDashboardStatRows({
  rows,
  allZeroState,
  state,
  loadingRowCount,
  errorMessage,
  retryLabel,
  onRetry,
  loadingAriaLabel,
  bars = false,
}: MantineDashboardStatRowsProps) {
  const theme = useMantineTheme()

  if (state === 'loading') {
    const count = loadingRowCount ?? rows.length
    return (
      <Stack gap="sm" aria-busy="true" aria-label={loadingAriaLabel}>
        {Array.from({ length: count }).map((_, i) => (
          <Skeleton key={i} height={theme.other.touchTarget} />
        ))}
      </Stack>
    )
  }

  if (state === 'error') {
    // Revision 1, F3 (GR-0 COMPOSE): the canonical error state is `MantineEmptyLoadingErrorState`
    // (`Alert color="red" variant="light"`, `description`, caller-built `action`) — not a
    // component-local clone of `Text`+`Button`.
    return (
      <MantineEmptyLoadingErrorState
        state="error"
        description={errorMessage}
        action={
          retryLabel ? (
            <Button variant="default" onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : undefined
        }
      />
    )
  }

  if (allZeroState && rows.every((row) => row.count === 0)) {
    // One row (Task 1258 Revision 1, owner 2026-12-27): wrapped, the icon stood alone above a long text.
    return (
      <Group gap="xs" py="sm" wrap="nowrap">
        {allZeroState.icon}
        <Text size="sm" c="gray.5" flex={1}>
          {allZeroState.text}
        </Text>
      </Group>
    )
  }

  // With `bars` (Task 1258) each row's bar is its share of the largest count, and the rows are compact:
  // 32px, a linked one 44px below `lg`, where it is touched.
  const largest = bars ? Math.max(0, ...rows.map((row) => row.count)) : 0
  const anyLink = bars && rows.some((row) => row.href)
  const linkedRowHeight = bars ? { base: theme.other.touchTarget, lg: theme.other.boxSize.dashboardBarRowMinHeight } : theme.other.touchTarget
  const plainRowHeight = bars ? theme.other.boxSize.dashboardBarRowMinHeight : theme.other.touchTarget

  return (
    <Stack gap={bars ? 'tight' : 'xs'} flex={bars ? '1 0 auto' : undefined}>
      {rows.map((row) => {
        const rowHeight = row.href ? linkedRowHeight : plainRowHeight
        const key = row.key ?? row.label
        const bar = bars && row.count > 0 && (
          <Box data-bar aria-hidden="true" pos="absolute" top={0} bottom={0} left={0} w={`${(row.count / largest) * 100}%`} bg="brand.1" bdrs="sm" />
        )
        const content = (
          <Group justify="space-between" wrap="nowrap" gap="sm" mih={rowHeight} pos={bars ? 'relative' : undefined}>
            <Text size="sm" c="gray.8" miw={0}>
              {row.label}
            </Text>
            {/* `flex="0 0 auto"` (Task 890 rev 1): the count never shrinks, so a long label wraps instead of
                clipping the badge in a narrow card. */}
            <Group gap="xs" wrap="nowrap" flex="0 0 auto">
              {row.tone && (
                <MantineBadge variant="tone" tone={BADGE_BUCKET_TONES[row.tone]}>
                  {row.displayCount ?? row.count}
                </MantineBadge>
              )}
              {!row.tone && (
                <Text size="sm" fw={600} c="gray.8" data-count>
                  {row.displayCount ?? row.count}
                </Text>
              )}
              {row.href && <ChevronRight size={theme.other.iconSize.compact} aria-hidden="true" />}
              {/* The chevron's place stays empty in a list that has links, so the counts stand in one column. */}
              {!row.href && anyLink && <Box w={theme.other.iconSize.compact} />}
            </Group>
          </Group>
        )
        // Keyed by the row's own key or its label, never by `href`: two rows may drill down to one list
        // (AGT-01's hidden and expiring), and two listings may have one title (then the caller passes `key`).
        return row.href ? (
          <UnstyledButton key={key} component={Link} href={row.href} mih={rowHeight} display="block" pos={bars ? 'relative' : undefined} px={bars ? 'sm' : undefined}>
            {bar}
            {content}
          </UnstyledButton>
        ) : (
          <Box key={key} mih={rowHeight} pos={bars ? 'relative' : undefined} px={bars ? 'sm' : undefined}>
            {bar}
            {content}
          </Box>
        )
      })}
    </Stack>
  )
}
