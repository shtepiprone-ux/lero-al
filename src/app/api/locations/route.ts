import { isGuestRequest, readPublic } from '@/lib/cache/publicData'
import { createAnonClient } from '@/lib/supabase/anon'
import { createClient } from '@/lib/supabase/server'
import { getSearchableLocations } from '@/modules/locations/lib/queries'

/**
 * Task 1182: the searchable locations of `useLocations`. A guest's list is kept in Redis by `readPublic` (Task 1157), filled on a miss by the cookie-less anon client; a
 * signed-in visitor's is read with their own session client and never cached. No answer is kept by a shared cache; a failed read answers a generic 503.
 */
export async function GET() {
  try {
    const locations = (await isGuestRequest())
      ? await readPublic('locations', 'searchable', () => getSearchableLocations(createAnonClient()))
      : await getSearchableLocations(await createClient())
    return Response.json(locations, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    // the error's name only: never its message, a row, a URL or a token
    console.error('[api/locations]', err instanceof Error ? err.name : typeof err)
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
