'use client'

import { useRouter } from 'next/navigation'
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
        ? <ChatThread key={data.selected.chat.id} selected={data.selected} viewerId={viewerId} readAt={data.readAt} onChanged={() => router.refresh()} onLeave={() => router.push(listHref)} />
        : null}
    />
  )
}
