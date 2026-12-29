'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { EllipsisVertical, Mail, Search } from 'lucide-react'
import { ActionIcon, Anchor, Box, Card, Group, Stack, Text, VisuallyHidden, useMantineTheme } from '@mantine/core'
import { MantineBadge } from './MantineBadge'
import { MantineDropdownMenu, type DropdownMenuItemDef } from './MantineDropdownMenu'
import classes from './MantineSavedSearchCard.module.css'

export interface MantineSavedSearchCardProps {
  name: string
  /** Where a press anywhere on the card goes */
  href: string
  /** The card's link was pressed */
  onOpen: () => void
  /** What the search looks for, written by the consumer */
  criteria: ReactNode
  /** The words of the new-listings badge; absent draws no badge */
  newListingsLabel?: string
  /** The e-mails of the search; absent draws no envelope. A screen reader hears `about` before the frequency */
  email?: { about: string; frequency: string }
  /** The accessible name of the three-dot button */
  actionsLabel: string
  menuItems: DropdownMenuItemDef[]
  /** Written on the three-dot button as `data-search-actions`, so the consumer can give it the focus back */
  actionsId: string
}

/**
 * The card of one saved search (Task 1269). The whole card opens the search; the three-dot button keeps its own press (owner, 2026-12-28). The
 * name and the criteria are written in full and the card grows with them (WCAG 1.4.10); the foot sits on the bottom edge, so the cards of one row
 * line up. It holds no text of its own and no action: the consumer passes every word and every item of the menu.
 */
export function MantineSavedSearchCard({
  name,
  href,
  onOpen,
  criteria,
  newListingsLabel,
  email,
  actionsLabel,
  menuItems,
  actionsId,
}: MantineSavedSearchCardProps) {
  const theme = useMantineTheme()

  return (
    <Card component="article" padding="lg" shadow="sm" h="100%" className={classes.card}>
      {/* The name and the criteria are one group; the foot stands apart from it */}
      <Stack gap="micro" h="100%">
        <Group wrap="nowrap" gap="xs" align="flex-start">
          <Box className={classes.icon} c="gray.9" flex="none">
            <Search size={theme.other.iconSize.standard} aria-hidden />
          </Box>
          <Anchor component={Link} href={href} onClick={onOpen} className={classes.link} c="gray.9" size="md" fw={600} underline="never" flex={1} miw={0}>
            {name}
          </Anchor>
          {/* Positioned, and after the link in the source, so it stays above the link's stretched box. The negative margins keep
              the 44px button from making the name's row taller, and set its dots on the card's right edge. */}
          <Box pos="relative" flex="none" my="-xs" me="-xs">
            <MantineDropdownMenu
              iconOnlyTrigger
              position="bottom-end"
              focusCurrent
              title={name}
              items={menuItems}
              trigger={
                <ActionIcon variant="subtle" color="gray" size={theme.other.touchTarget} aria-label={actionsLabel} data-search-actions={actionsId}>
                  <EllipsisVertical size={theme.other.iconSize.roomy} aria-hidden />
                </ActionIcon>
              }
            />
          </Box>
        </Group>

        {criteria}

        {/* The foot holds what changes about a search: new listings at the left, its e-mails at the right. A search with neither has none */}
        {(newListingsLabel || email) && (
          <Box mt="auto" pt="md">
            <Group justify="space-between" wrap="nowrap" gap="sm" mih={theme.other.iconSize.decorative}>
              {newListingsLabel && (
                // R58: the "N new" counter is the canonical brand count badge (GR-12)
                <MantineBadge variant="count">{newListingsLabel}</MantineBadge>
              )}
              {/* The envelope alone would not say how often; its words do */}
              {email && (
                <Group gap="micro" wrap="nowrap" ml="auto" c="dimmed">
                  <Mail size={theme.other.iconSize.compact} aria-hidden />
                  <Text size="xs" c="dimmed">
                    <VisuallyHidden>{email.about}: </VisuallyHidden>
                    {email.frequency}
                  </Text>
                </Group>
              )}
            </Group>
          </Box>
        )}
      </Stack>
    </Card>
  )
}
