import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { formatDistanceToNow } from 'date-fns'
import { enUS, it, uk, sq } from 'date-fns/locale'
import type { Locale } from 'date-fns'
import { createClient } from '@/lib/supabase/server'
import { createAnonClient } from '@/lib/supabase/anon'
import { isGuestRequest, readPublic } from '@/lib/cache/publicData'
import { isListingOpenableByAddress } from '@/modules/listings/lib/visibility'
import { getUser } from '@/lib/auth/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { getArchivedNoindexDays, getSetting } from '@/modules/admin/lib/settings'
import { formatPrice, formatCount } from '@/lib/formatters'
import { getDetailFeatures, getDetailAttributes } from '@/modules/listings/domain/presentationEngine'
import { isListingClosed } from '@/modules/listings/domain'
import type { ListingStatus } from '@/types/database'
import { buildGalleryMainPreloadAttrs } from '@/lib/imageDelivery'
import { getExchangeRates } from '@/lib/getExchangeRateServer'
import { convertPrice } from '@/lib/getExchangeRate'
import type { PreferredCurrency } from '@/types/database'
import { isListingNew } from '@/modules/listings/lib/isListingNew'
import type { PublicUserProfile } from '@/types/database'
import { ListingDetailView } from '@/modules/listings/components/ListingDetailView'
import { ListingAccessRestrictedView } from '@/modules/listings/components/ListingAccessRestrictedView'
import { getListingAccessState } from '@/modules/listings/lib/listingAccessState'
import { isListingIndexable } from '@/modules/listings/lib/indexing'
import { localeAlternates } from '@/lib/seo/alternates'
import { isTrustedImageUrl } from '@/lib/uploads/imageUrl'
import { OG_LOCALE, siteOgImageTag } from './siteMetadata'

// Task 1201: the body of the listing page, shared by two route files: `(site)/listings/[slug]/page.tsx` (every request, `guest` false: the code of `main`) and
// `guest/listings/[slug]/page.tsx` (the page a guest gets from the ISR cache, `guest` true; as `homeContent.tsx` is shared by the two homes). With `guest` the page reads nothing of the
// request: no cookie, no header, no session client, no `getUser()`, no `requireViewer()`, no `isGuestRequest()`; its rows come from the public cache through the anon client and
// every failed read throws, so ISR keeps the last good page and not a real listing's 404 for five minutes (`incremental-static-regeneration.md:467`).

// ── Date-fns locale map (mirrors RelativeTime.tsx — server-side only) ─────────
const DATE_LOCALE_MAP: Record<string, Locale> = { sq, en: enUS, uk, it }

// generateMetadata and ListingPage intentionally use SEPARATE Supabase queries.
//
// React's cache() is documented to work between generateMetadata and the page
// component, but in Next.js App Router the two functions run in different
// rendering phases with separate React roots. In practice the cache does not
// persist across these phases, so wrapping the heavy JOIN query in cache() only
// makes both phases run the heavy query — doubling server latency.
//
// The correct approach is:
//   - generateMetadata → lightweight SELECT (4 columns, no JOINs) → fast
//   - ListingPage      → full SELECT (*, 3 JOINs) in parallel with getUser()
//
// This keeps metadata fast and avoids any cross-phase coupling.

// What any visitor may open (Task 923 R100, R73 (b)): active, sold and rented listings. A listing in any other status is opened only by its owner and by staff, and the page asks
// for those statuses separately, after that decision (see ListingPage); the database's read policy (hardening v8a) says the same. Anyone else gets the restricted page (R103).
const PUBLIC_LISTING_STATUSES = ['active', 'sold', 'rented']
const NON_PUBLIC_LISTING_STATUSES = ['inactive', 'archived', 'pending', 'expired']
const LISTING_PAGE_SELECT = `*, location:locations(id, name_al, slug, type), images:listing_images(url, is_cover, "order")`

// Task 1157: a guest's metadata and page read the listing from Redis, filled by the anon client (a guest's row-level security view). A row is served only while it may
// still be opened by its address (an expiry passed within the hour hides it); anything else (a signed-in request, no Redis, no row, a row no longer open) reads as before.
const LISTING_META_GUEST_SELECT = `
  title, description, status, expires_at, updated_at, price, currency, listing_type, property_type, rooms, area_gross, area_net,
  location:locations(name_al, name_en),
  images:listing_images(url, is_cover, "order")
`

