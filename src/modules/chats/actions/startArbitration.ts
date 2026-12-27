'use server'

import { after } from 'next/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { chatErrorOf } from '../lib/chatErrors'
import { notifyArbitration } from '../lib/notifyArbitration'

/** the longest reason, in characters; the table's check says the same (`char_length(reason) between 1 and 2000`) */
const MAX_REASON = 2000

export type ArbitrationError = 'already_open' | 'rate_limited' | 'not_found' | 'forbidden' | 'validation' | 'save_failed'

/** the refusals of `chat_start_arbitration`: the unique index of one unfinished dispute, else what the chat calls answer; anything else is `save_failed`, and no database text is returned */
function arbitrationErrorOf(error: { code?: string | null; message?: string | null }): ArbitrationError {
  if (error.code === '23505') return 'already_open'
  const chat = chatErrorOf(error)
  return chat === 'not_found' || chat === 'rate_limited' || chat === 'forbidden' || chat === 'validation' ? chat : 'save_failed'
}

/**
 * Opens an arbitration of a chat for the signed-in side (Task 1238), with the person's own session: that they are a side, the limit and the one unfinished dispute a chat are the
 * database's. The reason is trimmed and measured here, in characters as the table's check counts them. The other side is told by the bell after the answer.
 */
export async function startArbitration(input: { chatId: string; reason: string }): Promise<{ ok: true } | { error: ArbitrationError }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return { error: viewer.reason === 'unauthenticated' ? 'forbidden' : 'save_failed' }
  const fields = input as { chatId?: unknown; reason?: unknown } | null | undefined
  const chatId = fields?.chatId
  const raw = fields?.reason
  if (!isUuid(chatId) || typeof raw !== 'string') return { error: 'validation' }
  const reason = raw.trim()
  // more than 2 UTF-16 units for each of the 2000 allowed characters is over the limit whatever it holds, so only a text up to that is split into characters and counted
  if (reason.length === 0 || reason.length > 2 * MAX_REASON || Array.from(reason).length > MAX_REASON) return { error: 'validation' }

  const db = await createClient()
  const { error } = await db.rpc('chat_start_arbitration', { p_chat: chatId, p_reason: reason })
  if (error) return { error: arbitrationErrorOf(error) }

  after(async () => {
    // the person's own session reads the chat: row security gives a side its title and both ids
    const chat = await db.from('chats').select('listing_title, owner_id, visitor_id').eq('id', chatId).maybeSingle()
    const row = chat.data as { listing_title: string; owner_id: string | null; visitor_id: string | null } | null
    if (chat.error || !row) {
      console.error('[arbitration]', { outcome: 'notice_read_failed' })
      return
    }
    const other = row.owner_id === viewer.userId ? row.visitor_id : row.owner_id
    await notifyArbitration({ chatId, listingTitle: row.listing_title, userIds: [other] }, 'started')
  })
  return { ok: true }
}
