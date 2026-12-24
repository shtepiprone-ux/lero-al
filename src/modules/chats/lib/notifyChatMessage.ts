import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'

/** a person who reads the chat within this time gets no bell entry */
const NOTICE_DELAY_MS = 15_000

/**
 * The notice of one stored chat message (Task 1237), run after the answer of its send. It waits, then asks `chat_message_notice`, which alone decides whether the other side of the chat
 * gets a bell entry: one, until they open the chat. No letter is sent (owner, 2026-12-24, O1237-2). The function is the service role's alone and takes the message id, so the caller names
 * no person. It never throws: the message is already stored, and a failure here changes nothing for its sender. Log lines carry the outcome and the database's error code only.
 */
export async function notifyChatMessage(messageId: string): Promise<void> {
  try {
    await new Promise((resolve) => setTimeout(resolve, NOTICE_DELAY_MS))
    const { error } = await createAdminClient().rpc('chat_message_notice', { p_message: messageId })
    if (error) console.error('[chat-notice]', { outcome: 'claim_failed', code: error.code })
  } catch {
    console.error('[chat-notice]', { outcome: 'notice_failed' })
  }
}
