import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { readLinkPreview } from './linkPreview'
import { previewUrlOf } from './messageLinks'

/** how many pages one person makes the server open in a day; the count also holds what one person's pictures take in the database */
const LIMIT = { bucket: 'chat-link-preview-day', window_seconds: 86400, max_hits: 100 }
/** the longest picture the table takes, in bytes (the check of `chat_link_previews.image`; a `data:` address is ASCII, so its length is its bytes) */
const MAX_IMAGE = 400_000

function failed(outcome: 'limiter_failed' | 'store_failed' | 'preview_failed'): void {
  console.error('[chat-link-preview]', { outcome })
}

/**
 * The card of the first web address of one stored message (Task 1242): read once, when the message is sent, and kept in `chat_link_previews`, so a view of the chat asks no other site for
 * anything and the owner of that site learns nothing about who read the message. A body without an address the server may open does nothing. A sender over the limit, or a limiter that
 * cannot answer, opens nothing: an empty row says the card will not come. The row is written with the service role, because no session may write it; the caller has already stored the message
 * under the sender's own session. It never throws, and its log lines carry the outcome code only: never an address, a text or an id.
 */
export async function storeLinkPreview(messageId: string, senderId: string, body: string): Promise<void> {
  try {
    const url = previewUrlOf(body)
    if (!url) return
    const admin = createAdminClient()
    const limit = await admin.rpc('consume_rate_limit', { ...LIMIT, subject: senderId })
    if (limit.error) failed('limiter_failed')
    const preview = !limit.error && limit.data === true ? await readLinkPreview(url) : null
    const stored = await admin.from('chat_link_previews').insert({
      message_id: messageId,
      title: preview?.title ?? null,
      description: preview?.description ?? null,
      image: preview?.image && preview.image.length <= MAX_IMAGE ? preview.image : null,
    })
    if (stored.error) failed('store_failed')
  } catch {
    failed('preview_failed')
  }
}
