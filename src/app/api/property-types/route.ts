import { getLocalizedPropertyTypes } from '@/modules/admin/lib/propertyTypes'
import { routing } from '@/i18n/routing'

export const revalidate = 3600  // 1 hour — synced with unstable_cache TTL

// Only a supported locale reaches the cached query (Task 923 Revision 7, S10): every distinct string would otherwise be a new cache key and a new database read.
const DEFAULT_LOCALE = 'sq'
const isSupportedLocale = (value: string | null): value is (typeof routing.locales)[number] => !!value && (routing.locales as readonly string[]).includes(value)

export async function GET(req: Request) {
  const requested = new URL(req.url).searchParams.get('locale')
  const locale = isSupportedLocale(requested) ? requested : DEFAULT_LOCALE
  let types: Awaited<ReturnType<typeof getLocalizedPropertyTypes>>
  try {
    types = await getLocalizedPropertyTypes(locale)
  } catch {
    // a failed read is never kept by a shared cache or the browser; usePropertyTypes shows its fallback list on a non-OK answer (Task 1166)
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
  return Response.json(types, {
    headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600' },
  })
}
