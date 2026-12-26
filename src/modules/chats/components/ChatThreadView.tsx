'use client'

import Link from 'next/link'
import { Fragment, useEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ActionIcon, Alert, Anchor, AspectRatio, Avatar, Box, Button, Center, FileButton, Group, Image, Loader, Paper, Spoiler, Stack, Text, Textarea, UnstyledButton, VisuallyHidden, useMantineTheme } from '@mantine/core'
import { useIsomorphicEffect, useMounted } from '@mantine/hooks'
import { ArrowDown, ArrowLeft, ChevronDown, ChevronRight, CircleCheck, EllipsisVertical, Paperclip, Scale, SendHorizontal, X } from 'lucide-react'
import { GalleryNavActionIcon } from '@/design-system/mantine/patterns/GalleryNavActionIcon'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { MantineChatBubble, MantineChatFileName } from '@/design-system/mantine/patterns/MantineChatBubble'
import { MantineDropdownMenu, type DropdownMenuItemDef } from '@/design-system/mantine/patterns/MantineDropdownMenu'
import { MantineTooltip } from '@/design-system/mantine/patterns/MantineTooltip'
import { LightboxView } from '@/design-system/mantine/patterns/LightboxView'
import { chatClock, chatDay } from '../lib/chatTime'
import type { ArbitrationItem, ChatListItem, ChatMessageItem, ChatPerson } from '../lib/messagesPage'
import type { ChatNoticeKey } from '../lib/chatNotice'
import { messageParts } from '../lib/messageLinks'
import styles from './ChatThreadView.module.css'

/** what the chat menu asks the page to do */
export type ChatMenuAction = 'mark_unread' | 'archive' | 'unarchive' | 'start_arbitration' | 'block' | 'unblock'

/** the key of a refused send (`chats.error_<key>`): a refusal of a message or of a file */
export type ChatSendError = 'forbidden' | 'not_found' | 'own_listing' | 'listing_closed' | 'read_only' | 'rate_limited' | 'validation' | 'too_large' | 'unsupported_type' | 'file_failed' | 'save_failed'

export interface ChatThreadViewProps {
  chat: ChatListItem
  /** why the chat is read only; `null` when it is writable. A notice disables the composer. */
  notice: ChatNoticeKey | null
  /** oldest first */
  messages: ChatMessageItem[]
  /** the signed-in person, for the picture beside their own messages */
  viewer: ChatPerson
  hasEarlier: boolean
  earlierState: 'idle' | 'loading' | 'failed'
  sending: boolean
  sendError: ChatSendError | null
  draft: string
  onDraftChange: (value: string) => void
  onSend: () => void
  onPickFile: (file: File) => void
  onLoadEarlier: () => void
  /** what the chat menu does; without it there is no menu (a chat with no message yet has nothing to mark, archive or block) */
  onAction?: (action: ChatMenuAction) => void
  /** an arbitration of the chat is not finished yet: the menu offers no second one (Task 1238) */
  arbitrationOpen?: boolean
  /** the chat ID and the line about the administration, between the messages and the notice (Task 1238) */
  arbitrationSlot?: ReactNode
  /** the arbitrations of the chat, oldest first: an unfinished one is pinned under the header, and each is told by system messages in the thread (owner, 2026-12-25) */
  arbitrations?: ArbitrationItem[]
  /** the card under a text message that holds a web address; the page reads it, the view only places it */
  renderLinkPreview?: (message: ChatMessageItem) => ReactNode
  /** the pictures the page has read, by file id: a photo's own, or a PDF's first page (Task 1245 R1-11, R1-12); null for a file there is none of */
  previews?: Readonly<Record<string, string | null>>
  /** the instant the messages' "… ago" times are counted from; without it each renderer reads its own clock */
  now?: string
  /** the thread is in the chat panel of the listing page, whose body scrolls by itself at every width and is padded by `md`: the pinned header stands at the body's top, as wide as the panel */
  inPane?: boolean
  /** a back arrow before the other side's picture, to the list of chats */
  onBack?: () => void
  /** an X after the menu: the header is then the header of what holds the thread */
  onClose?: () => void
  /** the link to the listing was pressed */
  onListingClick?: () => void
}

