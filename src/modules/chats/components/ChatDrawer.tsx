'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { useIsomorphicEffect } from '@mantine/hooks'
import type { AuthStatus } from '@/lib/auth/controller'
import { createClient } from '@/lib/supabase/client'
import { useChatLive } from '../hooks/useChatLive'
import { messagesHref } from '../lib/messagesHref'
import type { MessagesPageData } from '../lib/messagesPage'
import { readMessagesData, type ChatsRead } from '../lib/readChats'
import { ChatDrawerView, type ChatDrawerScreen } from './ChatDrawerView'
import { ChatThread } from './ChatThread'

export interface ChatDrawerProps {
  /** the chat to show; a new object shows its chat again, whatever the panel shows now */
  request: { chatId: string }
  /** the signed-in person the panel is opened for */
  viewerId: string
  /** the live session: who is signed in now and in what state (the caller reads it, `chats` may not import `auth`) */
  session: { userId: string | null; status: AuthStatus }
  onClose: () => void
}

type Target =
  | { kind: 'chat'; chatId: string }
  | { kind: 'list'; box: 'active' | 'archive'; search: string; page: number }

const keyOf = (target: Target) => (target.kind === 'chat' ? `chat:${target.chatId}` : `list:${target.box}:${target.page}:${target.search}`)
const listOf = (box: 'active' | 'archive', search = '', page = 1): Target => ({ kind: 'list', box, search, page })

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
 * shown leaves it shown. The draft and the send in flight are kept here per chat, above the drawer, so they survive its change of form at 640px.
 */
function ChatDrawerData({ request, viewerId, onClose }: Omit<ChatDrawerProps, 'session'>) {
  const locale = useLocale()
  const [shownRequest, setShownRequest] = useState(request)
  const [target, setTarget] = useState<Target>({ kind: 'chat', chatId: request.chatId })
  if (shownRequest !== request) {
    setShownRequest(request)
    setTarget({ kind: 'chat', chatId: request.chatId })
  }
  const [loaded, setLoaded] = useState<{ key: string; data: MessagesPageData } | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [sendingOf, setSendingOf] = useState<Record<string, boolean>>({})
  const latest = useRef(0)
  // what is asked for now: a callback of a thread that has left the screen reads this, not what was asked when it was made
  const targetRef = useRef(target)
  useIsomorphicEffect(() => {
    targetRef.current = target
  }, [target])

  const load = useCallback(async () => {
    const asked = targetRef.current
    const turn = ++latest.current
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

  let screen: ChatDrawerScreen
  if (!data) screen = { kind: 'loading' }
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
          viewerId={viewerId}
          readAt={data.readAt}
          inPane
          onBack={() => setTarget(listOf(box))}
          onClose={onClose}
          onListingClick={onClose}
          onChanged={() => { void load() }}
          onLeave={() => setTarget(listOf(box))}
          draft={drafts[id] ?? ''}
          onDraftChange={(draft) => setDrafts((previous) => ({ ...previous, [id]: draft }))}
          sending={sendingOf[id] ?? false}
          onSendingChange={(sending) => setSendingOf((previous) => ({ ...previous, [id]: sending }))}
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
      onBack={target.kind === 'chat' ? () => setTarget(listOf(selected?.chat.box ?? 'active')) : undefined}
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
