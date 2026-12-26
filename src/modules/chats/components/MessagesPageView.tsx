'use client'

import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Box, Group, Stack, Title, VisuallyHidden } from '@mantine/core'
import { MantineBackButton } from '@/design-system/mantine/patterns/MantineBackButton'
import { MantineCountButton } from '@/design-system/mantine/patterns/MantineCountButton'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantineListDetailPattern } from '@/design-system/mantine/patterns/MantineListDetailPattern'
import { TITLE_FZ } from '@/design-system/mantine/typography'
import { messagesHref } from '../lib/messagesHref'
import type { ChatListItem } from '../lib/messagesPage'
import { ChatList } from './ChatList'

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

/**
 * `/<locale>/messages` and `/<locale>/messages/archive` (Task 1235): the list of chats with its search and pages, and the open chat in the pane (the canonical list-and-pane pattern:
 * both columns from 640 px, one at a time below it). The address is the state of the page: `?chat=`, `?q=` and `?page=` are links and `router.push` targets, so Back and a shared link work.
 * Back to the previous screen and the button of the other box stand in one row at the top of the list column, so an open chat has the whole height of the page. The search field has no visible
 * label: the same words are its placeholder and its name, and it has a clear button while it holds text (owner, 2026-12-23). The pane is built by the page's client and handed over as `thread`.
 */
export function MessagesPageView({ box, failed, chats, total, page, perPage, search, chatGiven, selectedId, thread, archiveUnread = 0, now }: MessagesPageViewProps) {
  const t = useTranslations('chats')
  const tl = useTranslations('listing')
  const locale = useLocale()
  const router = useRouter()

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

  const list: ReactNode = (
    <Stack gap="md" data-testid="chat-list">
      {/* no gap of its own: the Back button's padding parts the two; where the column is too narrow for both, the other box goes under Back and stays at the right */}
      <Group justify="space-between" gap={0}>{back}<Box ms="auto">{otherBox}</Box></Group>
      {archiveName}
      <ChatList
        box={box}
        chats={chats}
        total={total}
        page={page}
        perPage={perPage}
        search={search}
        selectedId={selectedId}
        now={now}
        hrefOf={(chat) => href({ chat, q: search, page })}
        inNarrowColumn
        onSearch={(q) => router.push(href({ q }))}
        onPage={(next) => router.push(href({ q: search, page: next }))}
      />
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
