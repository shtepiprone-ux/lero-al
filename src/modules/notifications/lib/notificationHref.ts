import { safeNextPath } from '@/lib/auth/safeRedirect'
import { SITE_URL } from '@/lib/siteUrl'

const SITE_ORIGIN = new URL(SITE_URL).origin
const LOCALE_SEGMENT = /^\/(?:sq|en|uk|it)(?=[/?#]|$)/

/**
 * The address a notification opens (Task 988; the render part of audit finding P-06). The stored link is a path without a language, a path with one, or an
 * absolute address of the site's own origin (the cron jobs write `${SITE_URL}/sq/...`). It must stay a path of this site (`safeNextPath`: no other origin, no `//`,
 * backslash or control character); its language segment is replaced by the reader's. An empty, foreign or unsafe link gives `null`: the item renders without an anchor.
 */
export function notificationHref(link: string | null | undefined, locale: string): string | null {
  if (typeof link !== 'string' || link.length === 0) return null
  const path = link.startsWith(`${SITE_ORIGIN}/`) ? link.slice(SITE_ORIGIN.length) : link
  const safe = safeNextPath(path, SITE_ORIGIN, '')
  if (!safe) return null
  return `/${locale}${safe.replace(LOCALE_SEGMENT, '').replace(/^\/(?=[?#]|$)/, '')}`
}

// One anchored pattern, one character class per segment (no nested quantifier): `/<locale>/listings/<slug>`, then an optional query or fragment.
const LISTING_HREF = /^\/(?:sq|en|uk|it)\/listings\/([^/?#]+)(?:[?#].*)?$/

/**
 * The listing slug of an address `notificationHref` returned (Task 1108): `/<locale>/listings/<slug>`; `null` for `/listings/create`, the search, any other path and no address.
 * The same reading as `public.notification_listing_slug` in the database.
 */
export function listingSlugOfHref(href: string | null | undefined): string | null {
  if (typeof href !== 'string') return null
  const slug = LISTING_HREF.exec(href)?.[1]
  return slug && slug !== 'create' ? slug : null
}
