'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Anchor, Box, Divider, Group, Input, Stack, Text, TextInput, Title, VisuallyHidden, useMantineTheme } from '@mantine/core'
import { Search } from 'lucide-react'
import { AppImage } from '@/design-system/media/AppImage'
import { MantineBackButton } from '@/design-system/mantine/patterns/MantineBackButton'
import { MantineCountButton } from '@/design-system/mantine/patterns/MantineCountButton'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantineListDetailPattern } from '@/design-system/mantine/patterns/MantineListDetailPattern'
import { MantinePagination } from '@/design-system/mantine/patterns/MantinePagination'
import { TITLE_FZ } from '@/design-system/mantine/typography'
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
        px="sm"
        py="sm"
        bg={active ? 'var(--mantine-color-default-hover)' : undefined}
      >
        {/* the title follows in the same link, so the photo has no name of its own */}
        <Box w={theme.other.boxSize.dashboardListingThumb} h={theme.other.boxSize.dashboardListingThumb} bg="gray.1" flex="0 0 auto">
          <AppImage variant="listing-thumb" src={chat.listingPhotoUrl} alt="" />
        </Box>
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
 * Back to the previous screen stands at the top of the list column and the button of the other box in the row of the search label, so an open chat has the whole height of the page (owner, 2026-12-23). The pane is built by the page's client and handed over as `thread`.
 */
export function MessagesPageView({ box, failed, chats, total, page, perPage, search, chatGiven, selectedId, thread, archiveUnread = 0, now }: MessagesPageViewProps) {
  const t = useTranslations('chats')
  const tc = useTranslations('common')
  const tl = useTranslations('listing')
  const locale = useLocale()
  const router = useRouter()
  const theme = useMantineTheme()
  const [query, setQuery] = useStateFromProp(search)
  const searchId = useId()
  const [tooShort, setTooShort] = useState(false)

  const href = (parts: { chat?: string; q?: string; page?: number }) => messagesHref(locale, box, parts)

  // the previous screen; an address opened directly has no earlier entry, and going back would leave the site (as the Back of the listing form)
  function goBack() {
    if (window.history.length > 1) router.back()
    else router.push(`/${locale}`)
  }

  const top = (
    <>
      <MantineBackButton label={tl('form_back')} onClick={goBack} />
      {/* the messages page shows no title (owner, 2026-12-23); its name stays for screen readers. The archive shows its own, so it is told apart. */}
      {box === 'archive'
        ? <Title order={1} size="h4" fz={TITLE_FZ.h4}>{t('archive_title')}</Title>
        : <VisuallyHidden component="h1">{t('title')}</VisuallyHidden>}
    </>
  )

  // the button that opens the archive says how many of its chats are unread: the header counts them too
  const unreadThere = box === 'active' ? archiveUnread : 0
  const otherBox = (
    <MantineCountButton
      variant="transparent"
      color="brand"
      px={0}
      onClick={() => router.push(messagesHref(locale, box === 'archive' ? 'active' : 'archive'))}
      count={unreadThere}
      aria-label={unreadThere > 0 ? t('open_archive_unread', { count: unreadThere }) : undefined}
    >
      {box === 'archive' ? t('open_messages') : t('open_archive')}
    </MantineCountButton>
  )
  // with no list there is no search row to hold the button of the other box
  const bar = <Group justify="space-between" mb="lg">{top}{otherBox}</Group>

  if (failed) return <>{bar}<MantineEmptyLoadingErrorState state="error" description={t('page_error')} /></>
  if (chats.length === 0 && search === '' && !chatGiven) {
    return <>{bar}<MantineEmptyLoadingErrorState state="empty" title={box === 'archive' ? t('empty_archive') : t('empty_active')} /></>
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
      <Stack gap="md" align="flex-start">{top}</Stack>
      <form role="search" onSubmit={submit}>
        <Group justify="space-between" align="baseline" gap="xs" wrap="nowrap">
          <Input.Label htmlFor={searchId}>{t('search_label')}</Input.Label>
          {/* the button keeps its touch height inside the gaps around the row, so the row is as low as its label */}
          <Box mt="-md" mb="-tight" flex="none">{otherBox}</Box>
        </Group>
        <TextInput
          id={searchId}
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
    <MantineListDetailPattern
      list={list}
      detail={detail}
      hasSelection={chatGiven}
      backLabel={t('back')}
      onBack={() => router.push(href({ q: search, page }))}
      fill={thread !== null}
    />
  )
}
