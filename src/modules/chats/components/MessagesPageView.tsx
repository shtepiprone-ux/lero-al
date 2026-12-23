'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ActionIcon, Anchor, Box, Divider, Flex, Group, Stack, Text, TextInput, Title, VisuallyHidden, useMantineTheme } from '@mantine/core'
import { useMounted } from '@mantine/hooks'
import { Search, X } from 'lucide-react'
import { AppImage } from '@/design-system/media/AppImage'
import { MantineBackButton } from '@/design-system/mantine/patterns/MantineBackButton'
import { MantineCountButton } from '@/design-system/mantine/patterns/MantineCountButton'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantineListDetailPattern } from '@/design-system/mantine/patterns/MantineListDetailPattern'
import { MantinePagination } from '@/design-system/mantine/patterns/MantinePagination'
import { TITLE_FZ } from '@/design-system/mantine/typography'
import { useStateFromProp } from '@/hooks/useStateFromProp'
import { chatListTime } from '../lib/chatTime'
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
  const locale = useLocale()
  const mounted = useMounted()
  const partner = chat.accountDeleted || chat.partnerName === null ? t('deleted_account') : chat.partnerName
  // The open chat is on the screen and is marked read as its messages arrive: its row carries no unread mark in between.
  const unread = chat.unread && !active
  // the row of the open chat has a brand fill and bar (owner, 2026-12-23), so all its words are dark
  const titleColor = active ? theme.other.chat.activeRowText : undefined
  const quietColor = active ? theme.other.chat.activeRowText : 'dimmed'

  return (
    <Anchor component={Link} href={href} aria-current={active ? 'true' : undefined} display="block" underline="never" c="inherit">
      <Group
        wrap="nowrap"
        align="flex-start"
        gap="sm"
        px="sm"
        py="sm"
        bg={active ? theme.other.chat.activeRowBg : undefined}
        style={active ? { boxShadow: theme.other.chat.activeRowBar } : undefined}
      >
        {/* from 640px to 767px the column is too narrow for both side by side: a word of a row was cut there (Task 1245 R1-4) */}
        <Flex direction={{ base: 'row', sm: 'column', md: 'row' }} gap="sm" flex="1 1 0%" miw={0}>
          {/* the title follows in the same link, so the photo has no name of its own */}
          <Box w={theme.other.boxSize.dashboardListingThumb} h={theme.other.boxSize.dashboardListingThumb} bg="gray.1" flex="0 0 auto">
            <AppImage variant="listing-thumb" src={chat.listingPhotoUrl} alt="" />
          </Box>
          <Box flex={{ base: '1 1 0%', sm: '0 0 auto', md: '1 1 0%' }} miw={0}>
            <Text size="sm" fw={unread ? 500 : undefined} c={titleColor} style={{ overflowWrap: 'anywhere' }}>{chat.title}</Text>
            <Text size="xs" c={quietColor} style={{ overflowWrap: 'anywhere' }}>{partner}</Text>
            <Text fz="micro" c={quietColor} mt="tight">
              {/* the browser's time zone is known only in the browser: before that the line holds its height and no words */}
              <Text component="time" inherit dateTime={chat.lastActivityAt}>{mounted ? chatListTime(chat.lastActivityAt, locale, now ? new Date(now) : new Date()) : '\u00A0'}</Text>
            </Text>
          </Box>
        </Flex>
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
 * Back to the previous screen and the button of the other box stand in one row at the top of the list column, so an open chat has the whole height of the page. The search field has no visible
 * label: the same words are its placeholder and its name, and it has a clear button while it holds text (owner, 2026-12-23). The pane is built by the page's client and handed over as `thread`.
 */
export function MessagesPageView({ box, failed, chats, total, page, perPage, search, chatGiven, selectedId, thread, archiveUnread = 0, now }: MessagesPageViewProps) {
  const t = useTranslations('chats')
  const tc = useTranslations('common')
  const tl = useTranslations('listing')
  const locale = useLocale()
  const router = useRouter()
  const theme = useMantineTheme()
  const [query, setQuery] = useStateFromProp(search)
  const searchRef = useRef<HTMLInputElement>(null)
  const [tooShort, setTooShort] = useState(false)

  const href = (parts: { chat?: string; q?: string; page?: number }) => messagesHref(locale, box, parts)

  // the previous screen; an address opened directly has no earlier entry, and going back would leave the site (as the Back of the listing form)
  function goBack() {
    if (window.history.length > 1) router.back()
    else router.push(`/${locale}`)
  }

  // The page has one h1 at every width. Below 640px an open chat hides the list column, so a heading that has to be there does not stand in it (Task 1245 R1-2).
  // The messages page shows no title (owner, 2026-12-23); its name stays for screen readers, outside the columns. The archive shows its own, so it is told apart.
  const messagesName = box === 'active' ? <VisuallyHidden component="h1">{t('title')}</VisuallyHidden> : null
  const back = <MantineBackButton label={tl('form_back')} onClick={goBack} />
  const archiveName = box === 'archive' && <Title order={1} size="h4" fz={TITLE_FZ.h4}>{t('archive_title')}</Title>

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
  // with no list, the archive's title stands in the row too
  const bar = <>{messagesName}<Group justify="space-between" mb="lg">{back}{archiveName}{otherBox}</Group></>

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

  // the field is emptied; a search that was applied goes with its text, so the list is whole again
  function clearSearch() {
    setQuery('')
    setTooShort(false)
    searchRef.current?.focus()
    if (search !== '') router.push(href({}))
  }

  const totalPages = Math.max(1, Math.ceil(total / perPage))

  const list: ReactNode = (
    <Stack gap="md" data-testid="chat-list">
      {/* no gap of its own: the Back button's padding parts the two; where the column is too narrow for both, the other box goes under Back and stays at the right */}
      <Group justify="space-between" gap={0}>{back}<Box ms="auto">{otherBox}</Box></Group>
      {archiveName}
      <form role="search" onSubmit={submit}>
        <TextInput
          ref={searchRef}
          aria-label={t('search_label')}
          placeholder={t('search_label')}
          type="search"
          enterKeyHint="search"
          leftSection={<Search size={theme.other.iconSize.standard} />}
          rightSectionWidth={theme.other.touchTarget}
          rightSection={query !== '' ? (
            // smaller than the field, so its hover does not reach the field's edges (owner, 2026-12-23)
            <ActionIcon variant="subtle" color="gray" size="md" aria-label={tc('aria_clear')} onClick={clearSearch}>
              <X size={theme.other.iconSize.compact} aria-hidden />
            </ActionIcon>
          ) : undefined}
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
      {messagesName}
      {/* the archive's title is in the list column: this one stands for it where that column is hidden */}
      {box === 'archive' && chatGiven && <VisuallyHidden component="h1" hiddenFrom="sm">{t('archive_title')}</VisuallyHidden>}
      <MantineListDetailPattern
        list={list}
        detail={detail}
        hasSelection={chatGiven}
        backLabel={t('back')}
        onBack={() => router.push(href({ q: search, page }))}
        fill={thread !== null}
      />
    </>
  )
}
