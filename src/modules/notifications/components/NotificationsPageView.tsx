'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Anchor, Box, Button, Divider, Group, Stack, Text, Title, useMantineTheme } from '@mantine/core'
import { useHover } from '@mantine/hooks'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantineListDetailPattern } from '@/design-system/mantine/patterns/MantineListDetailPattern'
import { MantinePagination } from '@/design-system/mantine/patterns/MantinePagination'
import { TITLE_FZ } from '@/design-system/mantine/typography'
import { markNotificationRead } from '@/modules/notifications/lib/mutations'
import { notificationHref } from '@/modules/notifications/lib/notificationHref'
import { notificationAge, resolveNotificationText } from '@/modules/notifications/lib/notificationText'
import { UNREAD_BG, UNREAD_HOVER_BG } from './NotificationItem'
import type { Notification } from '@/types/database'

export interface NotificationsPageViewProps {
  /** The account lookup or the list read failed: the error state, no list. */
  failed: boolean
  /** The viewer's notifications of the current page, newest first. */
  notifications: Notification[]
  /** The exact number of the viewer's notifications. */
  total: number
  page: number
  perPage: number
  /** `?id=` was given (a valid or a malformed one): below 640px the pane shows, and with no `selected` row it says "not found". */
  idGiven: boolean
  /** The row `?id=` named, read through the viewer's own session; `null` when the read returned none. */
  selected: Notification | null
  /** The `selected` row's link names a listing that no longer exists (Task 1108): the pane says so instead of offering "Open". */
  selectedLinkGone?: boolean
  /** The server's time (ISO): the row and the pane count the age from it, in the server's markup and in the browser alike (Task 1237 R1-4). */
  now: string
}

/** `/<locale>/notifications` with an optional page and selected id */
function pageHref(locale: string, page: number, id?: string): string {
  const query = [id ? `id=${encodeURIComponent(id)}` : '', page > 1 ? `page=${page}` : ''].filter(Boolean).join('&')
  return `/${locale}/notifications${query ? `?${query}` : ''}`
}

function NotificationRow({ notification, page, active, now }: { notification: Notification; page: number; active: boolean; now: string }) {
  const t = useTranslations('notifications')
  const tl = useTranslations('listing')
  const locale = useLocale()
  const theme = useMantineTheme()
  const { hovered, ref } = useHover<HTMLDivElement>()
  const { title, body } = resolveNotificationText(notification, t, tl, locale)
  const unreadBg = hovered ? UNREAD_HOVER_BG : UNREAD_BG

  return (
    <Anchor
      component={Link}
      href={pageHref(locale, page, notification.id)}
      aria-current={active ? 'true' : undefined}
      display="block"
      underline="never"
      c="inherit"
    >
      <Group
        ref={ref}
        wrap="nowrap"
        align="flex-start"
        gap="sm"
        px="md"
        py="sm"
        bg={active ? 'var(--mantine-color-default-hover)' : notification.is_read ? undefined : unreadBg}
        style={{ transition: 'background-color var(--motion-duration-base) var(--motion-ease-standard)' }}
      >
        <Box flex="1 1 0%" miw={0}>
          <Text size="sm" fw={!notification.is_read ? 500 : undefined} style={{ overflowWrap: 'break-word' }}>
            {title}
          </Text>
          <Text size="xs" c="dimmed" mt="micro" style={{ overflowWrap: 'break-word' }}>
            {body}
          </Text>
          <Text fz="micro" c="color-mix(in oklab, var(--muted-foreground) 60%, transparent)" mt="tight">
            {notificationAge(notification.created_at, locale, now)}
          </Text>
        </Box>
        {!notification.is_read && (
          <Box
            h={theme.other.boxSize.statusDot}
            w={theme.other.boxSize.statusDot}
            bdrs="pill"
            bg="var(--primary)"
            mt="compact"
            flex="0 0 auto"
            aria-label={t('unread_count', { count: 1 })}
          />
        )}
      </Group>
    </Anchor>
  )
}

/** The reading pane: the chosen notification in full. Showing an unread one marks it read, once, and refreshes the page so the list and the bell follow. */
function NotificationPane({ notification, linkGone, now }: { notification: Notification; linkGone: boolean; now: string }) {
  const t = useTranslations('notifications')
  const tl = useTranslations('listing')
  const locale = useLocale()
  const router = useRouter()
  const markedRef = useRef<string | null>(null)
  const { title, body } = resolveNotificationText(notification, t, tl, locale)
  const href = notificationHref(notification.link, locale)
  const { id, is_read: isRead } = notification

  useEffect(() => {
    if (isRead || markedRef.current === id) return
    markedRef.current = id
    // A failed mark leaves the item unread; showing it again tries again (the guard is reset).
    markNotificationRead(id).then(() => router.refresh(), () => { if (markedRef.current === id) markedRef.current = null })
  }, [id, isRead, router])

  return (
    <Stack gap="sm" data-testid="notification-pane">
      <Title order={2} size="h4" fz={TITLE_FZ.h4} style={{ overflowWrap: 'break-word' }}>{title}</Title>
      <Text size="xs" c="dimmed">{notificationAge(notification.created_at, locale, now)}</Text>
      <Text size="sm" style={{ overflowWrap: 'break-word' }}>{body}</Text>
      {linkGone ? (
        <Text size="sm" c="dimmed">{t('page_listing_removed')}</Text>
      ) : href && (
        <Group>
          <Button component={Link} href={href}>{t('page_open')}</Button>
        </Group>
      )}
    </Stack>
  )
}

export function NotificationsPageView({ failed, notifications, total, page, perPage, idGiven, selected, selectedLinkGone = false, now }: NotificationsPageViewProps) {
  const t = useTranslations('notifications')
  const tc = useTranslations('common')
  const locale = useLocale()
  const router = useRouter()

  if (failed) return <MantineEmptyLoadingErrorState state="error" description={t('page_error')} />
  if (notifications.length === 0 && total === 0 && !idGiven) return <MantineEmptyLoadingErrorState state="empty" title={t('page_empty')} />

  const totalPages = Math.max(1, Math.ceil(total / perPage))

  const list: ReactNode = (
    <Stack gap="md" data-testid="notification-list">
      <Box>
        {notifications.map((notification, i) => (
          <Box key={notification.id}>
            {i > 0 && <Divider />}
            <NotificationRow notification={notification} page={page} active={selected?.id === notification.id} now={now} />
          </Box>
        ))}
      </Box>
      {totalPages > 1 && (
        <nav aria-label={tc('aria_pagination')}>
          <Group justify="center">
            <MantinePagination
              total={totalPages}
              value={page}
              onChange={(next) => router.push(pageHref(locale, next))}
              previousLabel={tc('aria_prev_page')}
              nextLabel={tc('aria_next_page')}
            />
          </Group>
        </nav>
      )}
    </Stack>
  )

  const detail: ReactNode = selected
    ? <NotificationPane notification={selected} linkGone={selectedLinkGone} now={now} />
    : idGiven
      ? <Box data-testid="notification-pane"><MantineEmptyLoadingErrorState state="empty" title={t('page_not_found')} /></Box>
      : null

  return (
    <MantineListDetailPattern
      list={list}
      detail={detail}
      hasSelection={idGiven}
      backLabel={t('page_back')}
      onBack={() => router.push(pageHref(locale, page))}
    />
  )
}
