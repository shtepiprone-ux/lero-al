import type { Metadata } from 'next'
import { SITE_LOCALES } from '@/modules/admin/lib/settingKeys'
import { isBrandImageUrl } from '@/lib/uploads/imageUrl'

// Task 1200 Revision 3 (R3-1): the title, description and icons of the site's pages, moved unchanged out of `(site)/layout.tsx` so that `(site)/layout.tsx` (a read that falls back
// to these defaults, as on `main`) and `guest/layout.tsx` (a read that throws, so ISR keeps the last good page) build them from one place. A layout file may export only the names
// Next.js allows (`next-types-plugin/index.js:46`), so the shared code cannot live in either layout. Each layout names the keys it reads (`meta_title_<locale>`, `meta_desc_<locale>`,
// `favicon_url`) next to its `getSettings` call: `adminOrphans.test.ts` finds a setting's reader as a file that imports `getSettings` and names the key.
const DEFAULT_TITLE = 'Lero.al — Real estate marketplace in Albania'
const DEFAULT_DESCRIPTION = 'Gjeni shtëpinë tuaj të ëndrrave në Shqipëri'

/** the language of the page's metadata: an unknown slug is Albanian */
export function metadataLocale(raw: string): string {
  return (SITE_LOCALES as readonly string[]).includes(raw) ? raw : 'sq'
}

// Task 989: the default title and description of the page's language and the favicon come from the settings; an empty value gives today's text. The tab has
// exactly one icon (Revision 1, F2): the saved favicon when `isBrandImageUrl` accepts it, else the fixed `public/favicon.ico`, also when the read fails. Task 1181:
// the iPhone home-screen icon is always the fixed `public/apple-touch-icon.png` (`scripts/brand/icons.mjs`).
export function siteMetadata(locale: string, settings: Record<string, string>): Metadata {
  return {
    title: settings[`meta_title_${locale}`]?.trim() || DEFAULT_TITLE,
    description: settings[`meta_desc_${locale}`]?.trim() || DEFAULT_DESCRIPTION,
    icons: { icon: isBrandImageUrl(settings.favicon_url) ? (settings.favicon_url as string) : '/favicon.ico', apple: '/apple-touch-icon.png' },
  }
}
