'use client'

import type { ReactNode } from 'react'
import { Box, Button, Flex, Stack, useMantineTheme } from '@mantine/core'
import { ChevronLeft } from 'lucide-react'
import classes from './MantineListDetailPattern.module.css'

export interface MantineListDetailPatternProps {
  /** The list column: the rows that choose the item. */
  list: ReactNode
  /** The reading pane: the chosen item in full, or its empty / not-found state. */
  detail: ReactNode
  /** Below 640px: `true` shows the pane under the Back button, `false` shows the list alone. From 640px both columns show whatever this is. */
  hasSelection: boolean
  /** Width of the list column from 640px (a theme token, e.g. `theme.other.layout.notificationPanelWidth`). */
  listWidth: number | string
  /** Visible text of the Back button (below 640px, pane only). */
  backLabel: string
  /** Called by the Back button. */
  onBack: () => void
  /**
   * `true` takes the height the page gives (a column `Flex` with a definite height from 640px, a minimum height below it) instead of the bounded 70dvh, and makes the pane a column, so
   * what it shows can stand at its bottom (Task 1235 R3-9, the open chat). Default `false`.
   */
  fill?: boolean
}

/**
 * Canonical list-and-reading-pane pattern (Task 993; Android "Adapt layouts" list-detail, Apple HIG split views).
 * From 640px (`theme.other.mobileGate`, `sm`) the list column (`listWidth`) and the pane stand side by side, each scrolling on its own inside a bounded height.
 * Below 640px one pane shows at a time: the list, or, when `hasSelection`, the pane under a Back button that is the first control of the pane
 * (focus order: Back, then the item's own content). The page owns the selection (an address parameter); the pattern only lays it out.
 * Mechanism (Mantine `responsive-props`, Revision 1 F6): Mantine's responsive style props and `hiddenFrom` are CSS media queries, so the server markup is the final
 * layout on every width: no media-query hook, no first render in the wide layout, no layout shift on a phone. Both columns are always in the markup; the one that
 * does not apply below 640px is `display: none` there, and so is out of the focus order and the accessibility tree.
 */
export function MantineListDetailPattern({ list, detail, hasSelection, listWidth, backLabel, onBack, fill = false }: MantineListDetailPatternProps) {
  const theme = useMantineTheme()
  const bounded = fill ? undefined : { sm: '70dvh' }
  // a `Stack` is a column flex box with no rules of its own; unfilled, the pane stays the plain block it was
  const Pane = fill ? Stack : Box

  return (
    <Flex direction={{ base: 'column', sm: 'row' }} align={{ sm: fill ? 'stretch' : 'flex-start' }} gap="lg" wrap="nowrap" flex={fill ? { base: '1 0 auto', sm: '1 1 0%' } : undefined} mih={fill ? { sm: 0 } : undefined}>
      <Box
        display={{ base: hasSelection ? 'none' : 'block', sm: 'block' }}
        w={{ sm: listWidth }}
        maw={{ sm: '50%' }}
        miw={0}
        mah={bounded}
        flex={{ sm: '0 0 auto' }}
        className={classes.scroll}
      >
        {list}
      </Box>
      <Pane
        display={{ base: hasSelection ? (fill ? 'flex' : 'block') : 'none', sm: fill ? 'flex' : 'block' }}
        flex={{ base: fill ? '1 0 auto' : undefined, sm: '1 1 0%' }}
        miw={0}
        mah={bounded}
        className={classes.scroll}
      >
        <Stack gap="md" align="stretch" flex={fill ? '1 0 auto' : undefined}>
          {hasSelection && (
            <Button
              hiddenFrom="sm"
              variant="default"
              leftSection={<ChevronLeft size={theme.other.iconSize.compact} />}
              onClick={onBack}
              justify="flex-start"
            >
              {backLabel}
            </Button>
          )}
          {detail}
        </Stack>
      </Pane>
    </Flex>
  )
}