async function readGuestListing<T extends { status: ListingStatus; expires_at: string | null }>(id: string, read: () => Promise<T | null>): Promise<T | null> {
  if (!(await isGuestRequest())) return null
  const row = await readPublic('listings', id, read)
  return row && isListingOpenableByAddress(row) ? row : null
}

// Task 1201: the row of the cached guest page. `read` is the same anon read as the one of `readGuestListing` (the public statuses only, so a hidden row is never returned whatever the
// policy says) and throws on the database's `error` (the code only, never an absent row: an absent row is a real listing's 404 kept for every guest); it runs through the same Redis
// entry, and the kept row is used while `isListingOpenableByAddress` holds, else `read` runs again uncached. `readPublic` answers `null` only when its loader ran and found nothing, so
// nothing is read twice for a missing address.
async function readGuestPageRow<T extends { status: ListingStatus; expires_at: string | null }>(id: string, read: () => Promise<T | null>): Promise<T | null> {
  const kept = await readPublic('listings', id, read)
  if (!kept) return null
  return isListingOpenableByAddress(kept) ? kept : read()
}

const listingReadFailed = (error: { code?: string }) => new Error(`listing read failed: ${error.code ?? 'unknown'}`)

/** Strip HTML tags and collapse whitespace for safe metadata text. */
function safeText(raw: string | null | undefined, maxLen: number): string {
  if (!raw) return ''
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

export async function listingMetadata(slug: string, locale: string, guest: boolean) {
  // Task 1035: a synthetic test listing is never indexed, whatever its status: the bare title, `noindex, nofollow`, and no database read (robots.txt does not block it, so a crawler can read this)
  if (!isListingIndexable({ slug })) return { title: 'Lero.al', robots: { index: false, follow: false } }
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://lero.al'

  // a guest page never queries with a session: its row, and its settings, are read strictly (a failure throws)
  const supabase = guest ? createAnonClient() : await createClient()
  const [{ data }, fallbackOgImage] = await Promise.all([
    guest
      ? readGuestPageRow(`meta:${slug}`, async () => {
        const { data, error } = await createAnonClient().from('listings').select(LISTING_META_GUEST_SELECT).eq('slug', slug).in('status', PUBLIC_LISTING_STATUSES).maybeSingle()
        if (error) throw listingReadFailed(error)
        return data
      }).then((row) => ({ data: row }))
      : readGuestListing(`meta:${slug}`, async () => (await createAnonClient().from('listings').select(LISTING_META_GUEST_SELECT).eq('slug', slug).in('status', PUBLIC_LISTING_STATUSES).maybeSingle()).data)
      .then(async (row) => row ? { data: row } : await supabase
      .from('listings')
      .select(`
        title, description, status, updated_at, price, currency, listing_type, property_type, rooms, area_gross, area_net,
        location:locations(name_al, name_en),
        images:listing_images(url, is_cover, "order")
      `)
      .eq('slug', slug)
      .single()),
    getSetting('og_image', `${siteUrl}/og-default.png`, guest),
  ])

  // The session reads no row: a visitor on the address of a hidden listing gets the restricted page (R103), which carries the bare title and noindex like every non-public status
  if (!data) {
    return (await getListingAccessState(slug, guest)) === 'hidden' ? { title: 'Lero.al', robots: { index: false, follow: true } } : {}
  }

  // Only the public statuses (active, sold, rented) get full OG metadata; every other status gets the bare title and is kept out of the index
  if (!PUBLIC_LISTING_STATUSES.includes(data.status)) return { title: 'Lero.al', robots: { index: false, follow: true } }

  // robots noindex for sold and rented listings once `archived_noindex_days` have passed since their last update, and for those only (an active listing stays indexed)
  let robots: { index: boolean; follow: boolean } | undefined
  if (isListingClosed(data.status as ListingStatus)) {
    const noindexDays = await getArchivedNoindexDays(guest)
    const daysSince = Math.floor((Date.now() - new Date(data.updated_at).getTime()) / 86400000)
    if (daysSince >= noindexDays) robots = { index: false, follow: true }
  }

  // Build description snippet: price · location · text
  const locationName = Array.isArray(data.location) ? data.location[0]?.name_al : (data.location as { name_al: string } | null)?.name_al
  const priceStr = data.price ? `${formatCount(data.price, 'en')} ${data.currency}` : ''
  const descriptionParts = [priceStr, locationName].filter(Boolean)
  const rawDescription = safeText(data.description, 200)
  const descriptionBody = rawDescription
    ? `${descriptionParts.join(' · ')} — ${rawDescription}`.slice(0, 160)
    : descriptionParts.join(' · ')
  const description = descriptionBody || safeText(data.title, 160)

  // Resolve cover image
  const images = Array.isArray(data.images) ? (data.images as { url: string; is_cover: boolean; order: number }[]) : []
  const coverImage = images.find(img => img.is_cover) ?? images.sort((a, b) => a.order - b.order)[0]
  const rawImageUrl = coverImage?.url ?? ''
  // Task 1224: a listing with a trusted photo points at the card the server draws from it (`og.jpg/route.tsx`, 1200×630); any other listing shows the site's image (a saved
  // `og_image` that is an absolute `https:` address, else `og-default.png`), with its size, type and alt text where its size is known (Task 1233, `siteOgImageTag`; `ogImage` below)
  const hasCard = isTrustedImageUrl(rawImageUrl)
  const cardUrl = `${siteUrl}/${locale}/listings/${encodeURIComponent(slug)}/og.jpg`

  const canonicalUrl = `${siteUrl}/${locale}/listings/${slug}`
  const ogLocale = OG_LOCALE[locale] ?? 'sq_AL'
  const siteName = 'Lero.al'

  // Task 1036: the SEO title and description in the page's language, from the templates and the listing's characteristics (a part with no value is left out); the author's
  // title and text stay on the page and in Open Graph. The location's display name follows PopularLocations.tsx: name_al for sq, name_en ?? name_al otherwise.
  const [tSeo, tListing] = await Promise.all([getTranslations({ locale, namespace: 'seo' }), getTranslations({ locale, namespace: 'listing' })])
  const loc = (Array.isArray(data.location) ? data.location[0] : data.location) as { name_al: string; name_en: string | null } | null
  const area = data.area_gross ?? data.area_net
  const seoValues = {
    type: tListing(`property_type_${data.property_type}`),
    deal: data.listing_type,
    location: (loc && (locale === 'sq' ? loc.name_al : (loc.name_en ?? loc.name_al))) || 'none',
    rooms: data.rooms != null ? String(data.rooms) : 'none',
    area: area != null ? String(area) : 'none',
    price: priceStr || 'none',
  }

  const ogAlt = safeText(data.title, 100)
  const ogImage = hasCard
    ? {
      url: cardUrl,
      width: 1200, // design-tokens-allow: width: 1200 — Next.js OG image metadata, the pixel size of the image asset, not a style value
      height: 630, // design-tokens-allow: height: 630 — Next.js OG image metadata, the pixel size of the image asset, not a style value
      alt: ogAlt,
    }
    : siteOgImageTag(fallbackOgImage, siteUrl, ogAlt)

  return {
    title: `${tSeo('listing_title', seoValues)} | ${siteName}`,
    description: tSeo('listing_description', seoValues),
    ...(robots ? { robots } : { alternates: localeAlternates(locale, `/listings/${encodeURIComponent(slug)}`) }),
    openGraph: {
      title: data.title,
      description,
      type: 'website' as const,
      url: canonicalUrl,
      siteName,
      locale: ogLocale,
      images: [ogImage],
    },
    twitter: {
      card: 'summary_large_image' as const,
      title: data.title,
      description,
      images: [ogImage.url],
    },
  }
}

export async function listingPage(slug: string, locale: string, guest: boolean) {
  // One client instance for the entire page — reused for listing + favorites.
  // getUser() creates its own client internally (separate auth API call).
  // Running both in parallel saves the sequential auth-then-query waterfall.
  // Task 1201: a guest page has no session: `authUser` is `null`, the client is the anon one, and every block below that needs a session (the hidden listing, the favourite, the profile and
  // the owner's row) runs only when `authUser` is set, which it never is for it.
  const supabase = guest ? createAnonClient() : await createClient()
  const [authUser, { data: publicListing }, exchangeRates] = await Promise.all([
    guest ? null : getUser(),
    guest
      ? readGuestPageRow(`page:${slug}`, async () => {
        const { data, error } = await createAnonClient().from('listings').select(LISTING_PAGE_SELECT).eq('slug', slug).in('status', PUBLIC_LISTING_STATUSES).maybeSingle()
        if (error) throw listingReadFailed(error)
        return data
      }).then((row) => ({ data: row }))
      : readGuestListing(`page:${slug}`, async () => (await createAnonClient().from('listings').select(LISTING_PAGE_SELECT).eq('slug', slug).in('status', PUBLIC_LISTING_STATUSES).maybeSingle()).data)
      .then(async (row) => row ? { data: row } : await supabase
      .from('listings')
      .select(LISTING_PAGE_SELECT)
      .eq('slug', slug)
      .in('status', PUBLIC_LISTING_STATUSES)
      .single()),
    getExchangeRates(),
  ])

  let listing = publicListing
  // A listing in a non-public status (Task 923 R100, R73 (b); R103): only a signed-in viewer whose own profile is in good standing is looked at, and the non-public statuses are
  // asked for only then: staff see any such listing, everyone else only their own.
  let viewerInGoodStanding = false
  if (!listing && authUser) {
    const viewer = await requireViewer()
    viewerInGoodStanding = viewer.ok
    if (viewer.ok) {
      const isStaff = viewer.role === 'admin' || viewer.role === 'moderator'
      let hiddenQuery = supabase.from('listings').select(LISTING_PAGE_SELECT).eq('slug', slug).in('status', NON_PUBLIC_LISTING_STATUSES)
      if (!isStaff) hiddenQuery = hiddenQuery.eq('user_id', viewer.userId)
      listing = (await hiddenQuery.single()).data
    }
  }

  if (!listing) {
    // No read returned the row. A listing that exists but is hidden from this visitor gets the restricted page, which holds strings and links only (R103, D72); the helper answers one
    // word and no listing field. A guest or a viewer who is not in good standing is offered to sign in, a viewer in good standing to browse the listings. Any other answer is not found.
    if ((await getListingAccessState(slug, guest)) !== 'hidden') notFound()
    const [t, tNav, tc] = await Promise.all([
      getTranslations({ locale, namespace: 'listing' }),
      getTranslations({ locale, namespace: 'nav' }),
      getTranslations({ locale, namespace: 'common' }),
    ])
    return (
      <ListingAccessRestrictedView
        homeHref={`/${locale}`}
        homeLabel={tNav('home')}
        listingsHref={`/${locale}/listings`}
        listingsLabel={t('all_listings')}
        currentLabel={t('access_restricted_crumb')}
        breadcrumbAriaLabel={tc('aria_breadcrumb')}
        title={t('access_restricted_title')}
        description={t('access_restricted_text')}
        actionHref={viewerInGoodStanding ? `/${locale}/listings` : `/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/listings/${slug}`)}`}
        actionLabel={viewerInGoodStanding ? t('access_restricted_browse') : t('access_restricted_sign_in')}
      />
    )
  }

  // Parallel: owner profile (via public.listing_owner_profile, which answers only for a listing the session may read) + favorites + preferred currency — all need authUser.
  // Guests get ownerRaw = null → showGuestCTA branch fires in ListingContact (unchanged).
  // The function is granted to authenticated only; anon is never asked.
  let isInitiallyFavorited = false
  let preferredCurrency: PreferredCurrency = 'ALL'
  let hasValidProfile = false
  let ownerRaw: PublicUserProfile | null = null
  let inquirerName: string | undefined
  if (authUser) {
    const [favResult, profileResult, ownerResult] = await Promise.all([
      supabase.from('favorites').select('id').eq('user_id', authUser.id).eq('listing_id', listing.id).maybeSingle(),
      supabase.from('users').select('preferred_currency, name').eq('id', authUser.id).single(),
      supabase.rpc('listing_owner_profile', { p_listing_id: listing.id }).maybeSingle(),
    ])
    isInitiallyFavorited = !!favResult.data
    preferredCurrency = (profileResult.data?.preferred_currency as PreferredCurrency) ?? 'ALL'
    hasValidProfile = !!profileResult.data
    ownerRaw = ownerResult.data as PublicUserProfile | null
    inquirerName = profileResult.data?.name ?? undefined
  }
  // A zombie session has a valid JWT (authUser truthy) but no profile row (deleted/orphaned account).
  // Treat zombie sessions as guests so the contact card shows "Sign in" instead of "Account deleted".
  const isGuest = !authUser || !hasValidProfile
  const canReport = !isGuest && !!authUser && authUser.id !== listing.user_id
  // A guest (signed out, or a zombie session) is not served the owner's contact card at all (owner decision D9, Task 923): the card shows
  // only the sign-in call to action, and `submitListingInquiry` refuses a request without a session. Of the signed-in viewers the
  // inquiry trigger is hidden only for the listing's own owner.
  const canSendInquiry = !authUser || isGuest || authUser.id !== listing.user_id
  const inquirerEmail = !isGuest ? (authUser?.email ?? undefined) : undefined

  // Viewer auth state (isGuest) and owner account status (deleted_at) are independent concerns.
  // ownerRaw is null for guests (RLS blocks the embed join) or when the owner row is genuinely gone.
  const owner = ownerRaw ?? {
    id: '' as string,
    name: null as string | null,
    has_phone: false,
    has_whatsapp: false,
    avatar_url: null as string | null,
    user_type: 'private' as string,
    is_verified: false,
    company_name: null as string | null,
    deleted_at: null,
  }
  const images = listing.images ?? []

  // Sort images to find the cover — same logic used by GalleryStaticFrame and
  // ListingGallery. Both must agree on which image is first so the swap is seamless.
  const sortedImages = [...images].sort((a, b) => {
    if (a.is_cover) return -1
    if (b.is_cover) return 1
    return (a.order ?? 0) - (b.order ?? 0)
  })
  const coverImage = sortedImages[0]

  const galleryPreload = buildGalleryMainPreloadAttrs(coverImage?.url)

  const listingUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? 'https://lero.al'}/${locale}/listings/${slug}`

  const isNew = isListingNew(listing.created_at)
  const isPriceReduced = listing.price_old && listing.price < listing.price_old

  const features    = getDetailFeatures(listing)
  const detailAttrs = getDetailAttributes(listing)

  // Currency conversion — use user's preferred_currency when authenticated and exchange rates are available
  const needsConversion = !!exchangeRates && !!authUser && preferredCurrency !== listing.currency
  const displayPrice = needsConversion ? convertPrice(listing.price, listing.currency, preferredCurrency, exchangeRates) : listing.price
  const displayCurrencyCode = needsConversion ? preferredCurrency : listing.currency
  const displayPriceOld = listing.price_old
    ? (needsConversion ? convertPrice(listing.price_old, listing.currency, preferredCurrency, exchangeRates) : listing.price_old)
    : null
  // Original price line shown below converted price on detail page
  const originalPriceStr = needsConversion ? formatPrice(listing.price, listing.currency, locale) : null
  // per-m² derived from the displayed price so value and label always share the same currency
  const pricePerSqm = listing.area_gross ? Math.round(displayPrice / listing.area_gross) : null

  const formattedPrice = formatPrice(displayPrice, displayCurrencyCode, locale)

  // Relative time formatted server-side — removes RelativeTime ('use client') from
  // the above-fold hydration tree. date-fns runs on the server; locale is known
  // from the route params. Static string is passed as JSX, no hydration needed.
  const dfLocale = DATE_LOCALE_MAP[locale] ?? enUS
  const relativeTimeStr = formatDistanceToNow(new Date(listing.created_at), { addSuffix: true, locale: dfLocale })

  return (
    <ListingDetailView
      listing={listing}
      owner={owner}
      sortedImages={sortedImages}
      coverImage={coverImage}
      galleryPreload={galleryPreload}
      isNew={isNew}
      isPriceReduced={!!isPriceReduced}
      features={features}
      detailAttrs={detailAttrs}
      displayPrice={displayPrice}
      displayCurrencyCode={displayCurrencyCode}
      displayPriceOld={displayPriceOld}
      originalPriceStr={originalPriceStr}
      pricePerSqm={pricePerSqm}
      formattedPrice={formattedPrice}
      relativeTimeStr={relativeTimeStr}
      listingUrl={listingUrl}
      locale={locale}
      isGuest={isGuest}
      viewerId={isGuest ? null : (authUser?.id ?? null)}
      canReport={canReport}
      isInitiallyFavorited={isInitiallyFavorited}
      listingId={authUser ? listing.id : undefined}
      canSendInquiry={canSendInquiry}
      inquirerName={inquirerName}
      inquirerEmail={inquirerEmail}
      isStaffPreview={false}
      previewBanner={null}
      guest={guest}
    />
  )
}
