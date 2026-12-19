// @vitest-environment node
/**
 * Security (Task 923 Revision 7, findings S5 / S14): /auth/confirm (GET opens the confirmation page, POST of its form verifies; owner, 2026-12-13).
 * It must never redirect off the site, must refuse an unknown token type, must not log a person in without a valid one-time token, and must write no profile row with the session
 * (Task 956 AC15: no permissive INSERT policy exists on `users`, `handle_new_user` makes the row), whatever the sign-up metadata says; the company of a new agent is the service role's write.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let verifyResult: { error: unknown; data: { user: { id: string; user_metadata?: Record<string, unknown> } | null } } = { error: null, data: { user: { id: 'u1', user_metadata: {} } } }
const verified: { token_hash: string; type: string }[] = []
const writes: { table: string; op: string; values: unknown; filters: unknown[] }[] = []
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { verifyOtp: async (a: { token_hash: string; type: string }) => { verified.push(a); return verifyResult } },
    from: (table: string) => {
      const rec = { table, op: '', values: undefined as unknown, filters: [] as unknown[] }
      const chain: Record<string, unknown> = {}
      chain.upsert = (v: unknown) => { rec.op = 'upsert'; rec.values = v; writes.push(rec); return Promise.resolve({}) }
      chain.insert = (v: unknown) => { rec.op = 'insert'; rec.values = v; writes.push(rec); return Promise.resolve({}) }
      chain.update = (v: unknown) => { rec.op = 'update'; rec.values = v; writes.push(rec); return chain }
      chain.eq = (...a: unknown[]) => { rec.filters.push(a); return chain }
      chain.is = (...a: unknown[]) => { rec.filters.push(a); return Promise.resolve({}) }
      return chain
    },
  }),
}))
// Task 956: a session may not write `users.company_id` (the column grant is revoked by hardening v8b); the write is the server's, through the service role
const adminWrites: { table: string; op: string; values: unknown; filters: unknown[] }[] = []
// Task 949 Revision 1 (R1-2): the service role reads the company the sign-up names before it links it; this is what that read answers, and what it asked
let companyRead: { data: { id: string } | null; error: unknown } = { data: { id: 'c-7' }, error: null }
const adminReads: { table: string; columns: string; filters: unknown[] }[] = []
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rec = { table, op: '', values: undefined as unknown, filters: [] as unknown[] }
      const chain: Record<string, unknown> = {}
      chain.select = (columns: string) => { adminReads.push({ table, columns, filters: rec.filters }); return chain }
      chain.in = (...a: unknown[]) => { rec.filters.push(a); return chain }
      chain.maybeSingle = () => Promise.resolve(companyRead)
      chain.update = (v: unknown) => { rec.op = 'update'; rec.values = v; adminWrites.push(rec); return chain }
      chain.upsert = (v: unknown) => { rec.op = 'upsert'; rec.values = v; adminWrites.push(rec); return Promise.resolve({ error: null }) }
      chain.insert = (v: unknown) => { rec.op = 'insert'; rec.values = v; adminWrites.push(rec); return Promise.resolve({ error: null }) }
      chain.eq = (...a: unknown[]) => { rec.filters.push(a); return chain }
      chain.is = (...a: unknown[]) => { rec.filters.push(a); return Promise.resolve({ error: null }) }
      return chain
    },
  }),
}))

import { GET, POST } from '../route'

const ORIGIN = 'https://lero.al'
const BS = String.fromCharCode(92)
// The link of the e-mail (GET) only opens the page with the button; the button's form (POST, same origin) spends the one-time token: a mail scanner that opens the link
// first spends nothing (Supabase, "Email prefetching": https://supabase.com/docs/guides/auth/auth-email-templates; owner, 2026-12-13).
const formOf = (qs: string, url = `${ORIGIN}/auth/confirm`, headers: Record<string, string> = { origin: ORIGIN }) =>
  new NextRequest(url, { method: 'POST', body: new URLSearchParams(qs), headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } })
const get = (qs: string) => POST(formOf(qs))
const location = (r: Response) => new URL(r.headers.get('location') ?? '', ORIGIN)

describe('the link of the e-mail spends no token', () => {
  it.each(['signup', 'invite', 'recovery', 'magiclink', 'email_change', 'email'])('GET with a %s token opens the confirmation page and verifies nothing', async (type) => {
    const res = await GET(new NextRequest(`${ORIGIN}/auth/confirm?token_hash=abc123&type=${type}&next=${encodeURIComponent('/en/cabinet')}`))
    expect(verified).toEqual([])
    expect(res.headers.get('set-cookie')).toBeNull()
    const to = location(res)
    expect(to.origin + to.pathname).toBe(`${ORIGIN}/en/auth/verified`)
    expect(Object.fromEntries(to.searchParams)).toEqual({ token_hash: 'abc123', type, next: '/en/cabinet' })
  })

  it('GET with an attack in next keeps the page on this site and a safe next', async () => {
    const to = location(await GET(new NextRequest(`${ORIGIN}/auth/confirm?token_hash=h&type=signup&next=${encodeURIComponent('//evil.example')}`)))
    expect(to.host).toBe('lero.al')
    expect(to.searchParams.get('next')).toBe('/sq/auth/verified')
    expect(verified).toEqual([])
  })

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['no Origin', {}],
    ['the null origin', { origin: 'null' }],
    ['another site that the browser names in Sec-Fetch-Site', { origin: 'null', 'sec-fetch-site': 'cross-site' }],
    ['a sibling subdomain (same-site is not same-origin)', { origin: 'null', 'sec-fetch-site': 'same-site' }],
    ['a link typed or bookmarked (none)', { origin: 'null', 'sec-fetch-site': 'none' }],
    ['this Origin but another site in Sec-Fetch-Site', { origin: ORIGIN, 'sec-fetch-site': 'cross-site' }],
  ])('POST from %s is refused with 403 and verifies nothing (login CSRF)', async (_label, headers) => {
    const res = await POST(formOf('token_hash=h&type=magiclink&next=/en/cabinet', `${ORIGIN}/auth/confirm`, headers))
    expect(res.status).toBe(403)
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(verified).toEqual([])
  })

  // The page that posts here sends no Referer (`Referrer-Policy: no-referrer`, src/lib/security/headers.ts), so a browser sends `Origin: null` with its form
  // (Fetch Standard, "Origin header": for "no-referrer", "Set serializedOrigin to `null`"; Chromium, 2026-12-14: `Origin: null`, `Sec-Fetch-Site: same-origin`).
  // Sec-Fetch-Site is the primary signal, the Origin header its fallback (OWASP CSRF Prevention Cheat Sheet, "Fetch Metadata headers").
  it('POST of the confirmation page as a browser sends it (Origin null, Sec-Fetch-Site same-origin) verifies the token', async () => {
    const res = await POST(formOf('token_hash=h&type=signup&next=/en/cabinet', `${ORIGIN}/auth/confirm`, { origin: 'null', 'sec-fetch-site': 'same-origin' }))
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(`${ORIGIN}/en/cabinet`)
    expect(verified).toEqual([{ token_hash: 'h', type: 'signup' }])
  })

  it('POST redirects with 303, so the browser follows with GET', async () => {
    expect((await get('token_hash=h&type=magiclink&next=/en/cabinet')).status).toBe(303)
    verifyResult = { error: { message: 'expired' }, data: { user: null } }
    expect((await get('token_hash=h&type=magiclink')).status).toBe(303)
  })
})

beforeEach(() => {
  verifyResult = { error: null, data: { user: { id: 'u1', user_metadata: {} } } }
  verified.length = 0
  writes.length = 0
  adminWrites.length = 0
  adminReads.length = 0
  companyRead = { data: { id: 'c-7' }, error: null }
  // Task 984: the redirects take the canonical origin of the configuration; these cases run as production (O984-3)
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://lero.al')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('redirect target', () => {
  it('a good token goes to the requested path of this site', async () => {
    const res = await get('token_hash=h&type=magiclink&next=/en/cabinet')
    expect(location(res).href).toBe(`${ORIGIN}/en/cabinet`)
  })

  it('with no next it goes to the default "verified" page', async () => {
    expect(location(await get('token_hash=h&type=signup')).pathname).toBe('/sq/auth/verified')
  })

  it.each([['@evil.example'], ['.evil.example'], ['//evil.example'], [`/${BS}evil.example`], ['https://evil.example'], ['javascript:alert(1)']])('never leaves the site for next=%j', async (next) => {
    const res = await get(`token_hash=h&type=magiclink&next=${encodeURIComponent(next)}`)
    expect(location(res).host).toBe('lero.al')
  })

  it('a failed verification goes to the site failure page, also with an attack in next', async () => {
    verifyResult = { error: { message: 'expired' }, data: { user: null } }
    const res = await get(`token_hash=h&type=magiclink&next=${encodeURIComponent('@evil.example')}`)
    expect(location(res).host).toBe('lero.al')
    expect(location(res).searchParams.get('error')).toBe('confirm_failed')
  })
})

describe('token and type', () => {
  it.each([['type=magiclink'], ['token_hash=h'], ['token_hash=&type=magiclink'], ['token_hash=h&type=admin'], ['token_hash=h&type=__proto__'], ['token_hash=h&type=MAGICLINK']])('refuses %s without calling Supabase', async (qs) => {
    const res = await get(qs)
    expect(location(res).searchParams.get('error')).toBe('auth_callback_failed')
    expect(verified).toEqual([])
    expect(writes).toEqual([])
  })

  it.each(['signup', 'invite', 'recovery', 'magiclink', 'email_change', 'email'])('verifies a %s token once, with the hash from the link', async (type) => {
    await get(`token_hash=abc123&type=${type}`)
    expect(verified).toEqual([{ token_hash: 'abc123', type }])
  })

  it('a rejected token creates no profile and sets no session', async () => {
    verifyResult = { error: { message: 'invalid' }, data: { user: null } }
    const res = await get('token_hash=bad&type=magiclink')
    expect(writes).toEqual([])
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})

// Task 956 AC15 (Review 4): `users` has no permissive INSERT policy (only the RESTRICTIVE `blocked_account_no_insert`), so the session upsert of this route never wrote a row; the profile row is made by
// public.handle_new_user() (trigger on_auth_user_created on auth.users). The route writes nothing into `users` with the session. The only write is the company of a new agent, through the service role.
describe('the profile after a good token', () => {
  it.each([
    ['a self-chosen role, verification and type', { role: 'admin', is_verified: true, user_type: 'agent', full_name: 'Alba' }],
    ['an unknown preferred locale', { preferred_locale: 'xx<script>' }],
    ['a supported preferred locale', { preferred_locale: 'uk' }],
    ['no metadata', {}],
  ])('writes no row of any table with the session, whatever the metadata says (%s)', async (_label, user_metadata) => {
    verifyResult = { error: null, data: { user: { id: 'u1', user_metadata } } }
    await get('token_hash=h&type=signup')
    expect(writes, 'the session client is asked for no insert, no upsert and no update').toEqual([])
    expect(adminWrites, 'nothing needs the service role either').toEqual([])
  })

  it('redirects to the requested page after a good token whatever the profile does', async () => {
    verifyResult = { error: null, data: { user: { id: 'u1', user_metadata: { full_name: 'Alba' } } } }
    const res = await get('token_hash=h&type=signup&next=/en/cabinet')
    expect(location(res).href).toBe(`${ORIGIN}/en/cabinet`)
  })

  // Task 956 AC4: the company of a new agent is written by the server (service role) on the person's own row and only while it is empty; the session writes no company
  it('the company from the metadata is written through the service role, on the own row, only while empty', async () => {
    verifyResult = { error: null, data: { user: { id: 'u1', user_metadata: { company_id: 'c-7' } } } }
    await get('token_hash=h&type=signup')
    expect(adminWrites).toEqual([{ table: 'users', op: 'update', values: { company_id: 'c-7' }, filters: [['id', 'u1'], ['company_id', null]] }])
    expect(writes, 'the session client writes nothing into users').toEqual([])
  })

  it('without a company in the metadata the service role writes nothing', async () => {
    verifyResult = { error: null, data: { user: { id: 'u1', user_metadata: { full_name: 'Alba' } } } }
    await get('token_hash=h&type=signup')
    expect(adminWrites).toEqual([])
    expect(adminReads, 'and reads no company').toEqual([])
  })
})

// Task 949 Revision 1 (R1-2, AC6): the browser chooses `company_id` in the sign-up call, so the id of a hidden company (Pending, Rejected, Suspended, Archived) must not link a person to it.
// The service role reads the company with the listed statuses first; the update runs only on a row.
describe('[SEC-949-JOIN-DENY] the company of a sign-up is linked only when it is listed', () => {
  const named = () => { verifyResult = { error: null, data: { user: { id: 'u1', user_metadata: { company_id: 'c-7' } } } } }

  it('the read asks for the id of the named company with the status in active and verified', async () => {
    named()
    await get('token_hash=h&type=signup')
    expect(adminReads).toEqual([{ table: 'companies', columns: 'id', filters: [['id', 'c-7'], ['status', ['active', 'verified']]] }])
  })

  it('a row of the read: the update runs as before, on the own row and only while empty', async () => {
    named()
    companyRead = { data: { id: 'c-7' }, error: null }
    await get('token_hash=h&type=signup')
    expect(adminWrites).toEqual([{ table: 'users', op: 'update', values: { company_id: 'c-7' }, filters: [['id', 'u1'], ['company_id', null]] }])
  })

  it('no row (a hidden or an unknown company): nothing is written, and the sign-up still succeeds', async () => {
    named()
    companyRead = { data: null, error: null }
    const res = await get('token_hash=h&type=signup&next=/en/cabinet')
    expect(adminWrites).toEqual([])
    expect(location(res).href).toBe(`${ORIGIN}/en/cabinet`)
  })

  it('an error of the read: nothing is written', async () => {
    named()
    companyRead = { data: null, error: { code: 'XX000', message: 'boom' } }
    await get('token_hash=h&type=signup')
    expect(adminWrites).toEqual([])
  })

  it('an error of the read with a row in the answer still writes nothing', async () => {
    named()
    companyRead = { data: { id: 'c-7' }, error: { code: 'XX000', message: 'boom' } }
    await get('token_hash=h&type=signup')
    expect(adminWrites).toEqual([])
  })
})

// Task 984 AC3: the origin of every redirect is the canonical origin of the configuration, never the request's host
describe('the origin of the redirect', () => {
  const foreign = (qs: string) => [
    formOf(qs, 'https://evil.example/auth/confirm'),
    formOf(qs, 'http://localhost:3000/auth/confirm', { origin: ORIGIN, 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' }),
    formOf(qs, 'https://lero-al.vercel.app/auth/confirm', { origin: ORIGIN, host: 'evil.example' }),
  ]
  const raw = (r: Response) => r.headers.get('location') ?? ''

  it('[SEC-984-CONFIRM-HOST-DENY] a good token, a bad one and none redirect on https://lero.al whatever host the request names', async () => {
    for (const request of foreign('token_hash=h&type=magiclink&next=/en/cabinet')) {
      verifyResult = { error: null, data: { user: { id: 'u1', user_metadata: {} } } }
      expect(raw(await POST(request)), request.url).toBe('https://lero.al/en/cabinet')
    }
    for (const request of foreign('token_hash=h&type=magiclink&next=/uk/x')) {
      verifyResult = { error: { message: 'expired' }, data: { user: null } }
      expect(raw(await POST(request)), request.url).toBe('https://lero.al/uk/auth/verified?error=confirm_failed')
    }
    for (const request of foreign('next=/it/x')) {
      expect(raw(await POST(request)), request.url).toBe('https://lero.al/it/auth/login?error=auth_callback_failed')
    }
    for (const url of ['https://evil.example/auth/confirm?next=/it/x', 'https://lero-al.vercel.app/auth/confirm?token_hash=h&type=magiclink&next=/uk/x']) {
      expect(new URL(raw(await GET(new NextRequest(url, { headers: { host: 'evil.example' } })))).host, url).toBe('lero.al')
    }
    // `next` is still judged against the canonical origin: an absolute address on the request's host is refused
    const [onEvil] = foreign(`token_hash=h&type=magiclink&next=${encodeURIComponent('https://evil.example/en/cabinet')}`)
    verifyResult = { error: null, data: { user: { id: 'u1', user_metadata: {} } } }
    expect(raw(await POST(onEvil))).toBe('https://lero.al/sq/auth/verified')
  })

  it.each([
    ['a preview (no sign-in, O984-2)', { VERCEL_ENV: 'preview', VERCEL_URL: 'lero-al-abc123-team.vercel.app' }],
    ['production with another site URL', { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://staging.lero.al' }],
    ['a production target that differs', { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'preview' }],
    ['an unknown VERCEL_ENV', { VERCEL_ENV: 'staging' }],
  ])('[SEC-984-CONFIRM-NONE] %s: 500 with no Location and no cookie, and no token is verified', async (_label, env) => {
    vi.unstubAllEnvs()
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    for (const qs of ['token_hash=h&type=magiclink&next=/en/cabinet', 'next=/en/x']) {
      for (const res of [await GET(new NextRequest(`https://lero.al/auth/confirm?${qs}`)), await POST(formOf(qs))]) {
        expect(res.status).toBe(500)
        expect(res.headers.get('location')).toBeNull()
        expect(res.headers.get('set-cookie')).toBeNull()
      }
    }
    expect(verified).toEqual([])
    expect(adminWrites).toEqual([])
  })

  it('[SEC-984-CONFIRM-NONE] a production build without a loopback site URL (no VERCEL_ENV) answers 500', async () => {
    vi.unstubAllEnvs()
    vi.stubEnv('VERCEL_ENV', undefined)
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://lero.al')
    for (const res of [await GET(new NextRequest('https://lero.al/auth/confirm?token_hash=h&type=magiclink')), await POST(formOf('token_hash=h&type=magiclink'))]) {
      expect(res.status).toBe(500)
      expect(res.headers.get('location')).toBeNull()
    }
    expect(verified).toEqual([])
  })
})
