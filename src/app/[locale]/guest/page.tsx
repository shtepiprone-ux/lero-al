import type { Metadata, ResolvingMetadata } from 'next'
import { getTranslations, setRequestLocale } from 'next-intl/server'
import { loadGuestHomeListings } from '@/modules/listings/lib/homeListings'
import { localeAlternates } from '@/lib/seo/alternates'
import { HomeContent } from '../homeContent'

// Task 1200: a guest's home, built once per address and kept by ISR for five minutes (or until a writer's `expirePublic` revalidates it). The proxy rewrites a guest's
// `/<locale>` here and answers this path itself with a 404. Nothing here may read the request: no `cookies()`, `headers()`, session client or `resolveSession()`; the
// rows come from the public cache through the anon client, and the five minutes bound how long a listing may outlive its `expires_at` (O1200-2).
export const revalidate = 300

// an empty list: no path is built at deploy time, each `/<locale>/guest` is built on its first request and then revalidated (`generate-static-params.md`)
export async function generateStaticParams(): Promise<{ locale: string }[]> {
  return []
}

// the title and description are the layout's; the canonical and the alternates are the home page's, never `/guest`. Task 1233: the Open Graph is the layout's with the home page's own
// address (`og:url`, its canonical), as `(site)/page.tsx` gives it
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }, parent: ResolvingMetadata): Promise<Metadata> {
  const { locale } = await params
  const alternates = localeAlternates(locale, '')
  return { alternates, openGraph: { ...(await parent).openGraph, url: alternates.canonical } }
}

export default async function GuestHomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations('home')
  const tl = await getTranslations('listing')

  const { featured, latest } = await loadGuestHomeListings()

  return <HomeContent t={t} tl={tl} locale={locale} featured={featured} latest={latest} favoriteIds={new Set<string>()} guest />
}