/** the file types the route accepts (Task 1234); the route decides by the bytes, this only filters the picker */
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp'
/** the longest message, in characters; the table's check `char_length(body) between 1 and 4000` and `sendChatMessage` say the same */
const MAX_BODY = 4000

/** the box of a photo in a message, in px; its height follows from 4:3, so the thread does not move when the photo arrives */
const PHOTO_WIDTH = 240

/** the height a long reason or decision is cut to, in px: three lines of `sm` text are 60.06 (14px × 1.43), and the button must not stand under a text of exactly three */
const CLAMP_HEIGHT = 61

/** one system message of an arbitration in the thread */
interface ArbitrationEvent {
  key: string
  at: string
  item: ArbitrationItem
  decided: boolean
  message: undefined
}

/** what scrolls `node`: the nearest box around it that holds more than it shows (the pane), else the window */
function scrollerOf(node: Element): Pick<Element, 'scrollBy'> {
  for (let box = node.parentElement; box && box !== document.body; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return box
  }
  return window
}

/**
 * The open chat (Task 1235): the other side and the listing, the chat menu, the messages oldest first, the one notice of a read-only chat and the composer. Every message and file name
 * is a React child, so markup in it is shown as text (OWASP React_Security); a file is a link to `/api/chats/files/<id>`, which checks the row and signs the address.
 * A web address in a message is a link (owner, 2026-12-22): its text is exactly what the person wrote and its `href` only `http` or `https` (`messageParts`).
 * The composer sticks to the bottom of the pane (below 640 px: of the screen) and is off while a notice is shown.
 */
