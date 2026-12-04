/**
 * Synthetic secrets through the real server flows (Task 1126): a password, one-time tokens, session tokens and e-mail addresses made for one run go through the REAL
 * Server Actions and Route Handlers on REAL Supabase Auth and the REAL database of the approved development project, and every outbound channel is read
 * (`outboundCapture.ts`). A secret anywhere its row of `allowed` does not name fails, except an entry of `KNOWN_LEAKS`, each of which is a numbered task.
 * The doubles are the cookie-bound client factory (it returns the client holding the REAL session of the synthetic person, or an anonymous one), the request headers
 * and cookies, and the `resend` sink (no e-mail leaves). Turnstile runs on Cloudflare's published always-pass test secret. A failure message names the secret, never
 * its value. Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { capture, findSecret, secretForms, serverSentryOptions, setMailFailure, startSentryCapture, type Captured, type Channel, type SentMail, type Unit } from '@/tests/integration/outboundCapture'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

const acting = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => acting.client }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ getAll: () => [] }) }))

import * as Sentry from '@sentry/nextjs'
import { NextRequest } from 'next/server'
import { Webhook } from 'standardwebhooks'
import { POST as authEmailHook } from '@/app/api/auth-email-hook/route'
import { GET as authConfirm } from '@/app/auth/confirm/route'
import { requestPasswordResetWithCaptcha, signUpWithCaptcha } from '@/modules/auth/actions/captcha'
import { explainRefusedSignIn } from '@/modules/auth/actions/explainRefusedSignIn'
import { changeCabinetPassword, consumeEmailChangeToken, deleteOwnAccount, initiateEmailChange, resendEmailVerification } from '@/modules/cabinet/actions'
import { sendEmail } from '@/modules/notifications/lib/emails/send'

// Cloudflare's published test keys (https://developers.cloudflare.com/turnstile/troubleshooting/testing/): the always-pass secret and the dummy token
const CLOUDFLARE_TEST = { alwaysPass: '1x0000000000000000000000000000000AA', dummyToken: 'XXXX.DUMMY.TOKEN.XXXX' }
const ORIGIN = 'http://localhost:3000'
const CORPUS = 'free text corpus'
const FAILED_SEND = 'hook recovery, send fails'
const ENV_NAMES = ['RESEND_API_KEY', 'TURNSTILE_SECRET_KEY', 'SUPABASE_EMAIL_HOOK_SECRET'] as const
const previousEnv = new Map(ENV_NAMES.map((name) => [name, process.env[name]]))

// ── the secrets and where each kind may go ────────────────────────────────────

/** the synthetic accounts of the run: every address belongs to one of them */
type Account = 'person' | 'hook' | 'guest'
/** `for`: the one address a one-time secret is mailed to; `null` when it is mailed to nobody */
type Secret = { label: string; value: string } & ({ kind: 'password' | 'session' } | { kind: 'one-time'; for: string | null } | { kind: 'address'; account: Account })

/** the Supabase requests that carry a password */
const PASSWORD_PATHS = /^\/(?:auth\/v1\/(?:token|signup|admin\/users\/[0-9a-f-]+)|rest\/v1\/rpc\/auth_password_matches)$/

/** `owners`: the account of each address; `runners`: the account that runs each flow, where one does */
function allowed(secret: Secret, unit: Unit, supabaseHost: string, owners: ReadonlyMap<string, Account>, runners: ReadonlyMap<string, Account>): boolean {
  const toSupabase = unit.channel === 'fetch' && unit.url?.host === supabaseHost
  switch (secret.kind) {
    case 'password': return toSupabase && PASSWORD_PATHS.test(unit.url!.pathname)
    case 'session': return (toSupabase && unit.part === 'header:authorization') || (unit.channel === 'answer' && unit.part === 'header:set-cookie')
    // a request carries the sha256 of an e-mail change token, never the token: the sha256 is not searched for
    case 'one-time': return (toSupabase && unit.url!.pathname === '/auth/v1/verify') || (unit.channel === 'mail' && unit.part === 'html' && unit.mailTo === secret.for)
    // O1126-5: an address may also be in a mail to an address of its own account, and in the answer to that account's own action
    case 'address': return toSupabase
      || (unit.channel === 'mail' && (unit.part === 'to' || ((unit.part === 'subject' || unit.part === 'html') && owners.get(unit.mailTo!) === secret.account)))
      || (unit.channel === 'answer' && runners.get(unit.flow) === secret.account)
  }
}

