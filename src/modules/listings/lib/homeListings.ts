import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAnonClient } from '@/lib/supabase/anon'
import { isGuestRequest, readPublic } from '@/lib/cache/publicData'
import type { CardListingData } from '@/modules/listings/components/ListingCard'
import { LISTING_SELECT } from './listingSelect'
import { applyPublicVisibility, isListingPubliclyVisible } from './visibility'

/**
 * Task 1180: the home page's featured and latest cards are read on the server. A guest's two lists are kept in Redis by `readPublic` (Task 1157), filled on a miss by the
 * cookie-less anon client, and every kept row is checked again by `isListingPubliclyVisible` (an expiry may pass within the hour); a signed-in visitor's lists are read
 * with their own session client and never cached. A list whose read fails is empty, so only its rail shows its empty state.
 */

type ListingsClient = Pick<SupabaseClient, 'from'>
type HomeList = 'featured' | 'latest'

/** the card columns, plus the expiry the cached rows are judged by */
const SELECT = `${LISTING_SELECT}, expires_at`

/** six premium public listings, newest first */
export async function featuredQuery(client: ListingsClient): Promise<CardListingData[]> {
  const { data, error } = await applyPublicVisibility(
    client
      .from('listings')
      .select(SELECT),
  )
    .eq('is_premium', true)
    .order('created_at', { ascending: false })
    .limit(6)

  if (error) throw error
  return (data ?? []) as unknown as CardListingData[]
}

/** eight public listings, premium first, then newest */
export async function latestQuery(client: ListingsClient): Promise<CardListingData[]> {
  const { data, error } = await applyPublicVisibility(
    client
      .from('listings')
      .select(SELECT),
  )
    .order('is_premium', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(8)

  if (error) throw error
  return (data ?? []) as unknown as CardListingData[]
}

const QUERIES: Record<HomeList, (client: ListingsClient) => Promise<CardListingData[]>> = { featured: featuredQuery, latest: latestQuery }

/** a guest's list: from the public cache, filled by the anon client, every row checked again; a failed read throws */
async function readGuestList(list: HomeList): Promise<CardListingData[]> {
  const rows = await readPublic('listings', `home:${list}`, () => QUERIES[list](createAnonClient()))
  return (rows ?? []).filter((l) => isListingPubliclyVisible({ status: l.status, expires_at: l.expires_at ?? null }).visible)
}

async function loadList(list: HomeList, guest: boolean, session?: ListingsClient): Promise<CardListingData[]> {
  try {
    if (!guest) return await QUERIES[list](session as ListingsClient)
    return await readGuestList(list)
  } catch (err) {
    // the list and the error's name only: never a row, a URL or a token
    console.error('[homeListings]', list, err instanceof Error ? err.name : typeof err)
    return []
  }
}

/** both rails' lists for this request: a guest's from the public cache, a signed-in visitor's from `session` */
export async function loadHomeListings(session: ListingsClient): Promise<{ featured: CardListingData[]; latest: CardListingData[] }> {
  const guest = await isGuestRequest()
  const [featured, latest] = await Promise.all([loadList('featured', guest, session), loadList('latest', guest, session)])
  return { featured, latest }
}

/**
 * Task 1200: both rails' lists for the cached guest page (`src/app/[locale]/guest`), which is built for everyone and reads nothing of the request: always the guest's
 * path of `loadList` (`readPublic`, filled by the anon client, every row checked again by `isListingPubliclyVisible`), never `isGuestRequest()` and no session client.
 * Revision 2 (R2-2): a failed read THROWS here, unlike `loadHomeListings`: ISR keeps the last good page when a revalidation throws ("the last successfully generated data will
 * continue to be served", `incremental-static-regeneration.md`), whereas an empty rail would be kept for every guest for five minutes.
 */
export async function loadGuestHomeListings(): Promise<{ featured: CardListingData[]; latest: CardListingData[] }> {
  const [featured, latest] = await Promise.all([readGuestList('featured'), readGuestList('latest')])
  return { featured, latest }
}