export function ChatThreadView({ chat, notice, messages, viewer, hasEarlier, earlierState, sending, sendError, draft, onDraftChange, onSend, onPickFile, onLoadEarlier, onAction, arbitrationOpen = false, arbitrationSlot, arbitrations = [], renderLinkPreview, previews, now, inPane = false, onBack, onClose, onListingClick }: ChatThreadViewProps) {
  const t = useTranslations('chats')
  const tListing = useTranslations('listing')
  const tCommon = useTranslations('common')
  /** the photos of the loaded thread the gallery goes through, oldest first */
  const gallery = messages.flatMap((message) => {
    const url = message.file?.contentType.startsWith('image/') ? previews?.[message.file.id] : undefined
    return message.file && url ? [{ id: message.file.id, url, alt: message.file.filename, downloadHref: `/api/chats/files/${message.file.id}` }] : []
  })
  /** the photo the gallery is open on, by its file id, so earlier messages loaded meanwhile do not change it */
  const [viewed, setViewed] = useState<string | null>(null)
  const viewedAt = gallery.findIndex((photo) => photo.id === viewed)
  const view = (at: number) => setViewed(gallery[(at + gallery.length) % gallery.length].id)
  const locale = useLocale()
  const theme = useMantineTheme()
  const endRef = useRef<HTMLDivElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const newestRef = useRef<HTMLDivElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  /** clears the file input: it keeps its last choice, and the same file chosen again would then change nothing and not be sent */
  const resetFileRef = useRef<() => void>(null)
  const firstRef = useRef<{ node: Element; top: number; hasEarlier: boolean; earlierState: ChatThreadViewProps['earlierState'] } | null>(null)
  /** whether the end of the thread (the newest message, or a card of an arbitration after it) was in view when last looked at: true until the person scrolls up from it */
  const atEndRef = useRef(true)
  /** the height of the thread and the composer seen last, kept while their observers are made anew, so what has grown meanwhile is still followed */
  const heightRef = useRef<number | null>(null)
  /** asks where the end of the thread is now: a new observation is answered at once, also for what never left the view */
  const askEndRef = useRef<() => void>(() => {})
  /** the text of a card is opening or closing: no step of it is followed */
  const growingRef = useRef<object | null>(null)
  /** a message of the other side arrived below what the person reads, and is not yet seen */
  const unseenRef = useRef(false)
  const [offerNewest, setOfferNewest] = useState(false)
  /** the newest message is out of view: the button with the down arrow leads to it */
  const [away, setAway] = useState(false)
  // The system messages of the arbitrations (Task 1238): each was opened at one time and, once finished, decided at another. One older than the loaded messages waits for the earlier ones.
  const since = hasEarlier && messages.length > 0 ? Date.parse(messages[0].createdAt) : -Infinity
  const events = arbitrations
    .flatMap((item) => [
      { key: `${item.id}:opened`, at: item.createdAt, item, decided: false, message: undefined },
      ...(item.status === 'done' && item.decision !== null ? [{ key: `${item.id}:decided`, at: item.decidedAt ?? item.createdAt, item, decided: true, message: undefined }] : []),
    ])
    .filter((event) => Date.parse(event.at) >= since)
    .sort((one, other) => Date.parse(one.at) - Date.parse(other.at))
  // the thread, oldest first: the messages in the order given, each system message before the first message written after it
  const entries: ({ key: string; at: string; message: ChatMessageItem } | ArbitrationEvent)[] = []
  let next = 0
  for (const message of messages) {
    while (next < events.length && Date.parse(events[next].at) < Date.parse(message.createdAt)) entries.push(events[next++])
    entries.push({ key: message.id, at: message.createdAt, message })
  }
  const after = events.slice(next)
  entries.push(...after)
  /** which cards stand after the newest message: when it changes, the end of the thread has changed */
  const cardsAfterKey = after.map((event) => event.key).join(' ')
  const newestId = messages.length > 0 ? messages[messages.length - 1].id : null
  const newestMine = messages.length > 0 && messages[messages.length - 1].mine
  const firstId = messages.length > 0 ? messages[0].id : null
  const locked = notice !== null

  // Messages put above what a person reads would push it down, and so would the place above them when it appears or grows with a failed read (when it goes or
  // shrinks, it pulls them up): the screen is scrolled by as much as the first message moved, so what is read stays where it was. The message is measured, not the
  // name of its day above it: that name moves up to the messages put above.
  useIsomorphicEffect(() => {
    const first = threadRef.current?.querySelector('[data-message]')
    const kept = firstRef.current
    if (first && kept && (kept.node !== first || kept.hasEarlier !== hasEarlier || kept.earlierState !== earlierState) && kept.node.isConnected) {
      const moved = kept.node.getBoundingClientRect().top - kept.top
      if (moved !== 0) scrollerOf(kept.node).scrollBy({ top: moved, behavior: 'instant' })
    }
    firstRef.current = first ? { node: first, top: first.getBoundingClientRect().top, hasEarlier, earlierState } : null
  })
  useEffect(() => {
    const note = () => { const kept = firstRef.current; if (kept) kept.top = kept.node.getBoundingClientRect().top }
    document.addEventListener('scroll', note, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', note, { capture: true })
  }, [])

  // The scrolled element stands after the composer, not on the newest message: the sticky composer makes no room for itself and would cover what is aligned with the bottom edge.
  // The scroll is instant: during a smooth one the top of the thread is still on screen, and the earlier messages would be asked for though nobody scrolled up.
  const toEnd = () => endRef.current?.scrollIntoView?.({ block: 'end', behavior: 'instant' })
  /** the cards of arbitrations that stand after the newest message: with it they are the end of the thread */
  const cardsAfter = (newest: Element) => Array.from(threadRef.current?.querySelectorAll<HTMLElement>('[data-arbitration]') ?? []).filter((card) => newest.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)
  const toNewest = () => {
    toEnd()
    // the pressed button goes away: the focus moves to what it led to, the last entry of the thread
    const newest = newestRef.current
    if (newest) (cardsAfter(newest).at(-1) ?? newest).focus({ preventScroll: true })
  }
  // The pinned line leads to the system message of its arbitration. One older than the loaded messages is not there yet: the place of the earlier ones is shown, which reads them.
  const toArbitration = (id: string) => {
    const card = threadRef.current?.querySelector<HTMLElement>(`[data-arbitration="${id}:opened"]`)
    atEndRef.current = false
    const target = card ?? topRef.current
    if (target) centre(target)
    card?.focus({ preventScroll: true })
    askEndRef.current()
  }
  // Only what scrolls the thread is scrolled (owner, 2026-12-26): `scrollIntoView` scrolls every box above its target too, the page included, which took the chat's header out of the window.
  const centre = (target: HTMLElement) => {
    let box = target.parentElement
    while (box && box !== document.body && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
    const at = target.getBoundingClientRect()
    const middle = at.top + at.height / 2
    if (box && box !== document.body) {
      const view = box.getBoundingClientRect()
      box.scrollBy?.({ top: middle - (view.top + view.height / 2), behavior: 'instant' })
      return
    }
    // the page itself scrolls the thread, or nothing does: what already stands between the header and the composer needs no movement
    const from = headerRef.current?.getBoundingClientRect().bottom ?? 0
    const to = composerRef.current?.getBoundingClientRect().top ?? window.innerHeight
    if (at.top >= from && at.bottom <= to) return
    window.scrollBy({ top: middle - window.innerHeight / 2, behavior: 'instant' })
  }
  // The text of a card opens or closes over a time (`Spoiler`), in steps. None of them is followed, and when the last one is over the observer is asked where the person is now.
  const grow = (key: string) => {
    const growth = {}
    growingRef.current = growth
    requestAnimationFrame(() => {
      const card = threadRef.current?.querySelector(`[data-arbitration="${key}"]`)
      void Promise.allSettled((card?.getAnimations?.({ subtree: true }) ?? []).map((animation) => animation.finished)).then(() => {
        // the size observer is told of the last step after the transition says it is over: two frames later it has been
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (growingRef.current !== growth) return
          growingRef.current = null
          askEndRef.current()
        }))
      })
    })
  }

  // The end of the thread comes into view when the chat opens, when the person sends and when a message arrives while they are at the end; earlier ones loaded above leave the view where it is.
  // A person who reads above is not moved by a new message: a button offers it (owner, 2026-12-22).
  useEffect(() => {
    unseenRef.current = !newestMine && !atEndRef.current
    if (!unseenRef.current) toEnd()
  }, [newestId, newestMine])

  // Earlier messages load by themselves when the top of the thread comes into view (owner, 2026-12-22). A failed read waits for the button, so it is never asked again by itself.
  useEffect(() => {
    const top = topRef.current
    if (!top || earlierState !== 'idle') return
    const view = new IntersectionObserver((entries) => {
      if (!entries[entries.length - 1].isIntersecting) return
      view.disconnect()
      onLoadEarlier()
    })
    view.observe(top)
    return () => view.disconnect()
  }, [hasEarlier, earlierState, firstId, onLoadEarlier])

  // What grows after that scroll is followed too: the card of a web address arrives from another request and, under any message, pushes the newest one under the composer, and so does
  // the composer itself as its field grows. Both are followed only while the end of the thread is in view, so a person who reads above is not moved. The end is the newest message and
  // every card of an arbitration that stands after it: the person is at the end while any of them is in view.
  // What the composer covers is not in view (owner, 2026-12-25), and neither is what stands under it, so the watched screen ends at the composer's top edge; it is watched again when that
  // edge moves against the bottom of the window.
  useEffect(() => {
    const thread = threadRef.current
    const newest = newestRef.current
    const composer = composerRef.current
    if (!thread || !newest || !composer) return
    const tall = () => thread.offsetHeight + composer.offsetHeight
    heightRef.current ??= tall()
    const end = [newest, ...cardsAfter(newest)]
    /** from the composer's top edge to the bottom of the window, in px */
    const under = () => Math.max(0, Math.ceil(window.innerHeight - composer.getBoundingClientRect().top))
    let covered = 0
    let view: IntersectionObserver | undefined
    const watch = () => {
      view?.disconnect()
      covered = under()
      /** what of the end is in view: an entry comes only for a target that changed, so the state of each is kept */
      const seen = new Set<Element>()
      // the button is set only from what is seen, so it never shows for a moment to a person who is taken to the end
      view = new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries) {
          if (isIntersecting) seen.add(target)
          else seen.delete(target)
        }
        atEndRef.current = seen.size > 0
        if (atEndRef.current) unseenRef.current = false
        setOfferNewest(unseenRef.current)
        setAway(!atEndRef.current)
      }, { rootMargin: `0px 0px -${covered}px 0px` })
      for (const target of end) view.observe(target)
    }
    watch()
    askEndRef.current = watch
    const size = new ResizeObserver(() => {
      const next = tall()
      if (!growingRef.current && atEndRef.current && next > (heightRef.current ?? next)) toEnd()
      heightRef.current = next
      if (under() !== covered) watch()
    })
    size.observe(thread)
    size.observe(composer)
    return () => {
      askEndRef.current = () => {}
      size.disconnect()
      view?.disconnect()
    }
  }, [newestId, cardsAfterKey])

  /**
   * A file of a message. A photo is a picture that opens the gallery. A PDF with a picture of its first page is that picture over its name, one link that opens it in a new tab. Anything
   * else (and a picture not read) is the name alone, a link to the file.
   */
  const fileOf = (file: NonNullable<ChatMessageItem['file']>) => {
    const href = `/api/chats/files/${file.id}`
    const name = <MantineChatFileName name={file.filename} />
    const link = <Anchor href={href} target="_blank" rel="noopener noreferrer" size="sm">{name}</Anchor>
    const url = previews?.[file.id]
    if (file.contentType === 'application/pdf' && url) {
      return (
        <Anchor href={href} target="_blank" rel="noopener noreferrer" size="sm" display="block" w={PHOTO_WIDTH} maw="100%">
          <AspectRatio ratio={4 / 3} mb="xs">
            <Image src={url} alt="" radius="sm" />
          </AspectRatio>
          {name}
        </Anchor>
      )
    }
    if (!file.contentType.startsWith('image/')) return link
    return (
      <AspectRatio ratio={4 / 3} w={PHOTO_WIDTH} maw="100%">
        {url
          ? (
            // a block: an inline button adds the line's room under the picture, and the box would grow by it when the photo arrives
            <UnstyledButton display="block" onClick={() => setViewed(file.id)}>
              <Image src={url} alt={file.filename} w="100%" h="100%" radius="sm" />
            </UnstyledButton>
          )
          : <Center>{link}</Center>}
      </AspectRatio>
    )
  }

  const items: DropdownMenuItemDef[] = onAction ? [
    { label: t('menu_mark_unread'), onClick: () => onAction('mark_unread') },
    chat.box === 'archive'
      ? { label: t('menu_unarchive'), onClick: () => onAction('unarchive') }
      : { label: t('menu_archive'), onClick: () => onAction('archive') },
    ...(arbitrationOpen ? [] : [{ label: t('arbitration_start'), onClick: () => onAction('start_arbitration') }]),
    ...(chat.blocked
      ? chat.blockedByMe ? [{ label: t('menu_unblock'), onClick: () => onAction('unblock') }] : []
      : [{ label: t('menu_block'), color: 'red', onClick: () => onAction('block') }]),
  ] : []

  const partnerName = chat.accountDeleted || chat.partnerName === null ? t('deleted_account') : chat.partnerName
  // the browser's time zone is known only in the browser: before that no day is named and no clock is written
  const mounted = useMounted()
  const today = now ? new Date(now) : new Date()
  const latest = arbitrations.length > 0 ? arbitrations[arbitrations.length - 1] : null
  const pinned = latest && latest.status !== 'done' ? latest : null
  const days = entries.map((entry) => (mounted ? chatDay(entry.at, locale, today) : null))
  const partner: ChatPerson = { name: chat.accountDeleted ? null : chat.partnerName, avatarUrl: chat.partnerAvatarUrl }
  /** the last of the messages one person wrote in a row on one day: the one the picture stands beside (owner, 2026-12-23, as in Telegram) */
  const endsRun = (at: number) => {
    const after = entries[at + 1]?.message
    return !after || after.mine !== entries[at].message?.mine || days[at + 1] !== days[at]
  }

  const messageOf = (message: ChatMessageItem, at: number) => (
    <Box data-message ref={message.id === newestId ? newestRef : undefined} tabIndex={message.id === newestId ? -1 : undefined}>
      <MantineChatBubble own={message.mine} author={endsRun(at) ? (message.mine ? viewer : partner) : undefined} meta={<Text component="time" inherit dateTime={message.createdAt}>{mounted ? chatClock(message.createdAt, locale) : '\u00A0'}</Text>}>
        {message.kind === 'file' && message.file
          ? fileOf(message.file)
          : (
            <>
              {messageParts(message.body).map((part, partAt) => (part.href
                ? <Anchor key={partAt} href={part.href} target="_blank" rel="noopener noreferrer nofollow" underline="always" c="inherit" inherit>{part.text}</Anchor>
                : part.text))}
              {renderLinkPreview?.(message)}
            </>
          )}
      </MantineChatBubble>
    </Box>
  )

  /** a system message of an arbitration, the same for both sides; the reason comes to its author only (`chat_arbitration`), so the other side's has none */
  const eventOf = ({ key, item, decided }: ArbitrationEvent) => {
    const Icon = decided ? CircleCheck : Scale
    const words = decided ? item.decision : item.reason
    const when = decided ? item.decidedAt : item.createdAt
    return (
      <Paper data-arbitration={key} tabIndex={-1} className="mantine-focus-auto" withBorder radius="md" p="sm" w={{ base: '100%', sm: '75%' }} mx="auto">
        <Group wrap="nowrap" gap="xs">
          <Icon size={theme.other.iconSize.compact} aria-hidden />
          <Text size="sm" fw={500}>{t(decided ? 'arbitration_finished' : 'arbitration_opened')}</Text>
        </Group>
        {/* who opened it (owner, 2026-12-25): a chat has two sides, so what is not one's own is the partner's */}
        {!decided && <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{item.mine ? t('arbitration_opened_by_you') : t('arbitration_opened_by', { name: partnerName })}</Text>}
        {words !== null && (
          // the text that opens grows the thread under what is being read, which must not carry the person to the end
          <Spoiler mt="xs" maxHeight={CLAMP_HEIGHT} showLabel={t('arbitration_show_all')} hideLabel={t('arbitration_show_less')} onExpandedChange={() => grow(key)} classNames={{ root: styles.clamp, control: styles.clampControl }}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><Text span inherit fw={500}>{t(decided ? 'arbitration_decision' : 'arbitration_reason')}: </Text>{words}</Text>
          </Spoiler>
        )}
        {when !== null && <Text component="time" display="block" size="xs" c="dimmed" mt="xs" dateTime={when}>{mounted ? `${chatDay(when, locale, today)}, ${chatClock(when, locale)}` : '\u00A0'}</Text>}
      </Paper>
    )
  }
  const listingHref = chat.hasListing && chat.listingSlug ? `/${locale}/listings/${chat.listingSlug}` : null

  // A control the keyboard reaches wholly under the pinned header is brought out from under it (WCAG 2.2 SC 2.4.11). A click is left alone, so nothing moves under the pointer.
  const uncover = (event: FocusEvent<HTMLElement>) => {
    const header = headerRef.current
    const target = event.target
    if (!header || header.contains(target) || !target.matches(':focus-visible')) return
    const box = target.getBoundingClientRect()
    const edge = header.getBoundingClientRect().bottom
    if (box.bottom <= edge) scrollerOf(target).scrollBy({ top: box.top - edge, behavior: 'instant' })
  }

  return (
    // fills the height its pane gives (R3-9), so the composer is at the bottom however few the messages are
    <Stack gap="md" flex="1 0 auto" onFocus={uncover}>
      {/* Stays in view while the thread scrolls (owner, 2026-12-23): at the top of the pane, which scrolls from 640 px; below it the page scrolls, so under the site header.
          The padding is taken back by the margin, so nothing moves from where it was. In a panel it is the panel's only header (owner, 2026-12-24): at the top of the panel's body at every
          width, as wide as the panel, with the line under it that `MantineDrawer` draws under its own. The page draws the same line while an arbitration is pinned, so that line does
          not run into the thread (owner, 2026-12-26). */}
      <Box ref={headerRef} data-testid="chat-header" pos="sticky" top={inPane ? 0 : { base: theme.other.boxSize.siteHeaderBar, sm: 0 }} bg="var(--mantine-color-body)" pt={inPane ? 'xs' : { base: 'xs', sm: 0 }} mt={inPane ? 0 : { base: '-xs', sm: 0 }} pb="xs" mb="-xs" mx={inPane ? '-md' : undefined} px={inPane ? 'xs' : undefined} style={{ zIndex: theme.other.zIndex.paneHeader, borderBottom: inPane || pinned ? '1px solid var(--mantine-color-gray-3)' : undefined }}>
        {/* the panel is 320 px wide on a small phone and the header holds three buttons: the gaps are the small ones there */}
        <Group wrap="nowrap" align="flex-start" gap={inPane ? 'xs' : 'sm'}>
          {onBack && (
            <ActionIcon variant="subtle" color="gray" aria-label={t('back')} onClick={onBack} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
              <ArrowLeft size={theme.other.iconSize.roomy} aria-hidden />
            </ActionIcon>
          )}
          <Avatar src={chat.partnerAvatarUrl ?? undefined} name={chat.accountDeleted ? undefined : chat.partnerName ?? undefined} color="brand" size={theme.other.iconSize.banner} />
          {/* the press of the listing link is heard here: the line of the link stays as the owner allowed its ellipsis (`check-mobile-adaptation-contract.mjs`) */}
          <Box flex="1 1 0%" miw={0} onClick={onListingClick && ((event: MouseEvent<HTMLElement>) => { if ((event.target as Element).closest('a')) onListingClick() })}>
            <Text size="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>{partnerName}</Text>
            {chat.partnerCompany && <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{chat.partnerCompany}</Text>}
            {/* the link is one line with an ellipsis, so the pinned header stays low (owner, 2026-12-23) */}
            {listingHref
              ? <Anchor component={Link} href={listingHref} size="sm" truncate="end" display="block" w="fit-content" maw="100%">{chat.title}</Anchor>
              : <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{chat.title}</Text>}
          </Box>
          {onAction && (
            <MantineDropdownMenu
              iconOnlyTrigger
              items={items}
              trigger={
                <ActionIcon variant="subtle" aria-label={t('menu_label')} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
                  <EllipsisVertical size={theme.other.iconSize.roomy} />
                </ActionIcon>
              }
            />
          )}
          {onClose && (
            <ActionIcon variant="subtle" color="gray" aria-label={tCommon('close')} onClick={onClose} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
              <X size={theme.other.iconSize.roomy} aria-hidden />
            </ActionIcon>
          )}
        </Group>
        {/* the unfinished arbitration stays under the header (Task 1238, owner, 2026-12-25); a press leads to its system message */}
        {pinned && (
          <UnstyledButton display="block" w="100%" mt="xs" mih={theme.other.touchTarget} onClick={() => toArbitration(pinned.id)}>
            <Group wrap="nowrap" gap="sm">
              <Scale size={theme.other.iconSize.roomy} aria-hidden />
              <Box flex="1 1 0%" miw={0}>
                <Text size="sm" fw={500}>{t('arbitration_opened')}</Text>
                <Group gap="xs">
                  <MantineBadge variant="status" entity="arbitration" value={pinned.status}>{t(`arbitration_status_${pinned.status}`)}</MantineBadge>
                  <Text size="xs" c="dimmed">{mounted ? chatDay(pinned.createdAt, locale, today) : '\u00A0'}</Text>
                </Group>
              </Box>
              <ChevronRight size={theme.other.iconSize.roomy} aria-hidden />
            </Group>
          </UnstyledButton>
        )}
      </Box>

      {hasEarlier && (
        <Stack ref={topRef} data-testid="chat-earlier" gap="xs" align="center" justify="center" mih={theme.other.touchTarget}>
          {earlierState === 'loading' && (
            <Box role="status">
              <Loader size="sm" aria-hidden />
              <VisuallyHidden>{t('earlier_loading')}</VisuallyHidden>
            </Box>
          )}
          {earlierState === 'failed' && (
            <>
              <Text size="sm" c="red.7" role="alert">{t('earlier_failed')}</Text>
              <Button variant="default" onClick={onLoadEarlier}>{t('earlier')}</Button>
            </>
          )}
        </Stack>
      )}

      <Stack ref={threadRef} gap="xs" mt="auto">
        {entries.map((entry, at) => (
          <Fragment key={entry.key}>
            {/* the day, once, over its first message, in a pill that stands apart from the words (owner, 2026-12-23, as in Telegram) */}
            {days[at] !== null && days[at] !== days[at - 1] && (
              <Group justify="center">
                <MantineBadge variant="tone" tone="neutral">{days[at]}</MantineBadge>
              </Group>
            )}
            {entry.message ? messageOf(entry.message, at) : eventOf(entry)}
          </Fragment>
        ))}
      </Stack>

      {arbitrationSlot}

      {notice && <Alert variant="light">{t(`notice_${notice}`)}</Alert>}

      <Box ref={composerRef} pos="sticky" bottom={0} bg="var(--mantine-color-body)" py="xs">
        {/* over the messages and as wide as the button only, so it moves nothing and blocks no click beside it */}
        <Box aria-live="polite" pos="absolute" bottom="100%" left={0} right={0} w="max-content" maw="100%" mx="auto">
          {offerNewest && !newestMine && (
            <Button mb="xs" rightSection={<ArrowDown size={theme.other.iconSize.compact} aria-hidden />} onClick={toNewest}>
              {t('new_messages')}
            </Button>
          )}
        </Box>
        {/* As in Telegram (owner, 2026-12-23): one round frame holds the attach button, the text and the send button, both buttons by the last line. No label is drawn: the placeholder is the
            field's one word, and its name for assistive technology. The field keeps its own height (`ChatThreadView.module.css`), so `maxRows` is not given. */}
        <Box pos="relative">
          <Textarea
            aria-label={t('composer_label')}
            placeholder={t('composer_label')}
            radius="3xl"
            autosize
            rows={1}
            minRows={1}
            maxLength={MAX_BODY}
            value={draft}
            disabled={locked}
            error={sendError ? t(`error_${sendError}`) : undefined}
            onChange={(event) => onDraftChange(event.currentTarget.value)}
            classNames={{ wrapper: styles.wrapper, input: styles.field, section: styles.section }}
            leftSectionPointerEvents="all"
            leftSection={
              <FileButton resetRef={resetFileRef} onChange={(file) => { if (file) onPickFile(file); resetFileRef.current?.() }} accept={ACCEPT} disabled={locked}>
                {(fileProps) => (
                  <MantineTooltip label={t('attach')} control>
                    <ActionIcon {...fileProps} className={styles.button} variant="subtle" radius="pill" aria-label={t('attach')} disabled={locked} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
                      <Paperclip size={theme.other.iconSize.roomy} />
                    </ActionIcon>
                  </MantineTooltip>
                )}
              </FileButton>
            }
            rightSectionPointerEvents="all"
            rightSection={
              <MantineTooltip label={t('send')} control>
                <ActionIcon className={styles.button} radius="pill" aria-label={t('send')} loading={sending} disabled={locked || draft.trim() === ''} onClick={onSend} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
                  <SendHorizontal size={theme.other.iconSize.roomy} />
                </ActionIcon>
              </MantineTooltip>
            }
          />
          {/* above the field, at the send button's side, after it in the Tab order; outside the live region, so scrolling up announces nothing */}
          {away && (
            <GalleryNavActionIcon ariaLabel={t('scroll_to_newest')} placement={{ right: 0, bottom: 'calc(100% + var(--mantine-spacing-xs))' }} onClick={toNewest}>
              <ChevronDown size={theme.other.iconSize.roomy} aria-hidden />
            </GalleryNavActionIcon>
          )}
        </Box>
      </Box>
      {/* what is scrolled to; it takes back the gap before it, so the composer stands at the same place at the end and scrolled up */}
      <Box ref={endRef} mt="-md" />
      <LightboxView
        opened={viewedAt >= 0}
        images={gallery}
        activeIndex={Math.max(viewedAt, 0)}
        title={t('photos_viewer')}
        labels={{ close: tListing('close_gallery'), prev: tCommon('aria_prev'), next: tCommon('aria_next'), download: t('download_photo'), counter: (index, total) => `${index} / ${total}` }}
        onClose={() => setViewed(null)}
        onPrev={() => view(viewedAt - 1)}
        onNext={() => view(viewedAt + 1)}
        onSelect={view}
      />
    </Stack>
  )
}
