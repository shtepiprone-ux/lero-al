'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useIsomorphicEffect } from '@mantine/hooks'
import { toast } from '@/lib/toast'
import { createClient } from '@/lib/supabase/client'
import { archiveChat, blockChat, markChatRead, markChatUnread, unarchiveChat, unblockChat } from '../actions/chatState'
import { sendChatMessage } from '../actions/sendChatMessage'
import { useChatLive } from '../hooks/useChatLive'
import { useChatPreviews } from '../lib/useChatPreviews'
import { MESSAGES_PER_READ, earlierMessages, messageItemOf, type ChatMessageItem, type MessageRow } from '../lib/chatMessages'
import { dispatchChatsChanged, holdOpenChat } from '../lib/chatsChanged'
import { previewUrlOf } from '../lib/messageLinks'
import { messagesHref } from '../lib/messagesHref'
import type { MessagesPageData, SelectedChat } from '../lib/messagesPage'
import { sendChatFile } from '../lib/sendChatFile'
import { ChatLinkPreview } from './ChatLinkPreview'
import { ChatThreadView, type ChatMenuAction, type ChatSendError } from './ChatThreadView'
import { MessagesPageView } from './MessagesPageView'

const STATE_ACTIONS = {
  mark_unread: markChatUnread,
  archive: archiveChat,
  unarchive: unarchiveChat,
  block: blockChat,
  unblock: unblockChat,
} as const

/**
 * The open chat with its state and its calls (Task 1235). It is mounted per chat (`key`), so the draft, the errors and the earlier messages of one chat never reach the next.
 * The server's newest messages come as a prop and follow `router.refresh()`; the earlier ones the person asked for are kept here and read through the browser client under row security.
 */
