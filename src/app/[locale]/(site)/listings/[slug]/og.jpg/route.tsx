import { ImageResponse } from 'next/og'
import { getTranslations } from 'next-intl/server'
import sharp from 'sharp'
import { brand } from '@/design-system/brand'
import { formatPrice } from '@/lib/formatters'
import { createAnonClient } from '@/lib/supabase/anon'
import { sniffImageType } from '@/lib/uploads/imageSniff'
import { isBrandImageUrl, isCloudImageUrl, isTrustedImageUrl } from '@/lib/uploads/imageUrl'
import { SITE_LOCALES } from '@/modules/admin/lib/settingKeys'
import { getSetting } from '@/modules/admin/lib/settings'
import { isListingOpenableByAddress } from '@/modules/listings/lib/visibility'
import type { ListingStatus } from '@/types/database'
import { toOgImageUrl } from '../../../../siteMetadata'

// Task 1224: the card a messenger shows for a link to a listing, drawn from the listing (the cover photo, the deal type, the title, the price, the rooms, the area, the location and the
// logo), 1200×630. `GET /<locale>/listings/<slug>/og.jpg` is public and reads no session: one read through the anon client of the public statuses, `isListingOpenableByAddress`
// judges the expiry again, and anything else is a 404. The cover and the logo are fetched here, only from an address `isTrustedImageUrl` / `isBrandImageUrl` accepts, with no
// redirect and a time limit, and handed to the renderer as bytes, so the renderer fetches nothing itself (S4). `src/proxy.ts` skips every path ending in `.jpg` (as `.png`, S19): no
// session refresh and no cookie reach this answer, so a shared cache may keep it (Web_Cache_Security). The answer is a JPEG made from the renderer's PNG (R1-1, below).

const PUBLIC_LISTING_STATUSES = ['active', 'sold', 'rented']
const SELECT = 'title, status, expires_at, price, currency, listing_type, rooms, area_gross, area_net, location:locations(name_al, name_en), images:listing_images(url, is_cover, "order")'
const MAX_SLUG_LENGTH = 300
const FETCH_TIMEOUT_MS = 3000
/** a listing photo is at most 819 200 bytes (`MAX_PHOTO_BYTES`); a picture of a card is never more than this */
const MAX_PICTURE_BYTES = 1_048_576
/** the default `public, immutable, no-transform, max-age=31536000` of `ImageResponse` (S5) would keep a changed price for a year; the CDN keeps the card an hour (S6) */
const CACHE_CARD = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'
const CACHE_NOT_FOUND = 'public, max-age=0, s-maxage=300'

type Place = { name_al: string; name_en: string | null }
type CardRow = {
  title: string
  status: ListingStatus
  expires_at: string | null
  price: number
  currency: string
  listing_type: 'sale' | 'rent'
  rooms: number | null
  area_gross: number | null
  area_net: number | null
  location: Place | Place[] | null
  images: { url: string; is_cover: boolean; order: number }[] | null
}

/** the renderer clamps the text of a `display: 'block'` element to this many lines (`lineClamp`, which `React.CSSProperties` does not name) */
const TWO_LINES = { lineClamp: 2 }

const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': CACHE_NOT_FOUND } })

/** the bytes of a picture, or null: a refused redirect, a timeout, an answer that is not 2xx, a body over the limit or one that is not a JPEG, PNG or WebP draws the card without it */
async function fetchPicture(url: string | null): Promise<ArrayBuffer | null> {
  if (!url) return null
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!response.ok) return null
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_PICTURE_BYTES) return null
    const bytes = await response.arrayBuffer()
    return bytes.byteLength <= MAX_PICTURE_BYTES && sniffImageType(bytes) ? bytes : null
  } catch {
    return null
  }
}

