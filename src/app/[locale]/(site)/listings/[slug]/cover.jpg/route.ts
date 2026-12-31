import { insertTransform, VARIANTS } from '@/design-system/media/appImageConfig'
import { createAnonClient } from '@/lib/supabase/anon'
import { SITE_LOCALES } from '@/modules/admin/lib/settingKeys'
import { fetchPicture, pictureAsJpeg, trustedCoverUrl, type ListingImageRow } from '@/modules/listings/lib/listingPicture'
import { isListingOpenableByAddress, OPEN_BY_ADDRESS_STATUSES } from '@/modules/listings/lib/visibility'
import type { ListingStatus } from '@/types/database'

// Task 1277 Revision 1 (owner, 2026-12-31): the picture of the listing's card in the price letter. It is the picture the site's listing card shows (`insertTransform` of the `listing`
// variant: the `thumb` object of the media host, or the card's crop of a Cloudinary photo), in the card's 4:3 shape, as a JPEG, because not every mail program draws a WebP. A mail
// program loads it from outside, so the address is public and reads no session; it gives nothing the listing's page does not show. The rules of `og.jpg` beside it hold here too: one
// read through the anon client of the statuses an address opens, `isListingOpenableByAddress` judges the expiry again, only a trusted photo is fetched (`listingPicture.ts`), and
// anything else is a 404. `src/proxy.ts` skips every path ending in `.jpg`, so no session refresh and no cookie reach this answer and a shared cache may keep it.

const SELECT = 'status, expires_at, images:listing_images(url, is_cover, "order")'
const MAX_SLUG_LENGTH = 300
/** the width of the `thumb` object, in the 4:3 shape of the site's listing card */
const WIDTH = 640
const HEIGHT = 480
const CACHE_PICTURE = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'
const CACHE_NOT_FOUND = 'public, max-age=0, s-maxage=300'

type CoverRow = { status: ListingStatus; expires_at: string | null; images: ListingImageRow[] | null }

const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': CACHE_NOT_FOUND } })

export async function GET(request: Request, { params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params
  // cheap checks first, before any read or fetch; a query string would be a new key of the shared cache that reads and draws again
  if (!(SITE_LOCALES as readonly string[]).includes(locale) || slug.length > MAX_SLUG_LENGTH || new URL(request.url).search !== '') return notFound()

  const { data, error } = await createAnonClient().from('listings').select(SELECT).eq('slug', slug).in('status', OPEN_BY_ADDRESS_STATUSES).maybeSingle()
  const row = data as unknown as CoverRow | null
  // fail closed: a read error, no row or a listing that may not be opened by its address is never drawn
  if (error || !row || !isListingOpenableByAddress(row)) return notFound()

  const cover = trustedCoverUrl(row.images)
  const source = cover ? insertTransform(cover, VARIANTS.listing.cloudinaryTransform) : null
  const jpeg = await pictureAsJpeg(await fetchPicture(source), WIDTH, HEIGHT)
  if (!jpeg) return notFound()
  return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': CACHE_PICTURE } })
}
