import 'server-only'

import { cookies } from 'next/headers'
import { isUuid } from '@/lib/security/inputs'
import { RECENTLY_VIEWED_CAP, RECENTLY_VIEWED_COOKIE } from './recentlyViewedConstants'

/**
 * Puts a listing first in the guest's `rv_listings` cookie (listing ids only, no duplicates, capped). Called by the Server Action `recordListingView` and by the view route
 * (`src/app/api/listings/[slug]/view/route.ts`); the caller has checked the id. It is no Server Action itself: a file with 'use server' would make it one more public entry point.
 */
export async function rememberGuestView(listingId: string): Promise<void> {
  const cookieStore = await cookies()
  const raw = cookieStore.get(RECENTLY_VIEWED_COOKIE)?.value ?? '[]'

  let ids: string[] = []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) ids = parsed.filter(isUuid)
  } catch {
    ids = []
  }

  // Move to front, dedupe, cap
  ids = [listingId, ...ids.filter(id => id !== listingId)].slice(0, RECENTLY_VIEWED_CAP)

  cookieStore.set(RECENTLY_VIEWED_COOKIE, JSON.stringify(ids), {
    maxAge: 30 * 24 * 60 * 60, // 30 days
    path: '/',
    sameSite: 'lax',
    httpOnly: false, // server reads via request cookies; client may update directly in G.2
  })
}
