/**
 * Supabase Auth's CAPTCHA protection (Task 1134): the setting lives in the dashboard of the project, not in the code, and sign-up and reset leave the human check to
 * Auth (Task 923 R67 (c)). These cases fail whenever it is off. The requests go by plain `fetch` with the public key, so no client library can add or drop a field;
 * every address of a guarded request has no account and every password is one character, so a request that passes the CAPTCHA stops at the password rule and creates
 * nothing. The action cases double the cookie-bound client factory and the request headers only.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createRun, type Run } from '@/tests/integration/fixtures'

const acting = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => acting.client }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ getAll: () => [] }) }))

import { requestPasswordResetWithCaptcha, signUpWithCaptcha } from '@/modules/auth/actions/captcha'

// Cloudflare's published dummy token (https://developers.cloudflare.com/turnstile/troubleshooting/testing/): a real secret refuses it
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'
const ORIGIN = 'http://localhost:3000'
const SHORT_PASSWORD = '1'

/** the public requests the protection guards: [name, path after `/auth/v1/`, body] */
const GUARDED: readonly (readonly [name: string, path: string, body: Record<string, unknown>])[] = [
  ['signup', 'signup', { password: SHORT_PASSWORD }],
  ['recover', 'recover', {}],
  ['resend', 'resend', { type: 'signup' }],
  ['otp', 'otp', { create_user: false }],
  ['password', 'token?grant_type=password', { password: SHORT_PASSWORD }],
]

const TOKENS: readonly (readonly [name: string, fields: Record<string, unknown>])[] = [
  ['none', {}],
  ['dummy', { gotrue_meta_security: { captcha_token: DUMMY_TOKEN } }],
]

let run: Run

beforeAll(() => {
  run = createRun()
})

afterAll(async () => {
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

const address = (tag: string) => `${run.RUN}_${tag}@example.com`

/** one request with the public key, as a script outside the site sends it */
async function ask(path: string, body: Record<string, unknown>) {
  const response = await fetch(`${run.env.url}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: run.env.anonKey, authorization: `Bearer ${run.env.anonKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

describe("Supabase Auth's CAPTCHA protection", () => {
  it('[SEC-1134-AUTH-CAPTCHA-DENY] each guarded request without a token, or with the dummy token, is refused', async () => {
    const answers: Record<string, string> = {}
    const refused: Record<string, string> = {}
    for (const [name, path, body] of GUARDED) {
      for (const [token, fields] of TOKENS) {
        const answer = await ask(path, { email: address(`${name}-${token}`), ...body, ...fields })
        answers[`${name}, token ${token}`] = `${answer.status} ${String(answer.body.error_code)}`
        refused[`${name}, token ${token}`] = '400 captcha_failed'
      }
    }
    expect(answers).toEqual(refused)
  })

  it('[SEC-1134-ACTIONS-DENY] the sign-up and reset actions with the dummy token answer captcha_failed', async () => {
    acting.client = run.anonymousClient()
    const signUp = await signUpWithCaptcha({ email: address('action-signup'), password: SHORT_PASSWORD, captchaToken: DUMMY_TOKEN, emailRedirectTo: `${ORIGIN}/sq/auth/verified` })
    const reset = await requestPasswordResetWithCaptcha({ email: address('action-reset'), captchaToken: DUMMY_TOKEN, redirectTo: `${ORIGIN}/sq/auth/reset-password` })
    const refusal = { ok: false, reason: 'captcha_failed' }
    expect({ signUp, reset }).toEqual({ signUp: refusal, reset: refusal })
  })

  it('[SEC-1134-AUTH-CAPTCHA-ALLOW] the service-role sign-in, the refresh and the Google grant are not refused for a token', async () => {
    // `makeUser` signs in as a service-role caller and fails without a session
    const user = await run.makeUser('captcha')
    expect(user.accessToken.length, 'the service-role password sign-in gives a session').toBeGreaterThan(0)

    // only booleans and the status are asserted: a failure message prints no token
    const refreshed = await ask('token?grant_type=refresh_token', { refresh_token: user.refreshToken })
    expect(refreshed.status, 'the refresh through the public key').toBe(200)
    expect(typeof refreshed.body.access_token, 'a new session').toBe('string')
    expect(typeof refreshed.body.refresh_token === 'string' && refreshed.body.refresh_token !== user.refreshToken, 'with a new refresh token').toBe(true)

    // Auth answers this grant in the OAuth form, so the code is read from either field
    const google = await ask('token?grant_type=id_token', { provider: 'google', id_token: 'x.y.z', nonce: 'n' })
    const code = google.body.error_code ?? google.body.error
    expect(google.status, 'a bogus Google token is refused').toBe(400)
    expect(typeof code, 'with an error code').toBe('string')
    expect(code, 'that is not the CAPTCHA refusal').not.toBe('captcha_failed')
    expect(JSON.stringify(google.body), 'and names no captcha').not.toMatch(/captcha/i)
  })
})
