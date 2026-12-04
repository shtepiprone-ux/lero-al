'use client'

/**
 * Filter for the events of Vercel's Analytics and Speed Insights (Task 927 Amendment 11, R56). Both scripts run on every page of the root layout, so they also run on
 * `/auth/google/callback`, where Google's ID token is in the address fragment until that page removes it. This filter keeps the auth pages out of analytics and the fragment out of
 * every address that does go.
 * It is a client module because the root layout is a server component and hands the function to Vercel's client components: a function crosses that boundary only as a client reference.
 */

/** the query parameters whose value is a credential: the names of `SENSITIVE_PARAM` in `lib/security/sentryScrub.ts`, compared in lower case */
const CREDENTIAL_PARAMS = new Set(['access_token', 'refresh_token', 'id_token', 'token', 'token_hash', 'code', 'code_verifier', 'apikey', 'api_key', 'password', 'new_password', 'secret', 'key'])

/**
 * `null` (the event is not sent) when the address's path starts with `/auth/`; otherwise the event with any fragment removed from its `url`, and (Task 1112) with the userinfo removed and
 * the value of every credential query parameter replaced by `[redacted]`: a localised recovery or e-mail change page holds its single-use token in the address. An address that cannot be
 * parsed is returned unchanged.
 */
export function withoutAuthCallback<T extends { url: string }>(event: T): T | null {
  let address: URL
  try {
    address = new URL(event.url)
  } catch {
    return event
  }
  if (address.pathname.startsWith('/auth/')) return null
  const credentials = [...address.searchParams.keys()].filter((name) => CREDENTIAL_PARAMS.has(name.toLowerCase()))
  if (!address.username && !address.password && credentials.length === 0) {
    const fragmentAt = event.url.indexOf('#')
    return fragmentAt === -1 ? event : { ...event, url: event.url.slice(0, fragmentAt) }
  }
  address.username = address.password = ''
  for (const name of credentials) address.searchParams.set(name, '[redacted]')
  address.hash = ''
  return { ...event, url: address.href }
}
