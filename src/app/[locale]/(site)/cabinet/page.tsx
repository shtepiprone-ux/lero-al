import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { isAppLocale } from '@/i18n/uiLocale'
import { createClient } from '@/lib/supabase/server'
import { getUser } from '@/lib/auth/server'
import { CabinetShell } from '@/modules/cabinet/components/CabinetShell'
import type { CardListingData } from '@/modules/listings/components/ListingCard'
import { RecentlyViewedSection } from '@/modules/listings/components/RecentlyViewedSection'
import {
  buildCabinetListingsQuery,
  CABINET_LISTING_SELECT,
  VALID_VISIBILITY_GROUPS,
  type ListingVisibilityGroup,
  type ListingAttributeFilter,
} from '@/modules/cabinet/lib/queries'

interface Props {
  params:       Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export async function generateMetadata({ params }: Props) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'cabinet' })
  return { title: `${t('title')} | Lero.al` }
}

export default async function CabinetPage({ params, searchParams }: Props) {
  const { locale } = await params
  if (!isAppLocale(locale)) notFound()   // every redirect below is built from it
  const sp = await searchParams

  const tab = (typeof sp.tab === 'string' ? sp.tab : null) ?? 'profile'

  // Visibility group — from ?filter= URL param
  const rawFilter = typeof sp.filter === 'string' ? sp.filter : 'ALL'
  const visibility: ListingVisibilityGroup =
    (VALID_VISIBILITY_GROUPS as readonly string[]).includes(rawFilter)
      ? (rawFilter as ListingVisibilityGroup)
      : 'ALL'

  // Attribute filter — from ?premium=1 URL param (independent of visibility)
  const isPremium = sp.premium === '1'
  const attribute: ListingAttributeFilter | undefined = isPremium ? 'PREMIUM' : undefined

  const authUser = await getUser()
  if (!authUser) redirect(`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/cabinet`)}&session=lost`)

  const supabase = await createClient()

  const baseListingsQuery = supabase
    .from('listings')
    .select(CABINET_LISTING_SELECT)
    .eq('user_id', authUser.id)
    .order('created_at', { ascending: false })

  const [
    { data: profile },
    { data: listings },
    { data: savedSearches },
    { data: cities },
    { data: regions },
    { data: contactEvents },
  ] = await Promise.all([
    supabase.from('users').select('*').eq('id', authUser.id).single(),
    buildCabinetListingsQuery(baseListingsQuery, visibility, attribute),
    supabase.from('saved_searches').select('*').eq('user_id', authUser.id).order('created_at', { ascending: false }),
    supabase.from('locations').select('id, name_al, region_id').in('type', ['city', 'village']).order('name_al'),
    supabase.from('locations').select('id, name_al').eq('type', 'region').order('name_al'),
    // MVP analytics: per-listing contact-event counts for this owner (RLS enforces owner-only)
    supabase
      .from('listing_contact_events')
      .select('listing_id')
      .eq('listing_owner_id', authUser.id)
      .eq('is_owner_click', false),
  ])

  // Aggregate contact counts by listing_id (server-side, no new DB objects needed for MVP)
  const contactCountMap: Record<string, number> = {}
  for (const e of contactEvents ?? []) {
    contactCountMap[e.listing_id] = (contactCountMap[e.listing_id] ?? 0) + 1
  }

  return (
    <CabinetShell
      profile={profile}
      listings={(listings ?? []) as CardListingData[]}
      savedSearches={savedSearches ?? []}
      initialTab={tab}
      initialFilter={visibility}
      initialPremium={isPremium}
      locale={locale}
      cities={cities ?? []}
      regions={regions ?? []}
      userId={authUser.id}
      email={authUser.email ?? null}
      profileRecentlyViewed={<RecentlyViewedSection limit={25} showEmptyState showClear />}
      contactCountMap={contactCountMap}
      now={new Date().toISOString()}
    />
  )
}
