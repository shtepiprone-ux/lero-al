/**
 * The origins of the site, from the configuration only (Task 984; owner decisions O984-1, O984-2).
 *
 * One resolution of the environment, first match: Vercel's system variables (`VERCEL_ENV`, `VERCEL_TARGET_ENV`) first, then `NODE_ENV`. Each environment has three
 * separate policies: the canonical origin (the auth routes redirect there and e-mailed links are built on it), the origins the proxy serves (any other host gets
 * 421), and the origins a redirect may target. An unknown or contradictory configuration has none of them and fails closed.
 *
 * | environment | canonical | served (proxy) | redirect destinations |
 * |---|---|---|---|
 * | production: `VERCEL_ENV=production`, target absent or `production` | `https://lero.al`; another `NEXT_PUBLIC_SITE_URL` → none | the canonical | the canonical |
 * | preview: `VERCEL_ENV=preview`, target absent or `preview` | none (no sign-in on previews) | `https://${VERCEL_URL}`, `https://${VERCEL_BRANCH_URL}` | none |
 * | development: `VERCEL_ENV=development`, or no `VERCEL_ENV` and `NODE_ENV=development` | a loopback `http:` site URL, else `http://localhost:3000` | the canonical on `localhost` and `127.0.0.1` | the served ones |
 * | test: no `VERCEL_ENV` and `NODE_ENV=test`, or `NODE_ENV=production` with a loopback site URL (the CI build) | that loopback origin (`NODE_ENV=test`: `http://localhost:3000`) | the canonical | the canonical |
 * | unknown: anything else | none | none | none |
 *
 * The e-mail hook built the link from `new URL(payload.redirect_to).origin` (Task 923 Revision 7, finding S17). `redirect_to` is chosen by whoever asked for the
 * e-mail, so an origin taken from it can be another site, which would receive the person's one-time `token_hash`. The link origin is therefore always one of the
 * redirect destinations above, and the canonical origin otherwise; with none, the helpers throw and no link is sent.
 */
export type AppEnvironment = 'production' | 'preview' | 'development' | 'test' | 'unknown'

export type AppEnv = {
  NODE_ENV?: string
  NEXT_PUBLIC_SITE_URL?: string
  VERCEL_ENV?: string
  VERCEL_TARGET_ENV?: string
  VERCEL_URL?: string
  VERCEL_BRANCH_URL?: string
}

const PRODUCTION_ORIGIN = 'https://lero.al'
const LOCAL_ORIGIN = 'http://localhost:3000'
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1']

/** `https://<host>` for a bare host name as Vercel sets VERCEL_URL and VERCEL_BRANCH_URL; a value with a scheme, port, path, query or user info gives null */
function deploymentOrigin(host: string | undefined): string | null {
  if (!host) return null
  try {
    const u = new URL(`https://${host}`)
    return u.host === host && u.hostname === host && u.pathname === '/' && !u.search && !u.hash ? u.origin : null
  } catch {
    return null
  }
}

function originOf(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

function loopbackOrigin(value: string | undefined): string | null {
  if (!value) return null
  try {
    const u = new URL(value)
    return u.protocol === 'http:' && LOOPBACK_HOSTS.includes(u.hostname) ? u.origin : null
  } catch {
    return null
  }
}

export function appEnvironment(env: AppEnv = process.env): AppEnvironment {
  const target = env.VERCEL_TARGET_ENV
  if (env.VERCEL_ENV === 'production') return !target || target === 'production' ? 'production' : 'unknown'
  if (env.VERCEL_ENV === 'preview') return !target || target === 'preview' ? 'preview' : 'unknown'
  if (env.VERCEL_ENV === 'development') return 'development'
  if (env.VERCEL_ENV) return 'unknown'
  if (env.NODE_ENV === 'development') return 'development'
  if (env.NODE_ENV === 'test') return 'test'
  if (env.NODE_ENV === 'production' && loopbackOrigin(env.NEXT_PUBLIC_SITE_URL)) return 'test'
  return 'unknown'
}

export function canonicalAppOrigin(env: AppEnv = process.env): string | null {
  switch (appEnvironment(env)) {
    case 'production':
      return !env.NEXT_PUBLIC_SITE_URL || originOf(env.NEXT_PUBLIC_SITE_URL) === PRODUCTION_ORIGIN ? PRODUCTION_ORIGIN : null
    case 'development':
      return loopbackOrigin(env.NEXT_PUBLIC_SITE_URL) ?? LOCAL_ORIGIN
    case 'test':
      return env.NODE_ENV === 'production' ? loopbackOrigin(env.NEXT_PUBLIC_SITE_URL) : LOCAL_ORIGIN
    default:
      return null
  }
}

export function servedAppOrigins(env: AppEnv = process.env): string[] {
  const environment = appEnvironment(env)
  if (environment === 'preview') {
    const origins = [deploymentOrigin(env.VERCEL_URL), deploymentOrigin(env.VERCEL_BRANCH_URL)].filter((o): o is string => o !== null)
    return [...new Set(origins)]
  }
  const canonical = canonicalAppOrigin(env)
  if (!canonical) return []
  if (environment === 'development') {
    // the canonical loopback origin and the same port on the other loopback host
    const u = new URL(canonical)
    return [canonical, `http://${u.hostname === 'localhost' ? '127.0.0.1' : 'localhost'}${u.port ? `:${u.port}` : ''}`]
  }
  return [canonical]
}

/** the origins a redirect or an e-mailed link may target: the served ones, except on a preview (no sign-in there) and in an unknown environment */
export function allowedAppOrigins(env: AppEnv = process.env): string[] {
  const environment = appEnvironment(env)
  return environment === 'production' || environment === 'development' || environment === 'test' ? servedAppOrigins(env) : []
}

export function trustedAppOrigin(redirectTo: string | null | undefined, env: AppEnv = process.env): string {
  const canonical = canonicalAppOrigin(env)
  const allowed = allowedAppOrigins(env)
  if (!canonical || allowed.length === 0) throw new Error('No trusted origin is configured for this environment')
  const requested = originOf(redirectTo)
  return requested && allowed.includes(requested) ? requested : canonical
}

/**
 * A redirect address that is safe to give to the auth provider for an e-mailed link (Task 923 Revision 7, finding S41): the origin is always one of ours (see
 * `trustedAppOrigin`), the path and query are kept, anything that is not a plain http(s) address becomes the site root. The caller sends the address, so it cannot be
 * trusted: `https://evil.example/auth/callback?next=/x` becomes `https://lero.al/auth/callback?next=/x`. Throws when the environment has no trusted origin.
 */
export function trustedRedirectUrl(redirectTo: string | null | undefined, env: AppEnv = process.env): string {
  const origin = trustedAppOrigin(typeof redirectTo === 'string' ? redirectTo : null, env)
  try {
    const u = new URL(String(redirectTo))
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return `${origin}/`
    return `${origin}${u.pathname}${u.search}`
  } catch {
    return `${origin}/`
  }
}
