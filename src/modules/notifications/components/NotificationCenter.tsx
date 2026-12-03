'use client'

import Link from 'next/link'
import { Fragment, useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { CheckCheck } from 'lucide-react'
import { Box, Button, Divider, Group, Stack, Text, useMantineTheme } from '@mantine/core'
import { markAllNotificationsRead } from '@/modules/notifications/lib/mutations'
import { NotificationItem } from './NotificationItem'
import type { Notification } from '@/types/database'

interface Props {
  notifications: Notification[]
  onRead: () => void
  /** Task 993: closes the drawer when an item or "Show all notifications" is followed to the notifications page. */
  onClose: () => void
}

export function NotificationCenter({ notifications, onRead, onClose }: Props) {
  const t = useTranslations('notifications')
  const locale = useLocale()
  const theme = useMantineTheme()
  const [isPending, startTransition] = useTransition()

  function handleMarkAll() {
    if (isPending) return
    startTransition(async () => {
      await markAllNotificationsRead()
      onRead()
    })
  }

  const hasUnread = notifications.some(n => !n.is_read)

  return (
    <Stack
      data-testid="notification-center"
      gap={0}
      flex="1 1 0%"
      mih={0}
      style={{ overflow: 'hidden' }}
    >
      {/* Header — Task 993 (owner list item 14, 2026-11-19): the title, then the canonical "Mark all as read" Button centred under it, before all notifications
          (only with unread items); the old title-and-text-button row, with its <640px/≥640px layouts, leaves. */}
      <Box px="md" py="sm" flex="0 0 auto">
        {/* Task 878: raw lh={1.625} removed — theme `sm` lineHeight (1.43) now applies (D81-7). */}
        <Text size="sm" fw={600}>{t('title')}</Text>
      </Box>
      {hasUnread && (
        <Group justify="center" px="md" pb="sm" flex="0 0 auto">
          <Button
            variant="default"
            leftSection={<CheckCheck size={theme.other.iconSize.compact} />}
            onClick={handleMarkAll}
            disabled={isPending}
          >
            {t('mark_all_read')}
          </Button>
        </Group>
      )}
      <Divider />

      {/* List — Task 861 R4c: the CSS module's `divide-y` reproduction is now a canonical `Divider`
          between adjacent rows (same primitive `MantineDashboardWorkList` uses), and the module is deleted. */}
      <Box flex="1 1 0%" mih={0} style={{ overflowY: 'auto' }}>
        {notifications.length === 0 ? (
          <Text size="sm" c="dimmed" ta="center" px="md" py="2xl">
            {t('empty')}
          </Text>
        ) : (
          notifications.map((n, i) => (
            <Fragment key={n.id}>
              {i > 0 && <Divider />}
              <NotificationItem notification={n} onOpen={onClose} />
            </Fragment>
          ))
        )}
      </Box>

      {/* Footer — Task 993 (owner list item 14): "Show all notifications", last in the drawer, opens the full list. */}
      <Divider />
      <Box px="md" py="sm" flex="0 0 auto">
        <Button component={Link} href={`/${locale}/notifications`} variant="default" fullWidth onClick={onClose}>
          {t('show_all')}
        </Button>
      </Box>
    </Stack>
  )
}
