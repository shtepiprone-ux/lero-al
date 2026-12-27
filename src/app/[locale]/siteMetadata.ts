import type { Metadata } from 'next'
import { SITE_LOCALES } from '@/modules/admin/lib/settingKeys'
import { isBrandImageUrl, isCloudImageUrl } from '@/lib/uploads/imageUrl'

// Task 1200 Revision 3 (R3-1): the title, description and icons of the site's pages, moved unchanged out of `(site)/layout.tsx` so that `(site)/layout.tsx` (a read that falls back
// to these defaults, as on `main`) and `guest/layout.tsx` (a read that throws, so ISR keeps the last good page) build them from one place. A layout file may export only the names
// Next.js allows (`next-types-plugin/index.js:46`), so the shared code cannot live in either layout. Each layout names the keys it reads (`meta_title_<locale>`, `meta_desc_<locale>`,
// `favicon_url`, `og_image`) next to its `getSettings` call: `adminOrphans.test.ts` finds a setting's reader as a file that imports `getSettings` and names the key.
const DEFAULT_TITLE = 'Lero.al — Real estate marketplace in Albania'
const DEFAULT_DESCRIPTION = 'Gjeni shtëpinë tuaj të ëndrrave në Shqipëri'

/** the language of the page's metadata: an unknown slug is Albanian */
export function metadataLocale(raw: string): string {
  return (SITE_LOCALES as readonly string[]).includes(raw) ? raw : 'sq'
}

// OG locale map: next-intl locale → Facebook/OG locale code (Task 1224: moved unchanged out of `listingPage.tsx`, which now imports it from here)
export const OG_LOCALE: Record<string, string> = {
  sq: 'sq_AL', en: 'en_US', uk: 'uk_UA', it: 'it_IT',
}

// the pixel size of the Open Graph image: the transform below and `public/og-default.png` are both 1200×630
const OG_IMAGE_SIZE = {
  width: 1200, // design-tokens-allow: width: 1200 — Next.js OG image metadata, the pixel size of the image asset, not a style value
  height: 630, // design-tokens-allow: height: 630 — Next.js OG image metadata, the pixel size of the image asset, not a style value
}

/** Apply Cloudinary transform for optimal OG image (1200×630, center crop). Task 1224: moved unchanged out of `listingPage.tsx`; the card route uses it for a cover too. */
export function toOgImageUrl(url: string): string {
  return url.replace('/upload/', '/upload/w_1200,h_630,c_fill,g_auto,q_80,f_jpg/')
}

/**
 * Task 1224: the image of a link to the site, as the administrator saved it ("OG image URL", `og_image`): the saved text when it is an absolute `https:` address with no
 * user name, password or port (a messenger fetches it from outside, and the Metadata API wants an absolute address, S2), else the fixed `public/og-default.png`.
 */
export function siteOgImage(value: string | undefined, siteUrl: string): string {
  const fallback = `${siteUrl}/og-default.png`
  const text = value?.trim()
  if (!text) return fallback
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return fallback
  }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port ? text : fallback
}

/**
 * Task 1233: the image of a link to a site page as an Open Graph image object. Meta renders an image on the first share only when its width and height are given (S1, S2), so an image
 * whose size the code knows carries it, with its type and the alt text (S3, S8): an image of the project's own cloud goes out through the project's transform, a 1200×630 JPEG
 * (`toOgImageUrl`, S11, S12, S13), and the default `public/og-default.png` is a 1200×630 PNG. Any other accepted `https:` address, and an address the transform leaves as it is, is kept as
 * saved with no size: its size is not known.
 */
export function siteOgImageTag(value: string | undefined, siteUrl: string, alt: string): { url: string; alt: string; width?: number; height?: number; type?: string } {
  const url = siteOgImage(value, siteUrl)
  if (url === `${siteUrl}/og-default.png`) return { url, ...OG_IMAGE_SIZE, type: 'image/png', alt }
  if (isCloudImageUrl(url)) {
    const transformed = toOgImageUrl(url)
    if (transformed !== url) return { url: transformed, ...OG_IMAGE_SIZE, type: 'image/jpeg', alt }
  }
  return { url, alt }
}

// Task 989: the default title and description of the page's language and the favicon come from the settings; an empty value gives today's text. The tab has
// exactly one icon (Revision 1, F2): the saved favicon when `isBrandImageUrl` accepts it, else the fixed `public/favicon.ico`, also when the read fails. Task 1181:
// the iPhone home-screen icon is always the fixed `public/apple-touch-icon.png` (`scripts/brand/icons.mjs`).
// Task 1224: the Open Graph and Twitter tags carry the saved site image (`og_image`) or the default one, with the same title and description; no `url`, which differs per page:
// each of the five public pages adds its own canonical as `openGraph.url` (Task 1233). A page that sets its own `openGraph` replaces this one whole (S3).
export function siteMetadata(locale: string, settings: Record<string, string>): Metadata {
  const title = settings[`meta_title_${locale}`]?.trim() || DEFAULT_TITLE
  const description = settings[`meta_desc_${locale}`]?.trim() || DEFAULT_DESCRIPTION
  // Task 1233: the image carries its size, type and alt text (the page's title); the Twitter tag takes its address
  const image = siteOgImageTag(settings.og_image, process.env.NEXT_PUBLIC_SITE_URL ?? 'https://lero.al', title)
  return {
    title,
    description,
    icons: { icon: isBrandImageUrl(settings.favicon_url) ? (settings.favicon_url as string) : '/favicon.ico', apple: '/apple-touch-icon.png' },
    openGraph: { type: 'website', siteName: 'Lero.al', locale: OG_LOCALE[locale] ?? 'sq_AL', title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  }
}
