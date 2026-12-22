'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Anchor, Box, Divider, Group, Stack, Text, TextInput, useMantineTheme } from '@mantine/core'
import { Search } from 'lucide-react'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantineListDetailPattern } from '@/design-system/mantine/patterns/MantineListDetailPattern'
import { MantinePageHeaderWithActions } from '@/design-system/mantine/patterns/MantinePageHeaderWithActions'
import { MantinePagination } from '@/design-system/mantine/patterns/MantinePagination'
import { RelativeTime } from '@/components/shared/RelativeTime'
import { useStateFromProp } from '@/hooks/useStateFromProp'
import { messagesHref } from '../lib/messagesHref'
import type { ChatListItem } from '../lib/messagesPage'

export interface MessagesPageViewProps {
  /** which page: `/<locale>/messages` is `active`, `/<locale>/messages/archive` is `archive` */
  box: 'active' | 'archive'
  /** the list read failed: the error state, no list */
  failed: boolean
  /** the chats of this page of the box, newest activity first */
  chats: ChatListItem[]
  /** the number of chats of the box (for the search, of those that match) */
  total: number
  page: number
  perPage: number
  /** the valid search of the address, or '' */
  search: string
  /** `?chat=` was given (valid or not): below 640px the pane shows, and with no `thread` it says "not found" */
  chatGiven: boolean
  /** the chat the pane shows, for `aria-current` of its row */
  selectedId: string | null
  /** the open chat, built by the page's client; `null` when the chat was not found */
  thread: ReactNode
  /** the unread chats of the archive: their number on the `Archive` action of the messages page */
  archiveUnread?: number
  /** the instant the rows' "… ago" times are counted from; without it each renderer reads its own clock */
  now?: string
}

/** the shortest search the database accepts, in characters */
const MIN_SEARCH = 2

function ChatRow({ chat, href, active, now }: { chat: ChatListItem; href: string; active: boolean; now?: string }) {
  const t = useTranslations('chats')
  const theme = useMantineTheme()
  const partner = chat.accountDeleted || chat.partnerName === null ? t('deleted_account') : chat.partnerName
  const last = chat.lastMessage
  // The open chat is on the screen and is marked read as its messages arrive: its row carries no unread mark in between.
  const unread = chat.unread && !active

  return (
    <Anchor component={Link} href={href} aria-current={active ? 'true' : undefined} display="block" underline="never" c="inherit">
      <Group
        wrap="nowrap"
        align="flex-start"
        gap="sm"
        px="md"
        py="sm"
        bg={active ? 'var(--mantine-color-default-hover)' : undefined}
      >
        <Box flex="1 1 0%" miw={0}>
          <Text size="sm" fw={unread ? 500 : undefined} style={{ overflowWrap: 'anywhere' }}>{chat.title}</Text>
          <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{partner}</Text>
          {last && (
            <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
              {last.mine && `${t('you')} `}{last.kind === 'file' ? t('file_message') : last.body}
            </Text>
          )}
          <Text fz="micro" c="dimmed" mt="tight">
            <RelativeTime date={chat.lastActivityAt} baseDate={now} focusable={false} />
          </Text>
        </Box>
        {unread && (
          <Box
            role="img"
            aria-label={t('unread_label')}
            h={theme.other.boxSize.statusDot}
            w={theme.other.boxSize.statusDot}
            bdrs="pill"
            bg={theme.other.chat.unreadDot}
            mt="compact"
            flex="0 0 auto"
          />
        )}
      </Group>
    </Anchor>
  )
}

/**
 * `/<locale>/messages` and `/<locale>/messages/archive` (Task 1235): the list of chats with its search and pages, and the open chat in the pane (the canonical list-and-pane pattern:
 * both columns from 640 px, one at a time below it). The address is the state of the page: `?chat=`, `?q=` and `?page=` are links and `router.push` targets, so Back and a shared link work.
 * The heading action opens the other box. The pane is built by the page's client and handed over as `thread`.
 */
