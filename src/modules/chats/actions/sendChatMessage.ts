'use server'

import { after } from 'next/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { chatErrorOf } from '../lib/chatErrors'
import { notifyChatMessage } from '../lib/notifyChatMessage'
import { storeLinkPreview } from '../lib/storeLinkPreview'
import type { ChatError } from '../types'
import { markChatRead } from './chatState'

/** the longest text of one message, in characters; the table's check says the same (`char_length(body) between 1 and 4000`) */
const MAX_BODY = 4000

/**
 * Stores one text message of the signed-in viewer (Task 1234): in a chat (`chatId`), or as the first message about a listing (`listingId`), which makes the chat with it in one
 * database call, because a chat with no message is not stored (owner, 2026-12-24); the answer then holds the chat's id. The body is trimmed and measured here, before the database
 * is reached, in characters as the table's check counts them (an emoji is one); the side, the closed or blocked state and the limits are the database's (policy and triggers), so
 * each refusal comes back as a `ChatError`. The row holds the chat, the viewer as sender, the kind and the body, and nothing else the caller sent. The viewer's own read row is then
 * touched; a failure of that step does not undo or fail the send. The card of a web address in the body is read after the answer (Task 1242): the send neither waits for it nor fails with it.
 * The other side is told by the bell, also after the answer (Task 1237).
 */
export async function sendChatMessage(input: { chatId?: string; listingId?: string; body: string }): Promise<{ messageId: string; chatId?: string } | { error: ChatError }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return { error: viewer.reason === 'unauthenticated' ? 'forbidden' : 'save_failed' }
  const fields = input as { chatId?: unknown; listingId?: unknown; body?: unknown } | null | undefined
  const raw = fields?.body
  // one of the two, never both: a chat that is there, or the listing of the chat to make
  const listingId = fields?.chatId === undefined ? fields?.listingId : undefined
  const target = fields?.listingId === undefined ? fields?.chatId : listingId
  if (!isUuid(target) || typeof raw !== 'string') return { error: 'validation' }
  const body = raw.trim()
  // more than 2 UTF-16 units for each of the 4000 allowed characters is over the limit whatever it holds, so only a text up to that is split into characters and counted
  if (body.length === 0 || body.length > 2 * MAX_BODY || Array.from(body).length > MAX_BODY) return { error: 'validation' }

  const db = await createClient()
  let chatId: string
  let messageId: string
  if (listingId === undefined) {
    chatId = target
    const sent = await db.from('chat_messages').insert({ chat_id: chatId, sender_id: viewer.userId, kind: 'text', body }).select('id').single()
    if (sent.error) return { error: chatErrorOf(sent.error) }
    messageId = (sent.data as { id: string }).id
  } else {
    const started = await db.rpc('chat_start_text', { p_listing_id: target, p_body: body })
    if (started.error) return { error: chatErrorOf(started.error) }
    const row = (started.data as { started_chat_id: string; started_message_id: string }[] | null)?.[0]
    if (!row) return { error: 'save_failed' }
    chatId = row.started_chat_id
    messageId = row.started_message_id
  }
  after(() => storeLinkPreview(messageId, viewer.userId, body))
  after(() => notifyChatMessage(messageId))

  const read = await markChatRead(chatId)
  if ('error' in read) console.error('[chat]', { outcome: 'read_state_failed' })
  return listingId === undefined ? { messageId } : { messageId, chatId }
}
