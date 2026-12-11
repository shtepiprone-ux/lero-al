import { getTranslations, getLocale } from 'next-intl/server'
import { createClient } from '@/lib/supabase/server'
import { createAnonClient } from '@/lib/supabase/anon'
import { isGuestRequest, readPublic } from '@/lib/cache/publicData'
import type { Location } from '@/types/database'
import { PopularLocationsView, type PopularLocationsViewLocation } from '@/modules/locations/components/PopularLocationsView'

/**
 * Popular Locations — Server Component (J.2 / Task 152).
 *
 * Fetches active featured locations (is_featured=true) server-side.
 * Returns null when no active rows — the entire section disappears cleanly
 * with no empty-state heading (Sprint 1 Task 101 pattern).
 *
 * Click target links to the listings page pre-filtered by location_id.
 * J.3 (Task 153) will finalize the canonical filter param.
 *
 * Task 1200: `guest` is the cached guest page (`src/app/[locale]/guest`), built for everyone: the cities come only from `readPublic`, filled by the anon client; the
 * request's cookies are never read (no `isGuestRequest()`, no session client). Revision 2 (R2-2): a failed read THROWS there, so ISR keeps the last good page instead of
 * keeping a page without the section for every guest for five minutes (`incremental-static-regeneration.md`); without `guest` it hides the section, as on `main`.
 */
export async function PopularLocations({ guest = false }: { guest?: boolean } = {}) {
  // Task 1157: a guest's featured cities come from Redis, filled by the anon client; otherwise (or on a failed read) the query of before
  const query = (client: Pick<Awaited<ReturnType<typeof createClient>>, 'from'>) => client
    .from('locations')
    .select('id, name_al, name_en, slug, type, parent_id, region_id, lat, lng, image_url, is_featured, display_order')
    .eq('is_featured', true)
    .eq('type', 'city')
    .order('display_order', { ascending: true })
    .order('name_al', { ascending: true })
    .limit(8)
  const cached = guest || (await isGuestRequest()) ? await readPublic('locations', 'popular', async () => {
    const { data, error } = await query(createAnonClient())
    if (guest && error) throw error
    return data
  }) : null
  const locations = cached ?? (guest ? null : (await query(await createClient())).data)

  if (!locations?.length) return null

  const [t, locale] = await Promise.all([
    getTranslations('home'),
    getLocale(),
  ])

  const viewLocations: PopularLocationsViewLocation[] = (locations as Location[]).map(loc => ({
    id: String(loc.id),
    name: locale === 'sq' ? loc.name_al : (loc.name_en ?? loc.name_al),
    href: `/${locale}/listings?location_id=${loc.id}`,
    imageUrl: loc.image_url,
  }))

  return <PopularLocationsView heading={t('popular_locations')} locations={viewLocations} />
}
