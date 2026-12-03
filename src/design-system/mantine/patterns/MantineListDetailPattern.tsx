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
export function MantineListDetailPattern({ list, detail, hasSelection, listWidth, backLabel, onBack }: MantineListDetailPatternProps) {
  const theme = useMantineTheme()

  return (
    <Flex direction={{ base: 'column', sm: 'row' }} align={{ sm: 'flex-start' }} gap="lg" wrap="nowrap">
      <Box
        display={{ base: hasSelection ? 'none' : 'block', sm: 'block' }}
        w={{ sm: listWidth }}
        maw={{ sm: '50%' }}
        miw={0}
        mah={{ sm: '70dvh' }}
        flex={{ sm: '0 0 auto' }}
        className={classes.scroll}
      >
        {list}
      </Box>
      <Box
        display={{ base: hasSelection ? 'block' : 'none', sm: 'block' }}
        flex={{ sm: '1 1 0%' }}
        miw={0}
        mah={{ sm: '70dvh' }}
        className={classes.scroll}
      >
        <Stack gap="md" align="stretch">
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
      </Box>
    </Flex>
  )
}
