/**
 * What a visitor sees when Cloudflare's silent check fails on opening a sign-in form (owner, 2026-12-29: the error stood in the form before anything was typed, and no test had seen it).
 * The other tests of the sheet replace `CaptchaWidget` with buttons, and the tests of the widget have no form, so nothing covered the two together. Here the sheet, the widget and
 * `@marsidev/react-turnstile` are the real ones; only Cloudflare's own script (`window.turnstile`) is a double, because Turnstile treats an automated browser as a bot.
 */
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '../../../../../messages/en.json'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'

const sentry = vi.hoisted(() => ({ captureMessage: vi.fn() }))
vi.mock('@sentry/nextjs', () => sentry)
vi.mock('@/lib/auth/browser', () => ({ signIn: vi.fn(), signInWithGoogleIdToken: vi.fn() }))
vi.mock('@/lib/auth/googleIdentity', async (original) => ({ ...(await original<typeof import('@/lib/auth/googleIdentity')>()), loadGoogleIdentity: () => new Promise(() => undefined) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/modules/auth/actions/recovery', () => ({ logPasswordRecoveryRequest: vi.fn() }))
vi.mock('@/modules/auth/actions/captcha', () => ({ signUpWithCaptcha: vi.fn(), requestPasswordResetWithCaptcha: vi.fn() }))
vi.mock('@/modules/auth/actions/explainRefusedSignIn', () => ({ explainRefusedSignIn: vi.fn() }))
vi.mock('@/modules/companies/hooks/useCompanies', () => ({ useCompanies: () => ({ companies: [], refetch: vi.fn() }) }))
vi.mock('@/modules/locations/hooks/useLocations', () => ({ useLocations: () => ({ locations: [] }) }))

import { AuthSheet, type AuthView } from '../AuthSheet'

interface RenderParameters { sitekey: string; callback: (token: string) => void; 'error-callback': (code: string) => void }
const a = en.auth
const cloudflare = { render: vi.fn<(box: HTMLElement, parameters: RenderParameters) => string>(), remove: vi.fn(), reset: vi.fn() }
const check = () => cloudflare.render.mock.lastCall![1]
const fail = (code: string) => act(() => check()['error-callback'](code))
const alertText = () => screen.queryByRole('alert')?.textContent ?? null
const reports = () => sentry.captureMessage.mock.calls.map(([name, context]) => [name, (context as { tags: Record<string, string> }).tags])

async function open(view: AuthView) {
  renderApp(<AuthSheet open onOpenChange={vi.fn()} initialView={view} />)
  await waitFor(() => expect(cloudflare.render).toHaveBeenCalled())
}

beforeEach(() => {
  setViewport(390)
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'test-site-key')
  vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'test-client')   // without it the Google slot shows an alert of its own
  vi.stubGlobal('turnstile', cloudflare)
  cloudflare.render.mockReset().mockReturnValue('widget-1')
  sentry.captureMessage.mockReset()
})
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe.each<AuthView>(['login', 'register', 'register-agent', 'forgot-password'])('the silent check on %s', (view) => {
  it('a failure Cloudflare retries by itself is not shown on opening; one that stays is, and a later success clears it', async () => {
    await open(view)
    expect(check().sitekey).toBe('test-site-key')
    fail('600010')
    expect(alertText()).toBeNull()
    fail('600010')
    expect(alertText()).toBeNull()
    fail('600010')
    expect(alertText()).toBe(a.captcha_error_failed)
    act(() => check().callback('token'))
    expect(alertText()).toBeNull()
  })

  it('a failure no retry can mend is shown at once', async () => {
    await open(view)
    fail('110200')
    expect(alertText()).toBe(a.captcha_error_failed)
  })

  it('the first failure and the one shown reach Sentry with the code of Cloudflare, not every retry', async () => {
    await open(view)
    for (let i = 0; i < 6; i++) fail('600010')
    expect(reports()).toEqual([
      ['turnstile_error', { turnstile_code: '600010', turnstile_action: 'none', turnstile_shown: 'no' }],
      ['turnstile_error', { turnstile_code: '600010', turnstile_action: 'none', turnstile_shown: 'yes' }],
    ])
  })
})

describe('Cloudflare\'s script does not load (an ad blocker, no network, an outage)', () => {
  const scripts = () => [...document.querySelectorAll('script[src^="https://challenges.cloudflare.com/"]')]
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const openWithoutScript = async (view: AuthView) => {
    vi.stubGlobal('turnstile', undefined)
    renderApp(<AuthSheet open onOpenChange={vi.fn()} initialView={view} />)
    await pass(0)
  }
  beforeEach(() => { vi.useFakeTimers(); scripts().forEach((script) => script.remove()) })
  afterEach(() => { vi.useRealTimers() })

  it.each<AuthView>(['login', 'register', 'register-agent', 'forgot-password'])('%s says so after ten seconds, with what to do, and Sentry hears of it once', async (view) => {
    await openWithoutScript(view)
    act(() => { fireEvent.error(scripts()[0]) })
    await pass(9_999)
    expect(alertText()).toBeNull()
    await pass(1)
    expect(alertText()).toBe(a.captcha_error_not_loaded)
    await pass(60_000)
    expect(reports()).toEqual([['turnstile_error', { turnstile_code: 'script', turnstile_action: 'none', turnstile_shown: 'yes' }]])
  })

  it('a script that neither loads nor fails is told of too', async () => {
    await openWithoutScript('login')
    await pass(10_000)
    expect(alertText()).toBe(a.captcha_error_not_loaded)
  })

  it('a failed script is asked for again every eight seconds; once it loads, the check runs, the message goes and the form can be sent', async () => {
    await openWithoutScript('forgot-password')
    const first = scripts()[0]
    act(() => { fireEvent.error(first) })
    expect(scripts()).toEqual([])
    await pass(8_000)
    expect(scripts()).toHaveLength(1)
    expect(scripts()[0]).not.toBe(first)
    await pass(2_000)
    expect(alertText()).toBe(a.captcha_error_not_loaded)
    vi.stubGlobal('turnstile', cloudflare)
    await pass(100)
    act(() => check().callback('token'))
    expect(alertText()).toBeNull()
    expect(screen.getByRole('button', { name: a.forgot_password_submit })).toBeEnabled()
  })

  it('a script that fails again is asked for again each time', async () => {
    await openWithoutScript('login')
    for (let round = 0; round < 3; round++) {
      const [script] = scripts()
      act(() => { fireEvent.error(script) })
      expect(scripts()).toEqual([])
      await pass(8_000)
      expect(scripts()).toHaveLength(1)
      expect(scripts()[0]).not.toBe(script)
    }
  })

  it('a form closed before the retry leaves no failed script behind, so the next one asks for it again', async () => {
    await openWithoutScript('login')
    act(() => { fireEvent.error(scripts()[0]) })
    cleanup()
    await pass(60_000)
    expect(scripts()).toEqual([])
    expect(reports()).toEqual([])
    await openWithoutScript('login')
    expect(scripts()).toHaveLength(1)
  })

  // Task 1276 Revision 1 (Review 1 F1): all widgets of a page have one script, so the form that asked for it may be gone when it fails
  it('a form changed before the script answered still asks for it again, once, and works when it loads', async () => {
    await openWithoutScript('login')
    const first = scripts()[0]
    fireEvent.click(screen.getByRole('button', { name: a.register }))
    await pass(0)
    expect(scripts()).toEqual([first])
    act(() => { fireEvent.error(first) })
    expect(scripts()).toEqual([])
    await pass(8_000)
    expect(scripts()).toHaveLength(1)
    const again = scripts()[0]
    await pass(8_000)
    expect(scripts()).toEqual([again])
    vi.stubGlobal('turnstile', cloudflare)
    await pass(100)
    fireEvent.change(document.getElementById('reg-password')!, { target: { value: 'Passw0rd!' } })
    const send = screen.getByRole('button', { name: a.register })
    expect(send).toBeDisabled()
    act(() => check().callback('token'))
    expect(send).toBeEnabled()
    expect(alertText()).toBeNull()
  })

  it('a script that has loaded is never called missing', async () => {
    renderApp(<AuthSheet open onOpenChange={vi.fn()} initialView="login" />)
    await pass(100)
    expect(cloudflare.render).toHaveBeenCalled()
    await pass(60_000)
    expect(alertText()).toBeNull()
    expect(reports()).toEqual([])
  })
})

it.each(['en', 'it', 'sq', 'uk'])('the text of a missing script is there in %s', (locale) => {
  const texts = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { auth: Record<string, string> }
  expect(texts.auth.captcha_error_not_loaded?.length).toBeGreaterThan(20)
})

it('until the check passes the form cannot be sent, whether the failure is shown or not', async () => {
  await open('forgot-password')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'alba@example.com' } })
  const send = screen.getByRole('button', { name: a.forgot_password_submit })
  expect(send).toBeDisabled()
  fail('600010')
  expect(send).toBeDisabled()
  act(() => check().callback('token'))
  expect(send).toBeEnabled()
})

it('after a success the count starts over: the next check has its own silent retries', async () => {
  await open('login')
  fail('300030'); fail('300030')
  act(() => check().callback('token'))
  fail('300030'); fail('300030')
  expect(alertText()).toBeNull()
  fail('300030')
  expect(alertText()).toBe(a.captcha_error_failed)
})
