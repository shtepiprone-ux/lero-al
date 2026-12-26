'use client'

import Link from 'next/link'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ActionIcon, Anchor, Box, Divider, Flex, Group, Text, TextInput, UnstyledButton, useMantineTheme } from '@mantine/core'
import { useMounted } from '@mantine/hooks'
import { Search, X } from 'lucide-react'
import { AppImage } from '@/design-system/media/AppImage'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantinePagination } from '@/design-system/mantine/patterns/MantinePagination'
import { useStateFromProp } from '@/hooks/useStateFromProp'
import { chatListTime } from '../lib/chatTime'
import type { ChatListItem } from '../lib/messagesPage'

/** the shortest search the database accepts, in characters */
const MIN_SEARCH = 2

export interface ChatListProps {
  /** which box the chats are of: its own words when it holds none */
  box: 'active' | 'archive'
  chats: ChatListItem[]
  total: number
  page: number
  perPage: number
  /** the applied search, or '' */
  search: string
  /** the chat on the screen beside the list, for `aria-current` of its row */
  selectedId?: string | null
  /** the instant the rows' "… ago" times are counted from; without it each renderer reads its own clock */
  now?: string
  /** the address of a row's chat: a row is then a link; without it a row is a button that calls `onOpen` */
  hrefOf?: (chatId: string) => string
  onOpen?: (chatId: string) => void
  /** the list is the narrow column of the chats page, too narrow from 640px to 767px for a row's photo and words side by side */
  inNarrowColumn?: boolean
  /** a search was submitted, or an applied one cleared with '' */
  onSearch: (search: string) => void
  onPage: (page: number) => void
}

function ChatRow({ chat, href, onOpen, active, now, inNarrowColumn }: { chat: ChatListItem; href?: string; onOpen?: () => void; active: boolean; now?: string; inNarrowColumn: boolean }) {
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

  const row: ReactNode = (
    <Group
      wrap="nowrap"
      align="flex-start"
      gap="sm"
      px="sm"
      py="sm"
      bg={active ? theme.other.chat.activeRowBg : undefined}
      style={active ? { boxShadow: theme.other.chat.activeRowBar } : undefined}
    >
      {/* from 640px to 767px the page's column is too narrow for both side by side: a word of a row was cut there (Task 1245 R1-4) */}
      <Flex direction={inNarrowColumn ? { base: 'row', sm: 'column', md: 'row' } : 'row'} gap="sm" flex="1 1 0%" miw={0}>
        {/* the title follows in the same link, so the photo has no name of its own */}
        <Box w={theme.other.boxSize.dashboardListingThumb} h={theme.other.boxSize.dashboardListingThumb} bg="gray.1" flex="0 0 auto">
          <AppImage variant="listing-thumb" src={chat.listingPhotoUrl} alt="" />
        </Box>
        <Box flex={inNarrowColumn ? { base: '1 1 0%', sm: '0 0 auto', md: '1 1 0%' } : '1 1 0%'} miw={0}>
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
  )

  return href
    ? <Anchor component={Link} href={href} aria-current={active ? 'true' : undefined} display="block" underline="never" c="inherit">{row}</Anchor>
    : <UnstyledButton onClick={onOpen} display="block" w="100%">{row}</UnstyledButton>
}

/**
 * The list of chats of one box (Task 1235) with its search and its pages, of the messages pages and of the chat panel of the listing page (Task 1236). The search field has no visible label:
 * the same words are its placeholder and its name, and it has a clear button while it holds text (owner, 2026-12-23). The parts stand in the caller's column, which gives their gaps.
 */
export function ChatList({ box, chats, total, page, perPage, search, selectedId = null, now, hrefOf, onOpen, inNarrowColumn = false, onSearch, onPage }: ChatListProps) {
  const t = useTranslations('chats')
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const [query, setQuery] = useStateFromProp(search)
  const searchRef = useRef<HTMLInputElement>(null)
  const [tooShort, setTooShort] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = query.trim()
    const length = Array.from(text).length
    if (length > 0 && length < MIN_SEARCH) {
      setTooShort(true)
      return
    }
    setTooShort(false)
    onSearch(text)
  }

  // the field is emptied; a search that was applied goes with its text, so the list is whole again
  function clearSearch() {
    setQuery('')
    setTooShort(false)
    searchRef.current?.focus()
    if (search !== '') onSearch('')
  }

  const totalPages = Math.max(1, Math.ceil(total / perPage))

  return (
    <>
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
              <ChatRow chat={chat} href={hrefOf?.(chat.id)} onOpen={() => onOpen?.(chat.id)} active={selectedId === chat.id} now={now} inNarrowColumn={inNarrowColumn} />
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
              onChange={onPage}
              previousLabel={tc('aria_prev_page')}
              nextLabel={tc('aria_next_page')}
            />
          </Group>
        </nav>
      )}
    </>
  )
}
