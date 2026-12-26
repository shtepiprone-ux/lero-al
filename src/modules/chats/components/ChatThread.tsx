'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useDocumentVisibility, useIsomorphicEffect } from '@mantine/hooks'
import { toast } from '@/lib/toast'
import { createClient } from '@/lib/supabase/client'
import { archiveChat, blockChat, markChatRead, markChatUnread, unarchiveChat, unblockChat } from '../actions/chatState'
// by its full path: Storybook resolves this specifier to a stub (`.storybook/main.ts`)
import { sendChatMessage } from '@/modules/chats/actions/sendChatMessage'
// by its full path, for the same reason
import { startArbitration, type ArbitrationError } from '@/modules/chats/actions/startArbitration'
import { useChatPreviews } from '../lib/useChatPreviews'
import { MESSAGES_PER_READ, earlierMessages, messageItemOf, type ChatMessageItem, type MessageRow } from '../lib/chatMessages'
import { dispatchChatsChanged, holdOpenChat } from '../lib/chatsChanged'
import { previewUrlOf } from '../lib/messageLinks'
import type { SelectedChat } from '../lib/messagesPage'
import { sendChatFile } from '../lib/sendChatFile'
import { ChatArbitrationView } from './ChatArbitrationView'
import { ChatLinkPreview } from './ChatLinkPreview'
import { ChatThreadView, type ChatMenuAction, type ChatSendError, type ChatThreadViewProps } from './ChatThreadView'
import { StartArbitrationDialogView } from './StartArbitrationDialogView'

/** the dialog that starts an arbitration (Task 1238): open or not, the typed reason, the send in flight and its refusal */
export interface ArbitrationForm {
  opened: boolean
  reason: string
  sending: boolean
  error: ArbitrationError | null
}

export const NO_ARBITRATION_FORM: ArbitrationForm = { opened: false, reason: '', sending: false, error: null }

const STATE_ACTIONS = {
  mark_unread: markChatUnread,
  archive: archiveChat,
  unarchive: unarchiveChat,
  block: blockChat,
  unblock: unblockChat,
} as const

export interface ChatThreadProps extends Pick<ChatThreadViewProps, 'inPane' | 'onBack' | 'onClose' | 'onListingClick'> {
  selected: SelectedChat
  viewerId: string
  readAt: string
  /** the chat's data must be read again: a send, a mark or a menu action changed it */
  onChanged: () => void
  /** the chat was marked unread and leaves the screen, else showing it would read it again at once */
  onLeave: () => void
  /** given for a draft, a listing with no chat yet: the first message or file makes the chat (`sendChatMessage`, the file route), and `onStarted` says which; a draft has no menu */
  startsFor?: string
  onStarted?: (chatId: string) => void
  /** the typed text, the send in flight and its refusal, when the caller keeps them over a remount of the thread; without them the thread keeps its own */
  draft?: string
  onDraftChange?: (draft: string) => void
  sending?: boolean
  onSendingChange?: (sending: boolean) => void
  sendError?: ChatSendError | null
  onSendErrorChange?: (error: ChatSendError | null) => void
  /** the arbitration dialog, when the caller keeps it over a remount of the thread; a change holds only what changed */
  arbitration?: ArbitrationForm
  onArbitrationChange?: (change: Partial<ArbitrationForm>) => void
}

/**
 * The open chat with its state and its calls (Task 1235), of the messages pages and of the chat panel of the listing page (Task 1236). It is mounted per chat (`key`), so the errors and the
 * earlier messages of one chat never reach the next. The newest messages come as a prop and follow each read of the caller (`onChanged`); the earlier ones the person asked for are kept here
 * and read through the browser client under row security.
 */