interface Finding { flow: string; secret: string; channel: Channel; part: string; destination: string; text: string }

/** every secret found where its row does not allow it */
function search(units: Unit[], secrets: Secret[], supabaseHost: string, runners: ReadonlyMap<string, Account>): Finding[] {
  const owners = new Map(secrets.flatMap((secret) => (secret.kind === 'address' ? [[secret.value, secret.account] as const] : [])))
  const redact = (text: string) => secrets.reduce((out, secret) => {
    const { raw, percent, form, base64, base64url } = secretForms(secret.value)
    return [raw, percent, form, ...base64, ...base64url].reduce((done, needle) => done.split(needle).join(`<${secret.label}>`), out)
  }, text)
  const findings: Finding[] = []
  for (const unit of units) {
    // the corpus lines are written by the test itself: only what they leave in Sentry is judged
    if (unit.flow === CORPUS && unit.channel === 'log') continue
    for (const secret of secrets) {
      if (!findSecret(unit.text, secret.value) || allowed(secret, unit, supabaseHost, owners, runners)) continue
      const destination = unit.url ? redact(`${unit.url.host}${unit.url.pathname}`) : unit.mailTo ? redact(`to ${unit.mailTo}`) : ''
      findings.push({ flow: unit.flow, secret: secret.label, channel: unit.channel, part: unit.part, destination, text: unit.text })
    }
  }
  return findings
}

