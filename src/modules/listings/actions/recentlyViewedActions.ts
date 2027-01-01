'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { routing } from '@/i18n/routing'
import { isUuid } from '@/lib/security/inputs'
import { RECENTLY_VIEWED_COOKIE } from '../lib/recentlyViewedConstants'
import { rememberGuestView } from '../lib/rememberGuestView'

/**
 * Record a listing view for the current visitor.
 *
 * Auth users  → atomic upsert + prune via `record_recently_viewed` RPC
 *              (deduped by listing_id; oldest entries beyond cap removed).
 * Guest users → cookie `rv_listings` (non-HttpOnly JSON array of listing UUIDs;
 *              same 25-cap + front-of-list dedupe semantics).
 *
 * Idempotent: rapid double-calls produce no duplicate rows / cookie entries.
 * No PII is logged; listing content is never written.
 */
export async function recordListingView(listingId: string): Promise<void> {
  // Only a real listing id is recorded (Task 923 Revision 7): it is written into a cookie and later used in a query, and a visitor can send anything.
  if (!isUuid(listingId)) return
  // A person whose account has no access (Task 923 R44) is a guest here: the cookie path touches nothing private.
  const viewer = await requireViewer()
  const user = viewer.ok ? { id: viewer.userId } : null

  if (user) {
    const supabase = await createClient()
    const { error } = await supabase.rpc('record_recently_viewed', {
      p_listing_id: listingId,
    })
    if (error) {
      console.error('[RecentlyViewed] rpc failed', { listingId })
    }
  } else {
    await rememberGuestView(listingId)
  }
}

/**
 * Clear the current visitor's entire recently-viewed history.
 *
 * Auth users  → DELETE all rows in `recently_viewed` (RLS scopes to calling user).
 * Guest users → reset `rv_listings` cookie to an empty array.
 *
 * Revalidates the cabinet page so `RecentlyViewedSection` re-fetches on next render.
 */
export async function clearRecentlyViewed(): Promise<void> {
  const viewer = await requireViewer()
  const user = viewer.ok ? { id: viewer.userId } : null

  if (user) {
    const supabase = await createClient()
    const { error } = await supabase
      .from('recently_viewed')
      .delete()
      .eq('user_id', user.id)
    if (error) {
      console.error('[RecentlyViewed] clear failed', { userId: user.id })
      throw new Error('clear_failed')
    }
    for (const locale of routing.locales) {
      revalidatePath(`/${locale}/cabinet`, 'page')
    }
  } else {
    const cookieStore = await cookies()
    cookieStore.set(RECENTLY_VIEWED_COOKIE, '[]', {
      maxAge: 30 * 24 * 60 * 60,
      path: '/',
      sameSite: 'lax',
      httpOnly: false,
    })
  }
}
