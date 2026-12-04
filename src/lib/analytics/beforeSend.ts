'use client'

/**
 * Filter for the events of Vercel's Analytics and Speed Insights (Task 927 Amendment 11, R56). Both scripts run on every page of the root layout, so they also run on
 * `/auth/google/callback`, where Google's ID token is in the address fragment until that page removes it. This filter keeps the auth pages out of analytics and the fragment out of
 * every address that does go.
 * It is a client module because the root layout is a server component and hands the function to Vercel's client components: a function crosses that boundary only as a client reference.
 */

import { scrubCredentialText } from '../security/sentryScrub'

/**
 * `null` (the event is not sent) when the address's path starts with `/auth/`; otherwise the event with any fragment removed from its `url`, and (Task 1112) with its credentials blanked by
 * the scrubber Sentry's reports go through (userinfo removed, a credential value replaced by `[redacted]`, also one that is percent-encoded or inside another parameter's value): a localised
 * recovery or e-mail change page holds its single-use token in the address. An address that cannot be parsed is returned unchanged.
 */
export function withoutAuthCallback<T extends { url: string }>(event: T): T | null {
  let address: URL
  try {
    address = new URL(event.url)
  } catch {
    return event
  }
  if (address.pathname.startsWith('/auth/')) return null
  const fragmentAt = event.url.indexOf('#')
  const url = scrubCredentialText(fragmentAt === -1 ? event.url : event.url.slice(0, fragmentAt))
  return url === event.url ? event : { ...event, url }
}