/** the call site of a log call or its breadcrumb: the text up to its first object (a breadcrumb prints one as `[object Object]`); empty for any other part */
function callSite(finding: Finding): string {
  if (finding.channel !== 'log' && finding.part !== 'breadcrumb') return ''
  const line = finding.part === 'breadcrumb' ? String((JSON.parse(finding.text) as { message?: unknown }).message ?? '') : finding.text
  return line.split(/\{|\n|\[object Object\]/)[0].trim()
}

/** one line per leak, without any value */
function describeFinding(finding: Finding, secrets: Secret[]): string {
  const site = secrets.reduce((line, secret) => line.split(secret.value).join(`<${secret.label}>`), callSite(finding))
  return `${finding.flow} | ${finding.secret} | ${finding.channel}:${finding.part}${finding.destination ? ` ${finding.destination}` : ''}${site ? ` "${site.slice(0, 80)}"` : ''}`
}

// ── the leaks that are already a task (Task 1126, O1126-2): the list only shrinks ──

interface KnownLeak { id: string; task: string; leaks: Record<string, (finding: Finding) => boolean> }

/** one finding exactly: its flow, secret, channel, part and call site (K2's lines carry no object, so their site is the whole line) */
const leak = (flow: string, secret: string, channel: Channel, part: string, site: (text: string) => boolean) => (finding: Finding) =>
  finding.flow === flow && finding.secret === secret && finding.channel === channel && finding.part === part && site(callSite(finding))
const failedSend = (site: string) => site === '[email] Failed to send'
/** a corpus breadcrumb is what the scrubber left of the line, followed by the value: it is matched by what is left, never by the value */
const corpusLine = (prefix: string) => (site: string) => site.startsWith(`${prefix}zzSYN`)

const KNOWN_LEAKS: KnownLeak[] = [
  {
    // send.ts:146 logs the recipient of a send that failed (C-03)
    id: 'K1',
    task: 'Task 1021',
    leaks: {
      'the address in the log of a failed send': leak(FAILED_SEND, 'hook address', 'log', 'error', failedSend),
      'the address in the Sentry breadcrumb of a failed send': leak(FAILED_SEND, 'hook address', 'sentry', 'breadcrumb', failedSend),
    },
  },
  {
    // Sentry's scrubber leaves these free-text forms of a credential (Task 1112 Review 2)
    id: 'K2',
    task: 'Task 1133',
    leaks: {
      'a Bearer token in a Sentry breadcrumb': leak(CORPUS, 'corpus bearer token', 'sentry', 'breadcrumb', corpusLine('Authorization: [redacted] ')),
      'a quoted password with a space in a Sentry breadcrumb': leak(CORPUS, 'corpus password, quoted', 'sentry', 'breadcrumb', corpusLine('password: "[redacted] ')),
      'a password after a semicolon in a Sentry breadcrumb': leak(CORPUS, 'corpus password, after a semicolon', 'sentry', 'breadcrumb', corpusLine('password: [redacted];')),
    },
  },
]

// ── the run ───────────────────────────────────────────────────────────────────

let run: Run
let person: SyntheticUser
let found: Finding[] | null = null

beforeAll(async () => {
  run = createRun()
  process.env.RESEND_API_KEY = `re_synthetic_${randomBytes(8).toString('hex')}`
  process.env.TURNSTILE_SECRET_KEY = CLOUDFLARE_TEST.alwaysPass
  process.env.SUPABASE_EMAIL_HOOK_SECRET = `v1,whsec_${randomBytes(32).toString('base64')}`
  await startSentryCapture()
  person = await run.makeUser('secrets')
})

afterAll(async () => {
  for (const [name, value] of previousEnv) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  if (person) await run.admin.from('email_change_tokens').delete().eq('user_id', person.id)
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

/** a value of this run that cannot be mistaken for anything else */
const marked = (name: string) => `zzSYN${name}${randomBytes(12).toString('hex')}zz`

/** a Send Email Hook request, signed the way Supabase signs it */
function hookRequest(payload: unknown): NextRequest {
  const body = JSON.stringify(payload)
  const id = `msg_${randomUUID()}`
  const now = new Date()
  const signature = new Webhook(process.env.SUPABASE_EMAIL_HOOK_SECRET!.replace(/^v1,/, '')).sign(id, now, body)
  return new NextRequest(`${ORIGIN}/api/auth-email-hook`, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(Math.floor(now.getTime() / 1000)), 'webhook-signature': signature },
  })
}

/** the raw token of the e-mail change link in the mails */
function mailedToken(mails: SentMail[]): string {
  const token = mails.map((mail) => /\/sq\/auth\/confirm-email\?token=([0-9a-f]{64})/.exec(String(mail.html))?.[1]).find(Boolean)
  expect(token, 'a confirmation link was mailed').toBeDefined()
  return token!
}

describe('synthetic secrets leave by no channel they may not use', () => {
  it('[SEC-1126-DETECTOR] each channel reports a planted value in every form, and a capture that records nothing fails', async () => {
    // the Sentry client of the capture runs the options sentry.server.config.ts passes, not a copy of them
    const passed = serverSentryOptions()
    const running = Sentry.getClient()?.getOptions() as Record<string, unknown> | undefined
    for (const name of ['beforeSend', 'beforeSendSpan', 'beforeSendLog', 'dataCollection', 'tracesSampleRate']) {
      expect(passed[name], `sentry.server.config.ts passes ${name}`).toBeDefined()
      expect(running?.[name], `the running client has the ${name} of the config`).toBe(passed[name])
    }

    // characters that make the four forms differ from each other
    const planted = 'zzSYNplanted >>>???~~~ !&=@zz'
    const forms = secretForms(planted)
    const variants = { raw: forms.raw, percent: forms.percent, base64: Buffer.from(planted).toString('base64'), base64url: Buffer.from(planted).toString('base64url') }
    expect(new Set(Object.values(variants)).size, 'the four forms differ').toBe(4)

    vi.stubGlobal('fetch', async () => new Response('ok'))
    process.env.RESEND_API_KEY ||= 're_synthetic'
    try {
      for (const [name, value] of Object.entries(variants)) {
        const channels: [Channel, () => Promise<unknown>][] = [
          ['log', async () => console.log('planted', { value })],
          ['sentry', async () => Sentry.addBreadcrumb({ message: `planted ${value}` })],
          ['fetch', async () => fetch('https://planted.invalid/path', { method: 'POST', headers: { 'x-planted': value }, body: value })],
          ['mail', async () => sendEmail({ to: 'planted@example.com', subject: 'planted', html: `<p>${value}</p>` })],
          ['answer', async () => ({ value })],
        ]
        for (const [channel, plant] of channels) {
          const { units } = await capture(`planted ${name} in ${channel}`, [channel], plant)
          expect(units.some((unit) => unit.channel === channel && findSecret(unit.text, planted)), `${channel} reports the ${name} form`).toBe(true)
        }
        const route = await capture(`planted ${name} in a route answer`, ['answer'], async () => new Response(value, { headers: { 'x-planted': value } }))
        for (const part of ['body', 'header:x-planted']) {
          expect(route.units.some((unit) => unit.channel === 'answer' && unit.part === part && findSecret(unit.text, planted)), `answer ${part} reports the ${name} form`).toBe(true)
        }
      }
    } finally {
      vi.unstubAllGlobals()
    }
    // inside a larger encoded text at any byte offset, and form-encoded in an address
    for (const prefix of ['', 'a', 'ab']) expect(findSecret(Buffer.from(`${prefix}${planted} tail`).toString('base64url'), planted), `inside base64 after ${prefix.length} bytes`).toBe(true)
    expect(findSecret(`https://planted.invalid/?${new URLSearchParams({ q: planted })}`, planted), 'form-encoded').toBe(true)
    expect(findSecret('zzSYNplanted', planted), 'a part of the value is not the value').toBe(false)

    for (const channel of ['log', 'fetch', 'mail'] as const) {
      await expect(capture(`nothing in ${channel}`, [channel], async () => undefined), `a ${channel} capture that records nothing`).rejects.toThrow(`the ${channel} capture recorded nothing`)
    }
  })

  it('[SEC-1126-ROWS] a one-time token or an address mailed to anyone but its own address or account is a finding', async () => {
    const current = `${run.RUN}_row@example.com`
    const changed = `${run.RUN}_row-changed@example.com`
    const other = `${run.RUN}_row-other@example.com`
    const token = marked('row')
    const secrets: Secret[] = [
      { label: 'e-mail change token', kind: 'one-time', value: token, for: changed },
      { label: 'address', kind: 'address', value: current, account: 'person' },
      { label: 'new address', kind: 'address', value: changed, account: 'person' },
      { label: 'other address', kind: 'address', value: other, account: 'guest' },
    ]
    const findingsOf = async (name: string, to: string, html: string) => {
      const { units } = await capture(name, ['mail'], () => sendEmail({ to, subject: 'planted', html }))
      return search(units, secrets, new URL(run.env.url).host, new Map()).map((finding) => `${finding.secret} | ${finding.channel}:${finding.part}`)
    }
    expect(await findingsOf('row: own address', changed, `<p>${token}</p>`), 'the token in the mail to its own address').toEqual([])
    // the new address belongs to the same account, so only the token is a finding
    expect(await findingsOf('row: current address', current, `<p>${token} ${changed}</p>`), 'the token in the mail to the current address').toEqual(['e-mail change token | mail:html'])
    expect(await findingsOf('row: another account', other, `<p>${current}</p>`), 'an address in the mail of another account').toEqual(['address | mail:html'])
  })

  it('[SEC-1126-FLOWS] every flow reaches its outcome and no secret leaves by a channel its row does not allow', async () => {
    const units: Unit[] = []
    const runners = new Map<string, Account>()
    /** `runner`: the account that runs the flow itself; `null` for a caller that is none of them (Supabase's hook, an unknown link) */
    const flow = async <T>(name: string, runner: Account | null, expects: Channel[], act: () => Promise<T>): Promise<Captured<T>> => {
      if (runner) runners.set(name, runner)
      const captured = await capture(name, expects, act)
      units.push(...captured.units)
      return captured
    }

    const address = person.email.toLowerCase()
    const newAddress = `${run.RUN}_changed@example.com`
    const hookAddress = `${run.RUN}_hook@example.com`
    const hookNewAddress = `${run.RUN}_hook-new@example.com`
    const guestAddress = `${run.RUN}_guest@example.com`
    const password = person.password
    const newPassword = `Zz!${marked('new')}9a`
    const wrongPassword = `Zz!${marked('wrong')}9a`
    const guestPassword = `Zz!${marked('guest')}9a`
    const tokenHash = marked('hash')
    const otp = marked('otp')
    // the e-mail change of the hook goes to the new address, so it has values of its own
    const changeTokenHash = marked('changehash')
    const changeOtp = marked('changeotp')
    const unknownTokenHash = marked('unknown')
    const corpus = { bearer: marked('bearer'), quoted: marked('quoted'), semicolon: marked('semicolon') }

    const secrets: Secret[] = [
      { label: 'password', kind: 'password', value: password },
      { label: 'new password', kind: 'password', value: newPassword },
      { label: 'wrong password', kind: 'password', value: wrongPassword },
      { label: 'guest password', kind: 'password', value: guestPassword },
      { label: 'address', kind: 'address', value: address, account: 'person' },
      { label: 'new address', kind: 'address', value: newAddress, account: 'person' },
      { label: 'hook address', kind: 'address', value: hookAddress, account: 'hook' },
      { label: 'hook new address', kind: 'address', value: hookNewAddress, account: 'hook' },
      { label: 'guest address', kind: 'address', value: guestAddress, account: 'guest' },
      { label: 'hook token_hash', kind: 'one-time', value: tokenHash, for: hookAddress },
      { label: 'hook OTP', kind: 'one-time', value: otp, for: hookAddress },
      { label: 'hook e-mail change token_hash', kind: 'one-time', value: changeTokenHash, for: hookNewAddress },
      { label: 'hook e-mail change OTP', kind: 'one-time', value: changeOtp, for: hookNewAddress },
      { label: 'confirm token_hash', kind: 'one-time', value: unknownTokenHash, for: null },
      { label: 'corpus bearer token', kind: 'session', value: corpus.bearer },
      { label: 'corpus password, quoted', kind: 'password', value: corpus.quoted },
      { label: 'corpus password, after a semicolon', kind: 'password', value: corpus.semicolon },
    ]
    const session = (name: string, access: string, refresh: string) => secrets.push({ label: `${name} access token`, kind: 'session', value: access }, { label: `${name} refresh token`, kind: 'session', value: refresh })
    /** the person signs in again (a change ends every session); the new session's tokens are secrets too */
    const signInAgain = async (name: string, email: string) => {
      const again = await run.signIn(email, newPassword)
      expect(again.result.error, `precondition: the sign-in ${name} works`).toBeNull()
      session(name, again.result.data.session!.access_token, again.result.data.session!.refresh_token)
      acting.client = again.client
    }
    session('first', person.accessToken, person.refreshToken)
    acting.client = person.client

    // the refused sign-in sheet, with the right password
    const explained = await flow('refused sign-in, right password', 'person', ['fetch'], () => explainRefusedSignIn({ email: address, password, captchaToken: CLOUDFLARE_TEST.dummyToken }))
    expect(explained.answer).toEqual({ blocked: false })

    // the password change
    const wrong = await flow('password change, wrong current', 'person', ['fetch'], () => changeCabinetPassword({ currentPassword: wrongPassword, newPassword }))
    expect(wrong.answer).toEqual({ ok: false, reason: 'invalid_current' })
    const changed = await flow('password change, right current', 'person', ['fetch', 'mail'], () => changeCabinetPassword({ currentPassword: password, newPassword }))
    expect(changed.answer).toEqual({ ok: true })
    expect(changed.mails.map((mail) => mail.to), 'the password-changed mail').toEqual([person.email])

    // the e-mail change: request, resend, link
    await signInAgain('second', address)
    const requested = await flow('e-mail change, request', 'person', ['fetch', 'mail'], () => initiateEmailChange({ newEmail: newAddress, locale: 'en', currentPassword: newPassword }))
    expect(requested.answer).toEqual({ pendingEmail: newAddress })
    secrets.push({ label: 'e-mail change token', kind: 'one-time', value: mailedToken(requested.mails), for: newAddress })
    const resent = await flow('e-mail change, resend', 'person', ['fetch', 'mail'], () => resendEmailVerification({ locale: 'en' }))
    expect(resent.answer).toEqual({})
    const changeToken = mailedToken(resent.mails)
    secrets.push({ label: 'resent e-mail change token', kind: 'one-time', value: changeToken, for: newAddress })
    const consumed = await flow('e-mail change, link used', 'person', ['fetch'], () => consumeEmailChangeToken(changeToken))
    expect(consumed.answer).toEqual({ success: true })
    expect((await run.admin.auth.admin.getUserById(person.id)).data.user?.email, 'the change is applied').toBe(newAddress)

    // the Send Email Hook, every type, and a send that fails
    const hook = (type: string) => hookRequest({
      user: { id: randomUUID(), email: hookAddress, ...(type === 'email_change' ? { new_email: hookNewAddress } : {}) },
      email_data: {
        token: type === 'email_change' ? changeOtp : otp,
        token_hash: type === 'email_change' ? changeTokenHash : tokenHash,
        redirect_to: `${ORIGIN}/auth/callback`,
        email_action_type: type,
        site_url: ORIGIN,
      },
    })
    for (const type of ['signup', 'recovery', 'magiclink', 'email_change', 'reauthentication']) {
      const sent = await flow(`hook ${type}`, null, ['mail'], () => authEmailHook(hook(type)))
      expect(sent.answer.status, `${type}: accepted`).toBe(200)
      expect(sent.mails.map((mail) => mail.to), `${type}: one mail`).toEqual([type === 'email_change' ? hookNewAddress : hookAddress])
      expect(String(sent.mails[0].html), `${type}: its link or code`).toContain(type === 'reauthentication' ? otp : type === 'email_change' ? changeTokenHash : tokenHash)
    }
    setMailFailure(true)
    try {
      const failed = await flow(FAILED_SEND, null, ['mail', 'log'], () => authEmailHook(hook('recovery')))
      expect(failed.answer.status).toBe(500)
    } finally {
      setMailFailure(false)
    }

    // an unknown confirmation link
    acting.client = run.anonymousClient()
    const confirmed = await flow('confirm, unknown token_hash', null, ['fetch'], () => authConfirm(new NextRequest(`${ORIGIN}/auth/confirm?${new URLSearchParams({ token_hash: unknownTokenHash, type: 'signup', next: '/sq/auth/verified' })}`)))
    expect(confirmed.answer.headers.get('location'), 'the failure redirect').toBe(`${ORIGIN}/sq/auth/verified?error=confirm_failed`)

    // a guest asks for a reset and signs up: whatever Auth answers, the answer is a declared shape
    const reset = await flow('password reset request', 'guest', ['fetch'], () => requestPasswordResetWithCaptcha({ email: guestAddress, captchaToken: CLOUDFLARE_TEST.dummyToken, redirectTo: `${ORIGIN}/sq/auth/reset-password` }))
    expect([{ ok: true }, { ok: false, reason: 'captcha_failed' }, { ok: false, reason: 'reset_failed' }]).toContainEqual(reset.answer)
    const signedUp = await flow('sign-up', 'guest', ['fetch'], () => signUpWithCaptcha({ email: guestAddress, password: guestPassword, captchaToken: CLOUDFLARE_TEST.dummyToken, emailRedirectTo: `${ORIGIN}/sq/auth/verified` }))
    if (signedUp.answer.ok) expect(signedUp.answer).toEqual({ ok: true })
    else expect(['captcha_failed', 'signup_failed']).toContain(signedUp.answer.reason)

    // the deletion of the own account
    await signInAgain('third', newAddress)
    const refused = await flow('account deletion, wrong password', 'person', ['fetch'], () => deleteOwnAccount({ password: wrongPassword }))
    expect(refused.answer.error, 'refused').toBeTruthy()
    const deleted = await flow('account deletion, right password', 'person', ['fetch'], () => deleteOwnAccount({ password: newPassword }))
    expect(deleted.answer).toEqual({})
    expect((await run.admin.auth.admin.getUserById(person.id)).data.user, 'the account is gone').toBeNull()

    // lines no flow writes: free-text forms of a credential
    await flow(CORPUS, null, ['log'], async () => {
      console.error(`Authorization: Bearer ${corpus.bearer}`)
      console.error(`password: "a ${corpus.quoted}"`)
      console.error(`password: ab;${corpus.semicolon}`)
    })

    found = search(units, secrets, new URL(run.env.url).host, runners)
    const unexpected = found.filter((finding) => !KNOWN_LEAKS.some((entry) => Object.values(entry.leaks).some((is) => is(finding))))
    expect([...new Set(unexpected.map((finding) => describeFinding(finding, secrets)))], 'a secret outside its row that no task covers').toEqual([])
  }, 600_000)

  it('[SEC-1126-KNOWN] every known leak names its task and still leaks', () => {
    expect(found, 'the flows ran to their search').not.toBeNull()
    for (const entry of KNOWN_LEAKS) expect(entry.task, `${entry.id} names its task`).toMatch(/^Task \d+$/)
    const gone = KNOWN_LEAKS.flatMap((entry) => Object.entries(entry.leaks)
      .filter(([, is]) => !found!.some(is))
      .map(([name]) => `${entry.id} (${entry.task}): ${name} no longer leaks, remove it from the list`))
    expect(gone).toEqual([])
  })
})
