'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Box, Card, Flex, Group, Stack, Text, ThemeIcon, Skeleton, Button, useMantineTheme, rem } from '@mantine/core'
import { Check } from 'lucide-react'
import { VARIANT_COLORS } from '@/design-system/mantine/notificationVariants'
import { MantineEmptyLoadingErrorState } from './MantineEmptyLoadingErrorState'

export type DashboardStatCardState = 'ready' | 'loading' | 'zero' | 'error'

export interface MantineDashboardStatCardProps {
  /** A 16px icon (`theme.other.iconSize.standard`), drawn beside the label in the muted text colour. */
  icon: ReactNode
  label: string
  /** Formatted by the caller (locale-aware count formatting stays with the consumer). */
  value: ReactNode
  caption?: ReactNode
  /** Optional second caption line (e.g. a breakdown). */
  secondaryLine?: ReactNode
  /** When set, the whole card is one `next/link` anchor (spec §17.1 — one drill-down target). */
  href?: string
  state: DashboardStatCardState
  /** `zero` state positive text, e.g. "Queue is empty". Rendered with a success icon instead of
   * the regular caption — never colour alone (spec §17.1 statuses). */
  zeroText?: ReactNode
  errorMessage?: string
  retryLabel?: string
  onRetry?: () => void
  loadingAriaLabel?: string
  /** A sparkline (or other small chart) at the right of the number, bottom-aligned, at every width. It
   * wraps under the number only where the number's minimum (`dashboardChart.statTextMinWidth`), the gap
   * and the chart's own minimum (`dashboardChart.sparklineMinWidth`) do not fit. Ignored by `loading`
   * and `error`. */
  chart?: ReactNode
}

/**
 * Canonical compact dashboard statistics tile (spec v3.3 §16.1–§17.3; Task 1258, D78-36: the
 * owner's compact cards after the Supabase project page).
 *
 * One look for every consumer: the icon and the label in one row, the value under them (`h5`, from
 * `sm` `h4`), then the caption, the second line or the zero text. `mih` is
 * `theme.other.boxSize.dashboardStatCardMinHeight`, on the card only: a minimum, never a fixed
 * height, so a translated label can still grow the card (agent-contract 7/11).
 *
 * One link target (spec §17.1): with `href`, the `Card` itself renders `component={Link}` so the
 * whole card is a single `<a>`. The `error` state never sets `href` on the card — its Retry
 * `Button` is the only interactive element, and it is never nested inside a link.
 *
 * States: `ready`, `loading` (a skeleton of the same three lines, no digits), `zero` (value renders
 * the caller's `0`, with `zeroText` replacing the caption, shown with a success icon, never colour
 * alone), `error` (label kept; the message stands in the middle of the height a stretched card has,
 * Task 1256 Revision 2; Retry outside any link).
 *
 * With a `chart` the number's slot and the chart's slot are both `flex: 1 1 0`, so they share their row
 * in equal parts (Task 1256 Revision 1) and cards of one width lay out alike. The label above and the
 * lines under that row keep the card's whole width (Task 1258: beside the chart a label broke inside a
 * word at 1440px).
 */
export function MantineDashboardStatCard({
  icon,
  label,
  value,
  caption,
  secondaryLine,
  href,
  state,
  zeroText,
  errorMessage,
  retryLabel,
  onRetry,
  loadingAriaLabel,
  chart,
}: MantineDashboardStatCardProps) {
  const theme = useMantineTheme()
  const minHeight = theme.other.boxSize.dashboardStatCardMinHeight

  if (state === 'loading') {
    return (
      <Card withBorder p="md" mih={minHeight} aria-busy="true" aria-label={loadingAriaLabel}>
        <Stack gap="tight">
          <Skeleton height={theme.fontSizes.sm} width="60%" />
          <Skeleton height={theme.headings.sizes.h4.fontSize} width="40%" />
          <Skeleton height={theme.fontSizes.xs} width="75%" />
        </Stack>
      </Card>
    )
  }

  const header = (
    <Group gap="xs" wrap="nowrap">
      <Box display="flex" flex="0 0 auto" c="gray.5">
        {icon}
      </Box>
      <Text size="sm" c="gray.5" miw={0}>
        {label}
      </Text>
    </Group>
  )

  if (state === 'error') {
    // Revision 1, F3 (GR-0 COMPOSE): icon+label stay outside (kept, per §16.2), the rest composes
    // the canonical `MantineEmptyLoadingErrorState` error state instead of a component-local
    // clone of `Text`+`Button`. No `href` here, so Retry can never be nested in a link.
    // Task 1256 Revision 2: a grid row may stretch this card, so the message stands in the middle of the height left under the label.
    return (
      <Card withBorder p="md" mih={minHeight}>
        <Stack gap="tight" align="flex-start" justify="space-between" flex="1 0 auto">
          {header}
          <Stack justify="center" align="flex-start" flex="1 0 auto">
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
          </Stack>
        </Stack>
      </Card>
    )
  }

  /* GR-3c: a heading size below 640px is at most 20px (`h5`), 24px (`h4`) from `sm`. */
  const figure = (
    <Text fz={{ base: 'h5', sm: 'h4' }} lh={theme.headings.sizes.h4.lineHeight} fw={700} c="gray.8">
      {value}
    </Text>
  )

  const body = (
    <Stack gap="tight">
      {header}
      {chart ? (
        <Flex direction="row" wrap="wrap" align="flex-end" gap="xs">
          <Box flex="1 1 0px" miw={`min(${rem(theme.other.dashboardChart.statTextMinWidth)}, 100%)`}>
            {figure}
          </Box>
          {/* `miw` is required for `flex-basis:0` to size correctly (Task 889 rev 4 deviation, verified
              live): the default `min-width:auto` lets the ApexCharts SVG's JS-measured pixel width feed
              back into this box's content-based auto-minimum, so it never shrinks below whatever size the
              chart happened to render at first. Pinning it to the `sparklineMinWidth` the chart already
              floors at gives the wrap decision the chart's true minimum. */}
          <Box flex="1 1 0px" miw={theme.other.dashboardChart.sparklineMinWidth}>
            {chart}
          </Box>
        </Flex>
      ) : (
        figure
      )}
      {state === 'zero' && zeroText ? (
        <Group gap="xs" wrap="nowrap">
          {/* success color reused from the shared notification-variant map
              (VARIANT_COLORS.success = 'green'), not a fresh invented color. */}
          <ThemeIcon size="sm" color={VARIANT_COLORS.success} variant="light" radius="xl">
            <Check size={theme.other.iconSize.compact} aria-hidden="true" />
          </ThemeIcon>
          <Text size="xs" c="gray.5">
            {zeroText}
          </Text>
        </Group>
      ) : (
        caption && (
          <Text size="xs" c="gray.5">
            {caption}
          </Text>
        )
      )}
      {secondaryLine}
    </Stack>
  )

  if (href) {
    return (
      <Card component={Link} href={href} withBorder p="md" mih={minHeight} display="block">
        {body}
      </Card>
    )
  }

  return (
    <Card withBorder p="md" mih={minHeight}>
      {body}
    </Card>
  )
}
