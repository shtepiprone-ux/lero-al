import type { Metadata, ResolvingMetadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { isAppLocale } from '@/i18n/uiLocale'
import { createClient } from '@/lib/supabase/server'
import { createAnonClient } from '@/lib/supabase/anon'
import { isGuestRequest, readPublic } from '@/lib/cache/publicData'
import { getUser } from '@/lib/auth/server'
import { ListingsPageFrame } from '@/modules/listings/components/ListingsPageFrame'
import { ListingsShell } from '@/modules/listings/components/ListingsShell'
import type { CardListingData } from '@/modules/listings/components/ListingCard'
import { LISTINGS_PER_PAGE } from '@/modules/listings/constants'
import { parseSearchParams, applyListingFilters, countActiveFilters } from '@/modules/listings/domain/filterEngine'
import { LISTING_SELECT } from '@/modules/listings/lib/listingSelect'
import { applyPublicVisibility } from '@/modules/listings/lib/visibility'
import { localeAlternates } from '@/lib/seo/alternates'

interface Props {
  params: Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export async function generateMetadata({ params }: Props, parent: ResolvingMetadata): Promise<Metadata> {
  const { locale } = await params
  const [t, tSeo] = await Promise.all([getTranslations({ locale, namespace: 'listing' }), getTranslations({ locale, namespace: 'seo' })])
  // Task 1036: its own description, and a canonical without the query string, so filtered and paged addresses consolidate to the catalogue
  // Task 1233: the layout's Open Graph with the catalogue's own address (`og:url`, that canonical)
  const alternates = localeAlternates(locale, '/listings')
  return {
    title: `${t('listings_page_title')} | Lero.al`,
    description: tSeo('listings_description'),
    alternates,
    openGraph: { ...(await parent).openGraph, url: alternates.canonical },
  }
}

async function readGuestRegionsCities() {
  if (!(await isGuestRequest())) return null
  return readPublic('locations', 'regions-cities', async () =>
    (await createAnonClient().from('locations').select('id, name_al, type').in('type', ['region', 'city']).order('name_al')).data)
}

export default async function ListingsPage({ params, searchParams }: Props) {
  const { locale } = await params
  if (!isAppLocale(locale)) notFound() // the redirect below is built from it
  const sp       = await searchParams
  const t        = await getTranslations({ locale, namespace: 'listing' })
  const tNav     = await getTranslations({ locale, namespace: 'nav' })
  const tc       = await getTranslations({ locale, namespace: 'common' })

  const filters = parseSearchParams(sp)
  const { tab, sort, page } = filters
  const from = (page - 1) * LISTINGS_PER_PAGE
  const to   = from + LISTINGS_PER_PAGE - 1

  const [authUser, supabase] = await Promise.all([
    getUser(),
    createClient(),
  ])

  let query = supabase
    .from('listings')
    .select(LISTING_SELECT, { count: 'exact' })

  if (tab === 'closed') {
    query = query.in('status', ['sold', 'rented'])
  } else {
    query = applyPublicVisibility(query)
  }

  query = applyListingFilters(query, filters)

  if (sort === 'price_asc')  query = query.order('price',     { ascending: true })
  else if (sort === 'price_desc') query = query.order('price', { ascending: false })
  else if (sort === 'area_desc')  query = query.order('area_gross', { ascending: false })
  else if (sort === 'area_asc')   query = query.order('area_gross', { ascending: true, nullsFirst: false })
  else if (tab === 'closed')      query = query.order('updated_at', { ascending: false })
  else {
    query = query.order('is_premium',  { ascending: false })
    query = query.order('created_at',  { ascending: false })
  }

  const [listingsResult, locationsResult, favsResult] = await Promise.all([
    query.range(from, to),
    // Task 1157: a guest's regions and cities come from Redis, filled by the anon client; otherwise (or on a failed read) the query of before
    readGuestRegionsCities().then(async (rows) => rows ? { data: rows } : await supabase.from('locations').select('id, name_al, type').in('type', ['region', 'city']).order('name_al')),
    authUser
      ? supabase.from('favorites').select('listing_id').eq('user_id', authUser.id)
      : Promise.resolve({ data: [] as { listing_id: string }[] }),
  ])

  const { data: listings, count, error } = listingsResult
  const { data: locations } = locationsResult
  const favoriteIds = (favsResult.data ?? []).map((f: { listing_id: string }) => f.listing_id)

  // A page past the last one (PGRST103, Task 1272) goes to the first page of the same search: the constant path with every other parameter kept
  if (error?.code === 'PGRST103' && page > 1) {
    const kept = new URLSearchParams()
    for (const [key, value] of Object.entries(sp)) {
      if (key === 'page' || value === undefined) continue
      for (const one of [value].flat()) kept.append(key, one)
    }
    const rest = kept.toString()
    redirect(`/${locale}/listings${rest ? `?${rest}` : ''}`)
  }

  if (error) {
    console.error('Failed to fetch listings', { error, searchParams: sp })
  }

  return (
    <ListingsPageFrame
      homeHref={`/${locale}`}
      homeLabel={tNav('home')}
      currentLabel={t('listings_page_title')}
      breadcrumbAriaLabel={tc('aria_breadcrumb')}
    >
      <ListingsShell
        listings={(listings ?? []) as unknown as CardListingData[]}
        total={count ?? 0}
        page={page}
        locations={locations ?? []}
        activeFiltersCount={countActiveFilters(filters)}
        tab={tab}
        favoriteIds={favoriteIds}
        now={new Date().toISOString()}
      />
    </ListingsPageFrame>
  )
}
