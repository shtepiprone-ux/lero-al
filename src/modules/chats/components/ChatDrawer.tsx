'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { useIsomorphicEffect } from '@mantine/hooks'
import type { AuthStatus } from '@/lib/auth/controller'
import { createClient } from '@/lib/supabase/client'
import { useChatLive } from '../hooks/useChatLive'
import { messagesHref } from '../lib/messagesHref'
import type { MessagesPageData, SelectedChat } from '../lib/messagesPage'
import { readMessagesData, type ChatsRead } from '../lib/readChats'
import { ChatDrawerView, type ChatDrawerScreen } from './ChatDrawerView'
import { ChatThread, NO_ARBITRATION_FORM, type ArbitrationForm } from './ChatThread'
import type { ChatSendError } from './ChatThreadView'

/** a listing with no chat yet, as the panel shows it until its first message or file: the listing, and the owner as the listing page shows them */
export interface ChatDraft {
  listingId: string
  title: string
  slug: string | null
  status: string
  partnerName: string | null
  partnerCompany: string | null
  partnerAvatarUrl: string | null
  /** when the draft was opened, the thread's "now" */
  openedAt: string
}

export interface ChatDrawerProps {
  /** the chat or the draft to show; a new object shows it again, whatever the panel shows now */
  request: { chatId: string } | { draft: ChatDraft }
  /** the signed-in person the panel is opened for */
  viewerId: string
  /** the live session: who is signed in now and in what state (the caller reads it, `chats` may not import `auth`) */
  session: { userId: string | null; status: AuthStatus }
  onClose: () => void
}

type Target =
  | { kind: 'chat'; chatId: string }
  | { kind: 'draft'; draft: ChatDraft }
  | { kind: 'list'; box: 'active' | 'archive'; search: string; page: number }

const keyOf = (target: Target) => (target.kind === 'chat' ? `chat:${target.chatId}` : target.kind === 'draft' ? `draft:${target.draft.listingId}` : `list:${target.box}:${target.page}:${target.search}`)
const listOf = (box: 'active' | 'archive', search = '', page = 1): Target => ({ kind: 'list', box, search, page })
const targetOf = (request: ChatDrawerProps['request']): Target => ('draft' in request ? { kind: 'draft', draft: request.draft } : { kind: 'chat', chatId: request.chatId })

/** the draft as the thread shows a chat: no message, no notice, writable; the database decides when the first message makes the chat */
const draftChat = (draft: ChatDraft): SelectedChat => ({
  chat: {
    id: '', title: draft.title, listingSlug: draft.slug, listingStatus: draft.status, hasListing: true, partnerName: draft.partnerName, partnerCompany: draft.partnerCompany,
    partnerAvatarUrl: draft.partnerAvatarUrl, accountDeleted: false, lastMessageAt: null, lastActivityAt: draft.openedAt, unread: false, blocked: false, blockedByMe: false, writable: true, box: 'active',
  },
  notice: null,
  messages: [],
  hasEarlier: false,
  viewer: { name: null, avatarUrl: null },
  arbitrations: [],
})

/**
 * The chat panel of the listing page (Task 1236 R1). It shows the chats of the person it was opened for only: a sign-out, another account or another viewer closes it and drops what it read
 * (SEC-1236-DRAWER-SESSION). A session being refreshed, or a failed refresh, is still that person.
 */
export function ChatDrawer({ request, viewerId, session, onClose }: ChatDrawerProps) {
  const { userId, status } = session
  const [openedFor] = useState(viewerId)
  const gone = viewerId !== openedFor || status === 'signing_out' || status === 'unauthenticated' || (userId !== null && userId !== openedFor)
  useEffect(() => {
    if (gone) onClose()
  }, [gone, onClose])
  if (gone) return null
  return <ChatDrawerData request={request} viewerId={openedFor} onClose={onClose} />
}

/**
 * The panel's reads: `readMessagesData` with the browser client, so the same queries as the chats page run under the person's row security. It reads when the panel opens, when another chat,
 * box, search or page is chosen, after an action of its own and on the live signal; only the answer of the latest read is shown (SEC-1236-DRAWER-STALE), and a failed read of what is already
 * shown leaves it shown. The draft, the send in flight and its refusal are kept here per chat, above the drawer, so they survive its change of form at 640px.
 */
