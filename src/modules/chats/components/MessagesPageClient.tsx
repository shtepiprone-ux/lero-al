'use client'

import { useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useIsomorphicEffect } from '@mantine/hooks'
import { useChatLive } from '../hooks/useChatLive'
import { messagesHref } from '../lib/messagesHref'
import type { MessagesPageData } from '../lib/messagesPage'
import { ChatThread } from './ChatThread'
import { MessagesPageView } from './MessagesPageView'

/** The client of `/<locale>/messages` and `/<locale>/messages/archive` (Task 1235): hands the server's data to the page view and builds the open chat's pane. */
export function MessagesPageClient({ box, locale, viewerId, data }: { box: 'active' | 'archive'; locale: string; viewerId: string; data: MessagesPageData }) {
  const router = useRouter()
  // A message of any chat of the person reads the page's data again (S7, R3-11): it comes into the open chat at once, and its chat, or a new one, takes its place at the top of the list.
  useChatLive(viewerId, () => router.refresh())
  // The chat open on this page, `null` with none open, `undefined` once the page is left: "mark unread" answers late. It moves nobody who has moved on (Task 1236 R2-1) and reads the
  // page that is still there again (R3-1). The cleanup runs before the next chat, which writes its own value at once, and on leaving the page.
  const openChatId = data.failed ? null : (data.selected?.chat.id ?? null)
  const openChatRef = useRef<string | null | undefined>(null)
  useIsomorphicEffect(() => {
    openChatRef.current = openChatId
    return () => {
      openChatRef.current = undefined
    }
  }, [openChatId])

  if (data.failed) {
    return <MessagesPageView box={box} failed chats={[]} total={0} page={1} perPage={30} search="" chatGiven={false} selectedId={null} thread={null} />
  }

  const listHref = messagesHref(locale, box, { q: data.search, page: data.page })
  return (
    <MessagesPageView
      box={box}
      failed={false}
      chats={data.chats}
      total={data.total}
      page={data.page}
      perPage={data.perPage}
      search={data.search}
      chatGiven={data.chatGiven}
      archiveUnread={data.archiveUnread}
      now={data.readAt}
      selectedId={data.selected?.chat.id ?? null}
      thread={data.selected
        ? <ChatThread key={data.selected.chat.id} selected={data.selected} viewerId={viewerId} readAt={data.readAt} onChanged={() => router.refresh()} onLeave={() => {
          if (openChatRef.current === openChatId) router.push(listHref)
          else if (openChatRef.current !== undefined) router.refresh()
        }} />
        : null}
    />
  )
}
