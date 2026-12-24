'use server'

import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { chatErrorOf } from '../lib/chatErrors'
import { isClosedForChat } from '../lib/chatNotice'
import type { ChatError } from '../types'

/** the listing of a chat that has no message yet: what the panel's draft shows of it */
export interface DraftListing {
  title: string
  slug: string | null
  status: string
}

/**
 * Opens the signed-in viewer's chat of one listing (O1234-1: one chat for each listing and visitor): the id of the chat that is there, or, with none yet, the listing for a draft.
 * Nothing is written: a chat with no message is not stored (owner, 2026-12-24), so the chat is made with its first message (`sendChatMessage`, the file route).
 * Every server action is a public POST endpoint, so the session and the id are checked here. The listing is read under the viewer's own session, and what is refused here
 * (not readable, closed, the viewer's own) the database refuses again when the first message makes the chat, and it takes an active listing only.
 */
export async function openChat(input: { listingId: string }): Promise<{ chatId: string } | { listing: DraftListing } | { error: ChatError }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return { error: viewer.reason === 'unauthenticated' ? 'forbidden' : 'save_failed' }
  const listingId = (input as { listingId?: unknown } | null | undefined)?.listingId
  if (!isUuid(listingId)) return { error: 'validation' }

  const db = await createClient()
  const found = await db.from('chats').select('id').eq('listing_id', listingId).eq('visitor_id', viewer.userId).maybeSingle()
  if (found.error) return { error: chatErrorOf(found.error) }
  if (found.data) return { chatId: (found.data as { id: string }).id }

  const read = await db.from('listings').select('user_id, title, slug, status').eq('id', listingId).maybeSingle()
  if (read.error) return { error: chatErrorOf(read.error) }
  const listing = read.data as (DraftListing & { user_id: string }) | null
  if (!listing) return { error: 'not_found' }
  if (isClosedForChat(listing.status)) return { error: 'listing_closed' }
  if (listing.user_id === viewer.userId) return { error: 'own_listing' }
  return { listing: { title: listing.title, slug: listing.slug, status: listing.status } }
}
