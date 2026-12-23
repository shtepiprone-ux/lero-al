'use server'

import { after } from 'next/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { chatErrorOf } from '../lib/chatErrors'
import { storeLinkPreview } from '../lib/storeLinkPreview'
import type { ChatError } from '../types'
import { markChatRead } from './chatState'

/** the longest text of one message, in characters; the table's check says the same (`char_length(body) between 1 and 4000`) */
const MAX_BODY = 4000

/**
 * Stores one text message of the signed-in viewer in a chat (Task 1234). The body is trimmed and measured here, before the database is reached, in characters as the table's check
 * counts them (an emoji is one); the side, the closed or blocked state and the limits are the database's (policy and triggers), so each refusal comes back as a `ChatError`.
 * The row holds the chat, the viewer as sender, the kind and the body, and nothing else the caller sent. The viewer's own read row is then touched; a failure of that step does not
 * undo or fail the send. The card of a web address in the body is read after the answer (Task 1242): the send neither waits for it nor fails with it.
 */
export async function sendChatMessage(input: { chatId: string; body: string }): Promise<{ messageId: string } | { error: ChatError }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return { error: viewer.reason === 'unauthenticated' ? 'forbidden' : 'save_failed' }
  const fields = input as { chatId?: unknown; body?: unknown } | null | undefined
  const chatId = fields?.chatId
  const raw = fields?.body
  if (!isUuid(chatId) || typeof raw !== 'string') return { error: 'validation' }
  const body = raw.trim()
  // more than 2 UTF-16 units for each of the 4000 allowed characters is over the limit whatever it holds, so only a text up to that is split into characters and counted
  if (body.length === 0 || body.length > 2 * MAX_BODY || Array.from(body).length > MAX_BODY) return { error: 'validation' }

  const db = await createClient()
  const sent = await db.from('chat_messages').insert({ chat_id: chatId, sender_id: viewer.userId, kind: 'text', body }).select('id').single()
  if (sent.error) return { error: chatErrorOf(sent.error) }
  const messageId = (sent.data as { id: string }).id
  after(() => storeLinkPreview(messageId, viewer.userId, body))

  const read = await markChatRead(chatId)
  if ('error' in read) console.error('[chat]', { outcome: 'read_state_failed' })
  return { messageId }
}
