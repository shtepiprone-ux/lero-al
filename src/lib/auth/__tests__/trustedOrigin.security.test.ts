// @vitest-environment node
/**
 * Security (Task 923 Revision 7, finding S17): the origin of an e-mailed link is ours, whatever `redirect_to` says.
 * Task 984: the environment is resolved from the configuration only (Vercel's system variables first), and each environment has its canonical origin, the origins
 * the proxy serves and the origins a redirect may target, by the table of the kickoff; an unknown or contradictory configuration has none and fails closed.
 */
import { describe, expect, it } from 'vitest'
import { allowedAppOrigins, appEnvironment, canonicalAppOrigin, servedAppOrigins, trustedAppOrigin, trustedRedirectUrl } from '../trustedOrigin'

const PROD = { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://lero.al', NODE_ENV: 'production' }
const DEV = { NEXT_PUBLIC_SITE_URL: 'http://localhost:3000', NODE_ENV: 'development' }
const PREVIEW = { VERCEL_ENV: 'preview', VERCEL_URL: 'lero-al-abc123-team.vercel.app', VERCEL_BRANCH_URL: 'lero-al-git-task-984-team.vercel.app', NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://lero.al' }
const CI_BUILD = { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000' }
const TEST = { NODE_ENV: 'test', NEXT_PUBLIC_SITE_URL: 'https://lero.al' }

describe('trustedAppOrigin', () => {
  it.each([
    ['https://evil.example/auth/confirm'],
    ['https://lero.al.evil.example/'],
    ['https://evil.example/https://lero.al'],
    ['https://lero.al@evil.example/'],
    ['http://lero.al/'],
    ['//evil.example'],
    ['javascript:alert(1)'],
    ['data:text/html,x'],
    ['not a url'],
    [''],
    [null],
    [undefined],
  ])('uses our own origin for the redirect_to %j', (redirectTo) => {
    expect(trustedAppOrigin(redirectTo as string, PROD)).toBe('https://lero.al')
  })

  it('keeps our production origin', () => {
    expect(trustedAppOrigin('https://lero.al/sq?next=/sq/auth/verified', PROD)).toBe('https://lero.al')
  })

  it('in production a localhost redirect_to is NOT trusted', () => {
    expect(trustedAppOrigin('http://localhost:3000/x', PROD)).toBe('https://lero.al')
  })

  it('in development a loopback redirect_to of the served origins is trusted, another host is not', () => {
    expect(trustedAppOrigin('http://localhost:3000/x', DEV)).toBe('http://localhost:3000')
    expect(trustedAppOrigin('http://127.0.0.1:3000/x', DEV)).toBe('http://127.0.0.1:3000')
    expect(trustedAppOrigin('http://localhost:3001/x', DEV)).toBe('http://localhost:3000')
    expect(trustedAppOrigin('https://evil.example/x', DEV)).toBe('http://localhost:3000')
  })

  it('in production without a configured site URL the origin is the production domain', () => {
    expect(trustedAppOrigin('https://evil.example', { VERCEL_ENV: 'production' })).toBe('https://lero.al')
  })

  it('whatever it is given, the result is always one of the allowed origins', () => {
    const inputs = ['https://evil.example', 'https://lero.al', 'http://localhost:9', '', 'x', 'ftp://lero.al']
    for (const i of inputs) {
      const out = trustedAppOrigin(i, PROD)
      expect(allowedAppOrigins(PROD)).toContain(out)
    }
  })
})

// Task 984 AC1: one resolution of the environment, first match of the table
describe('appEnvironment', () => {
  it('[SEC-984-ENV] each row of the table, and unknown for every other configuration', () => {
    const rows: [Record<string, string>, string][] = [
      [{ VERCEL_ENV: 'production' }, 'production'],
      [{ VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', NODE_ENV: 'production' }, 'production'],
      [{ VERCEL_ENV: 'production', NODE_ENV: 'test' }, 'production'],
      [{ VERCEL_ENV: 'preview' }, 'preview'],
      [{ VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'preview', NODE_ENV: 'production' }, 'preview'],
      [{ VERCEL_ENV: 'development' }, 'development'],
      [{ NODE_ENV: 'development' }, 'development'],
      [{ NODE_ENV: 'test' }, 'test'],
      [{ NODE_ENV: 'test', NEXT_PUBLIC_SITE_URL: 'https://lero.al' }, 'test'],
      [{ NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000' }, 'test'],
      [{ NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' }, 'test'],
      // unknown: a target that differs, another VERCEL_ENV, a production build without a loopback site URL
      [{ VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'preview' }, 'unknown'],
      [{ VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'staging' }, 'unknown'],
      [{ VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'production' }, 'unknown'],
      [{ VERCEL_ENV: 'staging' }, 'unknown'],
      [{ VERCEL_ENV: 'Production' }, 'unknown'],
      [{ NODE_ENV: 'production' }, 'unknown'],
      [{ NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://lero.al' }, 'unknown'],
      [{ NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://127.0.0.1:3000' }, 'unknown'],
      [{ NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1.evil.example' }, 'unknown'],
      [{}, 'unknown'],
    ]
    for (const [env, expected] of rows) expect(appEnvironment(env), JSON.stringify(env)).toBe(expected)
  })

  it('[SEC-984-ENV] a loopback site URL never turns production into test: production with no canonical origin', () => {
    const env = { VERCEL_ENV: 'production', NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000' }
    expect(appEnvironment(env)).toBe('production')
    expect(canonicalAppOrigin(env)).toBeNull()
    expect(servedAppOrigins(env)).toEqual([])
    expect(allowedAppOrigins(env)).toEqual([])
  })
})

// Task 984 AC2: the canonical origin, the served origins and the redirect destinations of each environment equal the table
describe('the origin lists', () => {
  it('[SEC-984-ORIGIN-ALLOW] each environment gets the lists of its row', () => {
    for (const env of [PROD, { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://lero.al/' }]) {
      expect(canonicalAppOrigin(env)).toBe('https://lero.al')
      expect(servedAppOrigins(env)).toEqual(['https://lero.al'])
      expect(allowedAppOrigins(env)).toEqual(['https://lero.al'])
    }

    expect(canonicalAppOrigin(PREVIEW)).toBeNull()
    expect(servedAppOrigins(PREVIEW)).toEqual(['https://lero-al-abc123-team.vercel.app', 'https://lero-al-git-task-984-team.vercel.app'])
    expect(servedAppOrigins({ VERCEL_ENV: 'preview', VERCEL_URL: 'lero-al-abc123-team.vercel.app' })).toEqual(['https://lero-al-abc123-team.vercel.app'])
    expect(allowedAppOrigins(PREVIEW)).toEqual([])

    expect(canonicalAppOrigin(DEV)).toBe('http://localhost:3000')
    expect(servedAppOrigins(DEV)).toEqual(['http://localhost:3000', 'http://127.0.0.1:3000'])
    expect(allowedAppOrigins(DEV)).toEqual(['http://localhost:3000', 'http://127.0.0.1:3000'])
    const devOwnPort = { VERCEL_ENV: 'development', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3005' }
    expect(canonicalAppOrigin(devOwnPort)).toBe('http://127.0.0.1:3005')
    expect(servedAppOrigins(devOwnPort)).toEqual(['http://127.0.0.1:3005', 'http://localhost:3005'])
    const devPublicSite = { NODE_ENV: 'development', NEXT_PUBLIC_SITE_URL: 'https://lero.al' }
    expect(canonicalAppOrigin(devPublicSite)).toBe('http://localhost:3000')
    expect(allowedAppOrigins(devPublicSite)).toEqual(['http://localhost:3000', 'http://127.0.0.1:3000'])

    expect(canonicalAppOrigin(TEST)).toBe('http://localhost:3000')
    expect(servedAppOrigins(TEST)).toEqual(['http://localhost:3000'])
    expect(allowedAppOrigins(TEST)).toEqual(['http://localhost:3000'])

    expect(canonicalAppOrigin(CI_BUILD)).toBe('http://127.0.0.1:3000')
    expect(servedAppOrigins(CI_BUILD)).toEqual(['http://127.0.0.1:3000'])
    expect(allowedAppOrigins(CI_BUILD)).toEqual(['http://127.0.0.1:3000'])
    expect(trustedRedirectUrl('http://127.0.0.1:3000/auth/callback?next=/x', CI_BUILD)).toBe('http://127.0.0.1:3000/auth/callback?next=/x')
  })

  it('[SEC-984-ORIGIN-DENY] www.lero.al is in no list, localhost is refused outside development, and a preview serves only its own hosts', () => {
    const envs = [PROD, PREVIEW, DEV, TEST, CI_BUILD, { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://www.lero.al' }]
    for (const env of envs) {
      for (const list of [servedAppOrigins(env), allowedAppOrigins(env), [canonicalAppOrigin(env)]]) {
        expect(list, JSON.stringify(env)).not.toContain('https://www.lero.al')
      }
    }
    expect(trustedAppOrigin('https://www.lero.al/x', PROD)).toBe('https://lero.al')
    expect(trustedRedirectUrl('https://www.lero.al/auth/callback?next=/x', PROD)).toBe('https://lero.al/auth/callback?next=/x')

    // localhost: production, preview and a production build never take it
    for (const local of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3001']) {
      expect(servedAppOrigins(PROD)).not.toContain(local)
      expect(trustedAppOrigin(`${local}/x`, PROD)).toBe('https://lero.al')
      expect(servedAppOrigins(PREVIEW)).not.toContain(local)
    }
    expect(trustedAppOrigin('http://localhost:3000/x', CI_BUILD)).toBe('http://127.0.0.1:3000')
    expect(servedAppOrigins(CI_BUILD)).not.toContain('http://localhost:3000')

    // a preview: another *.vercel.app host, the production alias and the production domain are not served; a host value that is not a bare host serves nothing
    for (const other of ['https://lero-al.vercel.app', 'https://lero-al-other-team.vercel.app', 'https://lero.al', 'http://lero-al-abc123-team.vercel.app']) {
      expect(servedAppOrigins(PREVIEW)).not.toContain(other)
    }
    for (const bad of ['evil.example/x', 'x.vercel.app@evil.example', 'evil.example:443', 'https://evil.example', '', ' ']) {
      expect(servedAppOrigins({ VERCEL_ENV: 'preview', VERCEL_URL: bad }), JSON.stringify(bad)).toEqual([])
    }

    // development serves loopback http: origins only
    expect(trustedAppOrigin('https://localhost:3000/x', DEV)).toBe('http://localhost:3000')
    expect(canonicalAppOrigin({ NODE_ENV: 'development', NEXT_PUBLIC_SITE_URL: 'http://evil.example:3000' })).toBe('http://localhost:3000')
  })

  it('[SEC-984-ORIGIN-NONE] an environment without a canonical origin fails closed: no list, and the link helpers throw', () => {
    const none = [
      PREVIEW,
      { VERCEL_ENV: 'preview' },
      { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://staging.lero.al' },
      { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://www.lero.al' },
      { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'not a url' },
      { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'preview' },
      { VERCEL_ENV: 'staging', NEXT_PUBLIC_SITE_URL: 'https://lero.al' },
      { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://lero.al' },
      { NODE_ENV: 'production' },
      {},
    ]
    for (const env of none) {
      const label = JSON.stringify(env)
      expect(canonicalAppOrigin(env), label).toBeNull()
      expect(allowedAppOrigins(env), label).toEqual([])
      expect(() => trustedAppOrigin('https://lero.al/x', env), label).toThrow()
      expect(() => trustedAppOrigin(null, env), label).toThrow()
      expect(() => trustedRedirectUrl('https://lero.al/auth/callback?next=/x', env), label).toThrow()
    }
    // an unknown environment serves nothing either; a preview serves only its own hosts
    for (const env of none.slice(2)) expect(servedAppOrigins(env), JSON.stringify(env)).toEqual([])
  })
})

// Task 984 AC7: every e-mailed link (the hook, sign-up, recovery, the admin's invitation) is built on https://lero.al in production, whatever redirect_to says
describe('the e-mail links in production', () => {
  it('[SEC-984-MAIL-ORIGIN] each helper the mail paths call answers on https://lero.al', () => {
    for (const env of [PROD, { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://lero.al' }]) {
      // the hook: buildConfirmUrl joins trustedAppOrigin(redirect_to)
      for (const redirectTo of ['https://evil.example/steal?next=/sq/x', 'https://www.lero.al/sq', 'http://localhost:3000/sq', 'https://lero-al.vercel.app/sq', 'https://lero.al/uk?next=/uk/x', '']) {
        expect(trustedAppOrigin(redirectTo, env), redirectTo).toBe('https://lero.al')
      }
      // sign-up and recovery: trustedRedirectUrl(emailRedirectTo | redirectTo)
      expect(trustedRedirectUrl('https://evil.example/auth/callback?next=/sq/auth/verified', env)).toBe('https://lero.al/auth/callback?next=/sq/auth/verified')
      expect(trustedRedirectUrl('https://www.lero.al/auth/callback?next=/sq/auth/reset-password', env)).toBe('https://lero.al/auth/callback?next=/sq/auth/reset-password')
      expect(trustedRedirectUrl('http://127.0.0.1:3000/auth/callback', env)).toBe('https://lero.al/auth/callback')
      // the admin's invitation: trustedRedirectUrl(`${trustedAppOrigin(null)}/auth/callback?next=/sq/auth/reset-password`)
      expect(trustedRedirectUrl(`${trustedAppOrigin(null, env)}/auth/callback?next=/sq/auth/reset-password`, env)).toBe('https://lero.al/auth/callback?next=/sq/auth/reset-password')
    }
  })
})
