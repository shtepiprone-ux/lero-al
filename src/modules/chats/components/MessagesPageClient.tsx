'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from '@/lib/toast'
import { createClient } from '@/lib/supabase/client'
import { archiveChat, blockChat, markChatRead, markChatUnread, unarchiveChat, unblockChat } from '../actions/chatState'
import { sendChatMessage } from '../actions/sendChatMessage'
import { useChatLive } from '../hooks/useChatLive'
import { MESSAGE_COLUMNS, MESSAGES_PER_READ, messageItemOf, type ChatMessageItem, type MessageRow } from '../lib/chatMessages'
import { dispatchChatsChanged } from '../lib/chatsChanged'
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
function Thread({ selected, viewerId, listHref }: { selected: SelectedChat; viewerId: string; listHref: string }) {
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

  const newestId = selected.messages.length > 0 ? selected.messages[selected.messages.length - 1].id : null
  const messages = useMemo(() => {
    const known = new Set(selected.messages.map((message) => message.id))
    return [...earlier.filter((message) => !known.has(message.id)), ...selected.messages]
  }, [earlier, selected.messages])

  // Opening an unread chat reads it (O1234-10: the dot goes when the chat is opened), once for each newest message; a failed mark leaves the dot and the next newest message tries again.
  useEffect(() => {
    if (!chat.unread) return
    const key = `${chat.id}:${newestId}`
    if (markedFor.current === key) return
    markedFor.current = key
    const forget = () => { if (markedFor.current === key) markedFor.current = null }
    markChatRead(chat.id).then((answer) => {
      if ('ok' in answer) {
        dispatchChatsChanged()
        router.refresh()
      } else forget()
    }, forget)
  }, [chat.id, chat.unread, newestId, router])

  // A message of the other side comes into the open chat at once (S7): the page's data is read again.
  useChatLive(chat.id, () => router.refresh())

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
      const { data, error } = await createClient()
        .from('chat_messages')
        .select(MESSAGE_COLUMNS)
        .eq('chat_id', chat.id)
        .lt('created_at', oldest.createdAt)
        .order('created_at', { ascending: false })
        .limit(MESSAGES_PER_READ + 1)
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
      messages={messages}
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
      renderLinkPreview={(message) => {
        const url = previewUrlOf(message.body)
        return url && <ChatLinkPreview messageId={message.id} url={url} />
      }}
    />
  )
}

/** The client of `/<locale>/messages` and `/<locale>/messages/archive` (Task 1235): hands the server's data to the page view and builds the open chat's pane. */
export function MessagesPageClient({ box, locale, viewerId, data }: { box: 'active' | 'archive'; locale: string; viewerId: string; data: MessagesPageData }) {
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
      selectedId={data.selected?.chat.id ?? null}
      thread={data.selected ? <Thread key={data.selected.chat.id} selected={data.selected} viewerId={viewerId} listHref={listHref} /> : null}
    />
  )
}
