'use server'

import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { chatErrorOf } from '../lib/chatErrors'
import type { ChatError } from '../types'

/** the viewer's chat of one listing, or null; a failed read is the error */
async function findChat(db: Awaited<ReturnType<typeof createClient>>, listingId: string, userId: string): Promise<{ id: string | null; error: ChatError | null }> {
  const found = await db.from('chats').select('id').eq('listing_id', listingId).eq('visitor_id', userId).maybeSingle()
  if (found.error) return { id: null, error: chatErrorOf(found.error) }
  return { id: (found.data as { id: string } | null)?.id ?? null, error: null }
}

/**
 * Opens the signed-in viewer's chat of one listing, or returns the one that is there (O1234-1: one chat for each listing and visitor). Every server action is a public POST
 * endpoint, so the session and the id are checked here; every other rule (the listing is active, it is not the viewer's own, the limit of chats) is the database's: the chat row
 * holds only the listing and the viewer, and the owner and the title are set by its trigger. The request runs under the viewer's own session, never the service role.
 * Two parallel calls end with one chat: the loser of the unique key reads the winner's row back.
 */
export async function openChat(input: { listingId: string }): Promise<{ chatId: string } | { error: ChatError }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return { error: viewer.reason === 'unauthenticated' ? 'forbidden' : 'save_failed' }
  const listingId = (input as { listingId?: unknown } | null | undefined)?.listingId
  if (!isUuid(listingId)) return { error: 'validation' }

  const db = await createClient()
  const existing = await findChat(db, listingId, viewer.userId)
  if (existing.error) return { error: existing.error }
  if (existing.id) return { chatId: existing.id }

  const made = await db.from('chats').insert({ listing_id: listingId, visitor_id: viewer.userId }).select('id').single()
  if (!made.error) return { chatId: (made.data as { id: string }).id }
  if (made.error.code === '23505') {
    const winner = await findChat(db, listingId, viewer.userId)
    if (winner.id) return { chatId: winner.id }
  }
  return { error: chatErrorOf(made.error) }
}