function Thread({ selected, viewerId, listHref, readAt }: { selected: SelectedChat; viewerId: string; listHref: string; readAt: string }) {
  const t = useTranslations('chats')
  const router = useRouter()
  const { chat, notice } = selected
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<ChatSendError | null>(null)
  const [earlier, setEarlier] = useState<ChatMessageItem[]>([])
  const [earlierMore, setEarlierMore] = useState<boolean | null>(null)
  const [earlierState, setEarlierState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const markedFor = useRef<string | null>(null)

  // The server's newest messages are a window of a fixed size: what leaves it as newer ones arrive is kept with the earlier ones, so the thread never loses a message it showed.
  // With none of the old window left, more arrived than one window holds: what lies between is not here, so the thread starts again from the new window and no hole stands in it.
  const [newest, setNewest] = useState(selected.messages)
  if (newest !== selected.messages) {
    const now = new Set(selected.messages.map((message) => message.id))
    const left = newest.filter((message) => !now.has(message.id))
    setNewest(selected.messages)
    if (newest.length > 0 && left.length === newest.length) {
      setEarlier([])
      setEarlierMore(null)
    } else if (left.length > 0) setEarlier((previous) => [...previous, ...left])
  }

  const messages = useMemo(() => {
    const known = new Set(selected.messages.map((message) => message.id))
    return [...earlier.filter((message) => !known.has(message.id)), ...selected.messages]
  }, [earlier, selected.messages])

  // the pictures of the thread's photos and PDFs, read once per tab and shown from memory (Task 1245 R1-11, R1-12)
  const previews = useChatPreviews(messages.flatMap((message) => (message.file && (message.file.contentType.startsWith('image/') || message.file.contentType === 'application/pdf') ? [message.file.id] : [])))

  // the first message of the thread as it stands now, for a read of earlier ones that answers later; in place with the thread itself, so no answer comes between
  const firstShownId = messages.length > 0 ? messages[0].id : null
  const firstShownRef = useRef(firstShownId)
  useIsomorphicEffect(() => {
    firstShownRef.current = firstShownId
  }, [firstShownId])

  // The key of a mark is the time of the newest message the chat's row knows: it comes with `unread` from one query, while the messages are read after it and may already hold a newer one.
  // Opening an unread chat reads it (O1234-10: the dot goes when the chat is opened), and so does a message that arrives in it while it is shown; a mark "unread" made on another device
  // stays (owner, 2026-12-22). A failed mark leaves the dot and the next message tries again.
  const lastAt = chat.lastMessageAt
  useEffect(() => {
    const key = `${chat.id}:${lastAt}`
    if (markedFor.current === key) return
    markedFor.current = key
    if (!chat.unread) return
    const forget = () => { if (markedFor.current === key) markedFor.current = null }
    // the header asks again after either answer: it skipped this chat's messages while the mark was on its way
    const failed = () => { forget(); dispatchChatsChanged() }
    markChatRead(chat.id).then((answer) => {
      if ('ok' in answer) {
        dispatchChatsChanged()
        router.refresh()
      } else failed()
    }, failed)
  }, [chat.id, chat.unread, lastAt, router])

  // While the chat is on the screen the header does not count its new messages; when it is left, the count is asked again.
  useEffect(() => {
    const release = holdOpenChat(chat.id)
    return () => {
      release()
      dispatchChatsChanged()
    }
  }, [chat.id])

  async function send() {
    const body = draft.trim()
    if (body === '' || sending) return
    setSending(true)
    setSendError(null)
    try {
      const answer = await sendChatMessage({ chatId: chat.id, body })
      if ('error' in answer) setSendError(answer.error)
      else {
        setDraft('')
        router.refresh()
      }
    } catch {
      setSendError('save_failed')
    } finally {
      setSending(false)
    }
  }

  async function pickFile(file: File) {
    if (sending) return
    setSending(true)
    setSendError(null)
    const answer = await sendChatFile(chat.id, file)
    setSending(false)
    if ('error' in answer) setSendError(answer.error)
    else router.refresh()
  }

  async function act(action: ChatMenuAction) {
    let failed = false
    try {
      failed = 'error' in (await STATE_ACTIONS[action](chat.id))
    } catch {
      failed = true
    }
    if (failed) {
      toast.error(t('action_failed'))
      return
    }
    dispatchChatsChanged()
    // a chat marked unread leaves the view, else opening it would read it again at once
    if (action === 'mark_unread') router.push(listHref)
    else router.refresh()
  }

  async function loadEarlier() {
    const oldest = messages[0]
    if (!oldest || earlierState === 'loading') return
    setEarlierState('loading')
    try {
      const { data, error } = await earlierMessages(createClient(), chat.id, oldest)
      // the thread started again while this was read: the answer stands before a message that is no longer the first one, so it would leave a hole (Review 4 F13)
      if (firstShownRef.current !== oldest.id) {
        setEarlierState('idle')
        return
      }
      if (error || !Array.isArray(data)) {
        setEarlierState('failed')
        return
      }
      const rows = data as unknown as MessageRow[]
      setEarlier((previous) => [...rows.slice(0, MESSAGES_PER_READ).reverse().map((row) => messageItemOf(row, viewerId)), ...previous])
      setEarlierMore(rows.length > MESSAGES_PER_READ)
      setEarlierState('idle')
    } catch {
      setEarlierState('failed')
    }
  }

  return (
    <ChatThreadView
      chat={chat}
      notice={notice}
      now={readAt}
      messages={messages}
      viewer={selected.viewer}
      hasEarlier={earlierMore ?? selected.hasEarlier}
      earlierState={earlierState}
      sending={sending}
      sendError={sendError}
      draft={draft}
      onDraftChange={setDraft}
      onSend={send}
      onPickFile={pickFile}
      onLoadEarlier={loadEarlier}
      onAction={act}
      previews={previews}
      renderLinkPreview={(message) => {
        const url = previewUrlOf(message.body)
        return url && <ChatLinkPreview messageId={message.id} url={url} />
      }}
    />
  )
}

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
      thread={data.selected ? <Thread key={data.selected.chat.id} selected={data.selected} viewerId={viewerId} listHref={listHref} readAt={data.readAt} /> : null}
    />
  )
}
