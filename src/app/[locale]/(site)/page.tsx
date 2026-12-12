import { getTranslations, getLocale } from 'next-intl/server'
import { createClient } from '@/lib/supabase/server'
import { loadUserFavoriteListingIds } from '@/modules/listings/lib/loadUserFavoriteListingIds'
import { loadHomeListings } from '@/modules/listings/lib/homeListings'
import { localeAlternates } from '@/lib/seo/alternates'
import { HomeContent } from '../homeContent'

// Task 1036: only the alternates; the title and description stay the layout's
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  return { alternates: localeAlternates(locale, '') }
}

// Task 1200: the markup is `HomeContent` (`../homeContent.tsx`), shared with the cached guest home (`../guest/page.tsx`); this page keeps the session's reads.
export default async function HomePage() {
  const t = await getTranslations('home')
  const tl = await getTranslations('listing')
  const locale = await getLocale()

  const supabase = await createClient()
  const favoriteIds = await loadUserFavoriteListingIds(supabase)
  const { featured, latest } = await loadHomeListings(supabase)

  return <HomeContent t={t} tl={tl} locale={locale} featured={featured} latest={latest} favoriteIds={favoriteIds} guest={false} />
}
