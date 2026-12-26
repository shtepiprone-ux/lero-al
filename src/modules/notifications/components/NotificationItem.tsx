'use client'

import Link from 'next/link'
import { useTranslations, useLocale } from 'next-intl'
import { Anchor, Box, Group, Text, useMantineTheme } from '@mantine/core'
import { useHover } from '@mantine/hooks'

// Task 861 R4c — the unread tint / hover tint that lived in `NotificationItem.module.css`, relocated
// UNCHANGED (5% resting, 10% hover of `--primary`) onto Mantine's `bg` prop; the CSS module is deleted.
// Task 993: exported so a row of the notifications page tints its unread rows with the same two values.
export const UNREAD_BG = 'color-mix(in oklab, var(--primary) 5%, transparent)'
export const UNREAD_HOVER_BG = 'color-mix(in oklab, var(--primary) 10%, transparent)'
import { notificationAge, resolveNotificationText } from '@/modules/notifications/lib/notificationText'
import type { Notification, NotificationType } from '@/types/database'

const TYPE_ICON: Record<NotificationType, string> = {
  new_message:            '💬',
  listing_status_change:  '🏠',
  saved_search_match:     '🔔',
  support_reply:          '🎧',
  listing_expires_soon:   '⏰',
  agent_verified:         '✅',
  marketing:              '📢',
  report_outcome:         '🛡️',
  price_change:           '💰',
  company_status:         '🏢',
}

interface Props {
  notification: Notification
  /** Task 993: called when the item is followed to the notifications page (the drawer closes); the item itself marks nothing read — the page does when it shows the text. */
  onOpen: () => void
}

export function NotificationItem({ notification, onOpen }: Props) {
  const t = useTranslations('notifications')
  const tl = useTranslations('listing')
  const locale = useLocale()
  const theme = useMantineTheme()
  const { hovered, ref } = useHover<HTMLDivElement>()

  // Task 319: render-time locale binding; Task 993: one resolution, shared with the notifications page.
  const { title: displayTitle, body: displayBody } = resolveNotificationText(notification, t, tl, locale)

  const content = (
    <Group
      ref={ref}
      wrap="nowrap"
      align="flex-start"
      gap="sm"
      px="md"
      py="sm"
      bg={notification.is_read ? undefined : hovered ? UNREAD_HOVER_BG : UNREAD_BG}
      style={{ transition: 'background-color var(--motion-duration-base) var(--motion-ease-standard)' }}
    >
      {/* text-base has no explicit leading-* class -> falls back to the `p{}`/`span{}` browser
          default (24px, text-base's own paired line-height; no globals.css base rule targets
          `span`), reproduced explicitly since Mantine Text's own default would otherwise differ. */}
      <Text
        component="span"
        fz="md"
        lh={theme.other.lineHeight.notificationGlyph}
        mt="micro"
        style={{ flexShrink: 0 }}
        aria-hidden
      >
        {TYPE_ICON[notification.type] ?? '🔔'}
      </Text>
      <Box flex="1 1 0%" miw={0}>
        {/* Task 878: raw lh={1.375} removed — theme `sm` lineHeight (1.43) now applies (D81-7,
            an authorized visual-scale change; the pre-migration leading-snug 1.375 rung was
            reproduced exactly until this task closed the last inline-style hardcode). */}
        <Text
          size="sm"
          fw={!notification.is_read ? 500 : undefined}
          style={{ whiteSpace: 'normal', overflowWrap: 'break-word' }}
        >
          {displayTitle}
        </Text>
        {/* Task 878: raw lh={1.625} removed (theme `xs`=1.5 now applies) and c="var(--muted-foreground)"
            changed to c="dimmed" — D81-7, same authorized migration as the sibling texts in this tree. */}
        <Text
          size="xs"
          c="dimmed"
          mt="micro"
          style={{ whiteSpace: 'normal', overflowWrap: 'break-word' }}
        >
          {displayBody}
        </Text>
        {/* text-2xs = 10px (globals.css --text-2xs, no Mantine token — D28 raw-literal exemption).
            text-muted-foreground/60 is an opacity-modified token (D35): reproduced as the exact
            color-mix() Tailwind itself compiles to (verified in the built CSS), not aliased to a
            bare var() and not approximated to a flat color. Task 878: raw lh={1.625} removed — no
            fontSizes.micro-paired lineHeight token exists, so Mantine's Text default now applies. */}
        <Text
          fz="micro"
          c="color-mix(in oklab, var(--muted-foreground) 60%, transparent)"
          mt="tight"
        >
          {notificationAge(notification.created_at, locale)}
        </Text>
      </Box>
      {!notification.is_read && (
        <Box
          h={theme.other.boxSize.statusDot}
          w={theme.other.boxSize.statusDot}
          bdrs="pill"
          bg="var(--primary)"
          mt="compact"
          style={{ flexShrink: 0 }}
          aria-label={t('unread_count', { count: 1 })}
        />
      )}
    </Group>
  )

  // Task 993 (owner list item 8): every item opens the notifications page on that item, where the full text is read; the stored link is the page's "Open" button.
  // c="inherit" — the original <a> relied on Tailwind Preflight's `a { color: inherit }`;
  // Mantine's Anchor defaults to its own link color otherwise, which leaked into the
  // (unstyled) title text through normal CSS inheritance. Measured and fixed (Task 754).
  return (
    <Anchor
      component={Link}
      href={`/${locale}/notifications?id=${encodeURIComponent(notification.id)}`}
      display="block"
      underline="never"
      c="inherit"
      onClick={onOpen}
    >
      {content}
    </Anchor>
  )
}