/**
 * Design change 1: the renderer of `next/og` cannot draw a WebP (its Resvg 2.4.1 has no WebP decoder), and the media host stores `full.webp` as often as `full.jpg`. The cover, whatever
 * `sharp` reads (S14), is cut to the card's size and handed over as a JPEG; bytes `sharp` cannot decode draw the card without the cover, never an error.
 */
async function coverAsJpeg(bytes: ArrayBuffer | null): Promise<ArrayBuffer | null> {
  if (!bytes) return null
  try {
    const jpeg = await sharp(Buffer.from(bytes)).resize(1200, 630, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer()
    // a copy: a `Buffer` may be a view into a shared pool, and the renderer reads a whole `ArrayBuffer`
    return new Uint8Array(jpeg).buffer
  } catch {
    return null
  }
}

/** Task 1250 (R1-1): the logo, a WebP one too (design change 1), handed over as a PNG at most 96px high, never enlarged; bytes `sharp` cannot decode give the name of the site, never an error */
async function logoAsPng(bytes: ArrayBuffer | null): Promise<ArrayBuffer | null> {
  if (!bytes) return null
  try {
    const png = await sharp(Buffer.from(bytes)).resize(null, 96, { withoutEnlargement: true }).png().toBuffer()
    return new Uint8Array(png).buffer
  } catch {
    return null
  }
}

/** the renderer takes the bytes of a picture as `src` (S4); the element's type says a string */
const asSrc = (bytes: ArrayBuffer) => bytes as unknown as string

export async function GET(request: Request, { params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params
  // cheap checks first, before any read or fetch (Denial_of_Service). Task 1224 Revision 1 (R1-2): a query string is part of the CDN cache key (S20), so `?x=<n>` would draw a card for
  // every value; the address of the card has none (`search` is the query string with its `?`, S22)
  if (!(SITE_LOCALES as readonly string[]).includes(locale) || slug.length > MAX_SLUG_LENGTH || new URL(request.url).search !== '') return notFound()

  const { data, error } = await createAnonClient().from('listings').select(SELECT).eq('slug', slug).in('status', PUBLIC_LISTING_STATUSES).maybeSingle()
  const row = data as unknown as CardRow | null
  // fail closed: a read error, no row or a listing that may not be opened by its address is never drawn
  if (error || !row || !isListingOpenableByAddress(row)) return notFound()

  // the cover as the listing page picks it: the flagged one, else the first of the order; only a trusted address is fetched
  const images = Array.isArray(row.images) ? row.images : []
  const cover = images.find((image) => image.is_cover) ?? [...images].sort((a, b) => a.order - b.order)[0]
  const coverUrl = cover && isTrustedImageUrl(cover.url) ? toOgImageUrl(cover.url) : null
  // the logo of the settings (a failed read gives '': the card shows the name of the site); only an image of the brand, and only one of Cloudinary through its transform (R1-2)
  const logoPromise = getSetting('logo_url', '')
    .then((value) => fetchPicture(isBrandImageUrl(value) ? (isCloudImageUrl(value) ? value.replace('/upload/', '/upload/h_96,f_png/') : value) : null))
    .then(logoAsPng)
  const [t, coverBytes, logoBytes] = await Promise.all([getTranslations({ locale, namespace: 'listing' }), fetchPicture(coverUrl).then(coverAsJpeg), logoPromise])

  const place = Array.isArray(row.location) ? row.location[0] : row.location
  const area = row.area_gross ?? row.area_net
  const facts = [
    row.rooms != null ? `${row.rooms} ${t('rooms')}` : null,
    area != null ? `${area} m²` : null,
    place ? (locale === 'sq' ? place.name_al : (place.name_en ?? place.name_al)) : null,
  ].filter((part): part is string => !!part)

  const image = new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          position: 'relative',
          width: '100%',
          height: '100%',
          backgroundColor: brand[9],
          color: 'white',
        }}
      >
        {coverBytes && (
          // eslint-disable-next-line no-restricted-syntax, @next/next/no-img-element -- the renderer of `next/og` draws this <img> into a PNG and takes only raw elements; AppImage is a page component (Task 1224)
          <img
            alt=""
            src={asSrc(coverBytes)}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        )}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            padding: 40, // design-tokens-allow: padding: 40 — the pixel layout of an image the server draws, not a page style
          }}
        >
          <div
            style={{
              display: 'flex',
              backgroundColor: brand[7],
              color: 'white',
              fontSize: 36, // design-tokens-allow: fontSize: 36 — the pixel layout of an image the server draws, not a page style
              padding: '12px 28px', // design-tokens-allow: padding: '12px 28px' — the pixel layout of an image the server draws, not a page style
              borderRadius: 12, // design-tokens-allow: borderRadius: 12 — the pixel layout of an image the server draws, not a page style
            }}
          >
            {row.listing_type === 'rent' ? t('rent') : t('sale')}
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              backgroundColor: 'white',
              color: brand[7],
              fontSize: 40, // design-tokens-allow: fontSize: 40 — the pixel layout of an image the server draws, not a page style
              padding: '12px 24px', // design-tokens-allow: padding: '12px 24px' — the pixel layout of an image the server draws, not a page style
              borderRadius: 12, // design-tokens-allow: borderRadius: 12 — the pixel layout of an image the server draws, not a page style
            }}
          >
            {logoBytes ? (
              // eslint-disable-next-line no-restricted-syntax, @next/next/no-img-element -- the renderer of `next/og` draws this <img> into a PNG and takes only raw elements; AppImage is a page component (Task 1224)
              <img
                alt=""
                src={asSrc(logoBytes)}
                style={{
                  height: 56, // design-tokens-allow: height: 56 — the pixel layout of an image the server draws, not a page style
                }}
              />
            ) : (
              'Lero.al'
            )}
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            padding: '120px 40px 40px 40px', // design-tokens-allow: padding: '120px 40px 40px 40px' — the pixel layout of an image the server draws, not a page style
            backgroundImage: 'linear-gradient(to top, rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0))', // design-tokens-allow: rgba( — the dark gradient under the text of an image the server draws, not a page style
          }}
        >
          <div
            style={{
              display: 'block',
              ...TWO_LINES,
              fontSize: 64, // design-tokens-allow: fontSize: 64 — the pixel layout of an image the server draws, not a page style
              lineHeight: 1.15, // design-tokens-allow: lineHeight: 1.15 — the pixel layout of an image the server draws, not a page style
              color: 'white',
            }}
          >
            {row.title}
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 56, // design-tokens-allow: fontSize: 56 — the pixel layout of an image the server draws, not a page style
              color: 'white',
            }}
          >
            {formatPrice(row.price, row.currency, locale)}
          </div>
          {facts.length > 0 && (
            <div
              style={{
                display: 'flex',
                fontSize: 36, // design-tokens-allow: fontSize: 36 — the pixel layout of an image the server draws, not a page style
                color: brand[1],
              }}
            >
              {facts.join(' · ')}
            </div>
          )}
        </div>
      </div>
    ),
    {
      width: 1200, // design-tokens-allow: width: 1200 — Open Graph image size, the pixel size of the image asset, not a style value
      height: 630, // design-tokens-allow: height: 630 — Open Graph image size, the pixel size of the image asset, not a style value
    },
  )

  // Task 1224 Revision 1 (R1-1): WhatsApp asks for a preview image "under 600KB", and the PNG with a photo inside is 0.66 to 1.15 MB. `ImageResponse` is a `Response` (S16): its PNG is read
  // whole (S17) and encoded as a JPEG (S18). An encode (or render) error is the 404 of `notFound()`, never the PNG.
  try {
    const png = await image.arrayBuffer()
    const jpeg = await sharp(Buffer.from(png)).jpeg({ quality: 80, mozjpeg: true }).toBuffer()
    return new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': CACHE_CARD } })
  } catch {
    return notFound()
  }
}