export function ChatThread({ selected, viewerId, readAt, onChanged, onLeave, startsFor, onStarted, inPane, onBack, onClose, onListingClick, draft: givenDraft, onDraftChange, sending: givenSending, onSendingChange, sendError: givenSendError, onSendErrorChange, arbitration: givenArbitration, onArbitrationChange }: ChatThreadProps) {
  const t = useTranslations('chats')
  const { chat, notice } = selected
  const [ownDraft, setOwnDraft] = useState('')
  const [ownSending, setOwnSending] = useState(false)
  const draft = givenDraft ?? ownDraft
  const setDraft = onDraftChange ?? setOwnDraft
  const sending = givenSending ?? ownSending
  const setSending = onSendingChange ?? setOwnSending
  const [ownSendError, setOwnSendError] = useState<ChatSendError | null>(null)
  // `null` is the caller's "no error", so only a missing prop means the thread keeps its own
  const sendError = givenSendError === undefined ? ownSendError : givenSendError
  const setSendError = onSendErrorChange ?? setOwnSendError
  const [ownArbitration, setOwnArbitration] = useState(NO_ARBITRATION_FORM)
  const arbitration = givenArbitration ?? ownArbitration
  const changeArbitration = onArbitrationChange ?? ((change: Partial<ArbitrationForm>) => setOwnArbitration((previous) => ({ ...previous, ...change })))
  const [earlier, setEarlier] = useState<ChatMessageItem[]>([])
  const [earlierMore, setEarlierMore] = useState<boolean | null>(null)
  const [earlierState, setEarlierState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const markedFor = useRef<string | null>(null)
  // the caller's latest callback, so a new function of each render does not run the mark below again
  const changedRef = useRef(onChanged)
  useIsomorphicEffect(() => {
    changedRef.current = onChanged
  }, [onChanged])

  // The newest messages are a window of a fixed size: what leaves it as newer ones arrive is kept with the earlier ones, so the thread never loses a message it showed.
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

  // A hidden tab shows nothing (a background tab, a minimized window, a locked screen): the chat left open there is neither read nor held, so what arrives is counted and announced
  // (owner, 2026-12-24). The hook only runs the two effects below again: it answers "visible" on the first render, so they read the document itself.
  const visibility = useDocumentVisibility()

  // The key of a mark is the time of the newest message the chat's row knows: it comes with `unread` from one query, while the messages are read after it and may already hold a newer one.
  // Opening an unread chat reads it (O1234-10: the dot goes when the chat is opened), and so does a message that arrives in it while it is shown; a mark "unread" made on another device
  // stays (owner, 2026-12-22). A failed mark leaves the dot and the next message tries again.
  const lastAt = chat.lastMessageAt
  useEffect(() => {
    if (document.visibilityState !== 'visible') return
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
        changedRef.current()
      } else failed()
    }, failed)
  }, [chat.id, chat.unread, lastAt, visibility])

  // While the chat is on the screen the header does not count its new messages; when it is left, or its tab is hidden, the count is asked again.
  useEffect(() => {
    // a draft is no chat yet: there is nothing to hold, and leaving it changes no count
    if (startsFor || document.visibilityState !== 'visible') return
    const release = holdOpenChat(chat.id)
    return () => {
      release()
      dispatchChatsChanged()
    }
  }, [chat.id, startsFor, visibility])

  async function send() {
    const body = draft.trim()
    if (body === '' || sending) return
    setSending(true)
    setSendError(null)
    try {
      const answer = await sendChatMessage(startsFor ? { listingId: startsFor, body } : { chatId: chat.id, body })
      if ('error' in answer) setSendError(answer.error)
      else {
        setDraft('')
        if (startsFor && answer.chatId) onStarted?.(answer.chatId)
        else onChanged()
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
    const answer = await sendChatFile(startsFor ? { listingId: startsFor } : chat.id, file)
    setSending(false)
    if ('error' in answer) setSendError(answer.error)
    else if (startsFor && answer.chatId) onStarted?.(answer.chatId)
    else onChanged()
  }

  async function sendArbitration() {
    const reason = arbitration.reason.trim()
    if (reason === '' || arbitration.sending) return
    changeArbitration({ sending: true, error: null })
    let error: ArbitrationError | null
    try {
      const answer = await startArbitration({ chatId: chat.id, reason })
      error = 'error' in answer ? answer.error : null
    } catch {
      error = 'save_failed'
    }
    changeArbitration(error ? { sending: false, error } : NO_ARBITRATION_FORM)
    // after a refusal too: the chat may already hold an arbitration the screen does not show
    onChanged()
  }

  async function act(action: ChatMenuAction) {
    // it asks for a reason first: the dialog makes the call
    if (action === 'start_arbitration') {
      changeArbitration({ opened: true, error: null })
      return
    }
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
    if (action === 'mark_unread') onLeave()
    else onChanged()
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
    <>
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
      onAction={startsFor ? undefined : act}
      arbitrationOpen={selected.arbitrations.some((item) => item.status !== 'done')}
      arbitrationSlot={selected.arbitrations.length > 0 ? <ChatArbitrationView chatId={chat.id} /> : undefined}
      arbitrations={selected.arbitrations}
      previews={previews}
      renderLinkPreview={(message) => {
        const url = previewUrlOf(message.body)
        return url && <ChatLinkPreview messageId={message.id} url={url} />
      }}
      inPane={inPane}
      onClose={onClose}
      onBack={onBack}
      onListingClick={onListingClick}
    />
    {!startsFor && (
      <StartArbitrationDialogView
        opened={arbitration.opened}
        reason={arbitration.reason}
        sending={arbitration.sending}
        error={arbitration.error}
        onReasonChange={(reason) => changeArbitration({ reason })}
        onSubmit={sendArbitration}
        onClose={() => changeArbitration({ opened: false, error: null })}
      />
    )}
    </>
  )
}
