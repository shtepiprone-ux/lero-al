import { cookies } from 'next/headers'
import { getUser } from '@/lib/auth/server'
import { RECENTLY_VIEWED_COOKIE } from '../lib/recentlyViewedConstants'
import { getRecentlyViewedForUser, getRecentlyViewedForGuest } from '../lib/recentlyViewedQueries'
import { ClearRecentlyViewedButton } from './ClearRecentlyViewedButton'
import { RecentlyViewedGrid } from './RecentlyViewedGrid'

interface Props {
  /** Exclude this listing (listing detail page — excludes current listing). */
  currentListingId?: string
  limit?: number
  /** Show empty-state message when no items (profile context). */
  showEmptyState?: boolean
  /** Render the "Clear history" button — profile only, never on listing detail. */
  showClear?: boolean
  /**
   * Task 1201: the section of the cached guest listing page, built once for every guest (ISR). It reads neither the session nor the `rv_listings` cookie: the list is `[]`, the answer of
   * `main` for a request without the cookie. The proxy never sends a request that carries the cookie (or a session) to that page.
   */
  guest?: boolean
}

/**
 * Server Component — data-fetching shell for the recently-viewed section.
 *
 * Auth users: queries `recently_viewed` table (RLS-scoped).
 * Guests:     reads the `rv_listings` cookie set by RecentlyViewedTracker.
 *
 * All rendering is delegated to RecentlyViewedGrid (client, no server-action deps)
 * so the layout component can be covered by Storybook stories.
 */
export async function RecentlyViewedSection({
  currentListingId,
  limit = 12,
  showEmptyState = false,
  showClear = false,
  guest = false,
}: Props) {
  const user = guest ? null : await getUser()
  let listings: Awaited<ReturnType<typeof getRecentlyViewedForUser>> = []

  if (guest) {
    listings = []
  } else if (user) {
    listings = await getRecentlyViewedForUser({ excludeId: currentListingId, limit })
  } else {
    const cookieStore = await cookies()
    const raw = cookieStore.get(RECENTLY_VIEWED_COOKIE)?.value ?? '[]'
    let ids: string[] = []
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string')
    } catch {
      ids = []
    }
    listings = await getRecentlyViewedForGuest(ids, { excludeId: currentListingId, limit })
  }

  return (
    <div data-testid="recently-viewed-section">
      <RecentlyViewedGrid
        listings={listings}
        showEmptyState={showEmptyState}
        // Explicit key: the View drops this slot into Mantine `Group`, whose `Children.toArray` marks an
        // unkeyed element that arrived from a Server Component as an unkeyed list child (dev warning).
        clearSlot={showClear ? <ClearRecentlyViewedButton key="clear-recently-viewed" /> : undefined}
      />
    </div>
  )
}