function ChatDrawerData({ request, viewerId, onClose }: Omit<ChatDrawerProps, 'session'>) {
  const locale = useLocale()
  const [shownRequest, setShownRequest] = useState(request)
  const [target, setTarget] = useState<Target>(() => targetOf(request))
  if (shownRequest !== request) {
    setShownRequest(request)
    setTarget(targetOf(request))
  }
  const [loaded, setLoaded] = useState<{ key: string; data: MessagesPageData } | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [sendingOf, setSendingOf] = useState<Record<string, boolean>>({})
  const [sendErrorOf, setSendErrorOf] = useState<Record<string, ChatSendError | null>>({})
  const [arbitrationOf, setArbitrationOf] = useState<Record<string, ArbitrationForm>>({})
  const latest = useRef(0)
  // what is asked for now: a callback of a thread that has left the screen reads this, not what was asked when it was made
  const targetRef = useRef(target)
  useIsomorphicEffect(() => {
    targetRef.current = target
  }, [target])
  // a closed panel reads nothing, also when an action of its own answers after it is gone (R-AC5)
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
    }
  }, [])

  const load = useCallback(async () => {
    if (closed.current) return
    const asked = targetRef.current
    const turn = ++latest.current
    // a draft has nothing to read: there is no chat yet
    if (asked.kind === 'draft') return
    const read: ChatsRead = asked.kind === 'chat'
      ? { box: 'active', chat: asked.chatId, viewerId }
      : { box: asked.box, q: asked.search, page: String(asked.page), viewerId }
    let data: MessagesPageData
    try {
      data = await readMessagesData(createClient(), read)
    } catch {
      data = { failed: true }
    }
    if (turn !== latest.current) return
    const key = keyOf(asked)
    setLoaded((previous) => (data.failed && previous?.key === key && !previous.data.failed ? previous : { key, data }))
  }, [viewerId])

  useEffect(() => {
    void load()
  }, [load, target])
  useChatLive(viewerId, () => { void load() })

  // a search or a page of the box keeps the list on the screen until its answer is here, so the search field keeps its place and focus
  const data = loaded && (loaded.key === keyOf(target) || (target.kind === 'list' && loaded.key.startsWith(`list:${target.box}:`) && !loaded.data.failed)) ? loaded.data : null
  const selected = target.kind === 'chat' && data && !data.failed ? data.selected : null

  /** what the thread of a chat and of a draft share: its place in the panel, and the typed text, the send and its refusal kept by `key` */
  const kept = (key: string) => ({
    viewerId,
    inPane: true,
    onClose,
    onListingClick: onClose,
    onChanged: () => { void load() },
    draft: drafts[key] ?? '',
    onDraftChange: (draft: string) => setDrafts((previous) => ({ ...previous, [key]: draft })),
    sending: sendingOf[key] ?? false,
    onSendingChange: (sending: boolean) => setSendingOf((previous) => ({ ...previous, [key]: sending })),
    sendError: sendErrorOf[key] ?? null,
    onSendErrorChange: (error: ChatSendError | null) => setSendErrorOf((previous) => ({ ...previous, [key]: error })),
    arbitration: arbitrationOf[key] ?? NO_ARBITRATION_FORM,
    onArbitrationChange: (change: Partial<ArbitrationForm>) => setArbitrationOf((previous) => ({ ...previous, [key]: { ...(previous[key] ?? NO_ARBITRATION_FORM), ...change } })),
  })

  let screen: ChatDrawerScreen
  if (target.kind === 'draft') {
    const { listingId, openedAt } = target.draft
    const key = keyOf(target)
    screen = {
      kind: 'thread',
      thread: (
        <ChatThread
          key={key}
          selected={draftChat(target.draft)}
          readAt={openedAt}
          onBack={() => setTarget(listOf('active'))}
          onLeave={() => {}}
          startsFor={listingId}
          // the first message answers late: the panel opens the new chat only while it still shows that draft, else it reads what is on the screen again
          onStarted={(chatId) => {
            // the text typed and not sent goes with the draft into the chat it became; what was typed in the chat itself meanwhile is newer and stays
            setDrafts(({ [key]: typed = '', ...rest }) => ({ ...rest, [chatId]: rest[chatId] || typed }))
            const shown = targetRef.current
            if (shown.kind === 'draft' && shown.draft.listingId === listingId) setTarget({ kind: 'chat', chatId })
            else void load()
          }}
          {...kept(key)}
        />
      ),
    }
  } else if (!data) screen = { kind: 'loading' }
  else if (data.failed) screen = { kind: 'error' }
  else if (target.kind === 'list') {
    const { box } = target
    screen = {
      kind: 'list',
      list: {
        box,
        chats: data.chats,
        total: data.total,
        page: data.page,
        perPage: data.perPage,
        search: data.search,
        now: data.readAt,
        onOpen: (chatId) => setTarget({ kind: 'chat', chatId }),
        onSearch: (search) => setTarget(listOf(box, search)),
        onPage: (page) => setTarget(listOf(box, data.search, page)),
      },
    }
  } else if (selected) {
    const id = selected.chat.id
    const box = selected.chat.box
    screen = {
      kind: 'thread',
      thread: (
        <ChatThread
          key={id}
          selected={selected}
          readAt={data.readAt}
          onBack={() => setTarget(listOf(box))}
          // the mark answers late: the panel goes to the list only while it still shows that chat (R2-1), else it reads what is on the screen again (R3-1)
          onLeave={() => {
            const shown = targetRef.current
            if (shown.kind === 'chat' && shown.chatId === id) setTarget(listOf(box))
            else void load()
          }}
          {...kept(id)}
        />
      ),
    }
  } else screen = { kind: 'notFound' }

  return (
    <ChatDrawerView
      opened
      box={target.kind === 'list' ? target.box : (selected?.chat.box ?? 'active')}
      screen={screen}
      allHref={messagesHref(locale, 'active')}
      onBack={target.kind === 'list' ? undefined : () => setTarget(listOf(selected?.chat.box ?? 'active'))}
      askedKey={keyOf(target)}
      onBox={(box) => setTarget(listOf(box))}
      onRetry={() => {
        setLoaded(null)
        void load()
      }}
      onClose={onClose}
    />
  )
}