export function MessagesPageView({ box, failed, chats, total, page, perPage, search, chatGiven, selectedId, thread, archiveUnread = 0, now }: MessagesPageViewProps) {
  const t = useTranslations('chats')
  const tc = useTranslations('common')
  const locale = useLocale()
  const router = useRouter()
  const theme = useMantineTheme()
  const [query, setQuery] = useStateFromProp(search)
  const [tooShort, setTooShort] = useState(false)

  const href = (parts: { chat?: string; q?: string; page?: number }) => messagesHref(locale, box, parts)

  // the action that opens the archive says how many of its chats are unread: the header counts them too
  const unreadThere = box === 'active' ? archiveUnread : 0
  const heading = (
    <MantinePageHeaderWithActions
      title={box === 'archive' ? t('archive_title') : t('title')}
      actions={[{
        label: box === 'archive' ? t('open_messages') : t('open_archive'),
        variant: 'outline',
        onClick: () => router.push(messagesHref(locale, box === 'archive' ? 'active' : 'archive')),
        count: unreadThere,
        ariaLabel: unreadThere > 0 ? t('open_archive_unread', { count: unreadThere }) : undefined,
      }]}
    />
  )

  if (failed) return <>{heading}<MantineEmptyLoadingErrorState state="error" description={t('page_error')} /></>
  if (chats.length === 0 && search === '' && !chatGiven) {
    return <>{heading}<MantineEmptyLoadingErrorState state="empty" title={box === 'archive' ? t('empty_archive') : t('empty_active')} /></>
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = query.trim()
    const length = Array.from(text).length
    if (length > 0 && length < MIN_SEARCH) {
      setTooShort(true)
      return
    }
    setTooShort(false)
    router.push(href({ q: text }))
  }

  const totalPages = Math.max(1, Math.ceil(total / perPage))

  const list: ReactNode = (
    <Stack gap="md" data-testid="chat-list">
      <form role="search" onSubmit={submit}>
        <TextInput
          label={t('search_label')}
          placeholder={t('search_placeholder')}
          type="search"
          enterKeyHint="search"
          leftSection={<Search size={theme.other.iconSize.standard} />}
          value={query}
          error={tooShort ? t('search_too_short') : undefined}
          onChange={(event) => { setQuery(event.currentTarget.value); setTooShort(false) }}
        />
      </form>
      {chats.length === 0 ? (
        <MantineEmptyLoadingErrorState state="empty" title={search !== '' ? t('search_no_results') : box === 'archive' ? t('empty_archive') : t('empty_active')} />
      ) : (
        <Box>
          {chats.map((chat, index) => (
            <Box key={chat.id}>
              {index > 0 && <Divider />}
              <ChatRow chat={chat} href={href({ chat: chat.id, q: search, page })} active={selectedId === chat.id} now={now} />
            </Box>
          ))}
        </Box>
      )}
      {totalPages > 1 && (
        <nav aria-label={tc('aria_pagination')}>
          <Group justify="center">
            <MantinePagination
              total={totalPages}
              value={page}
              onChange={(next) => router.push(href({ q: search, page: next }))}
              previousLabel={tc('aria_prev_page')}
              nextLabel={tc('aria_next_page')}
            />
          </Group>
        </nav>
      )}
    </Stack>
  )

  const detail: ReactNode = thread
    ?? (chatGiven
      ? <Box data-testid="chat-pane"><MantineEmptyLoadingErrorState state="empty" title={t('chat_not_found')} /></Box>
      : <Box data-testid="chat-pane"><MantineEmptyLoadingErrorState state="empty" title={t('choose_chat')} /></Box>)

  return (
    <>
      {heading}
      <MantineListDetailPattern
        list={list}
        detail={detail}
        hasSelection={chatGiven}
        listWidth={theme.other.layout.notificationPanelWidth}
        backLabel={t('back')}
        onBack={() => router.push(href({ q: search, page }))}
        fill={thread !== null}
      />
    </>
  )
}
