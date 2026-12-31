/**
 * Task 1277: the logo of a letter is the image the admin saved, and nothing else gets into a letter through that setting.
 *  - [SEC-1277-LETTER-LOGO-ALLOW] AC3: each sender puts the saved logo into its letter once, inside a link to the home page; a logo of Cloudinary comes as PNG.
 *  - [SEC-1277-LETTER-LOGO-DENY] AC4: an address that is not the brand's, or no raster image, gives the word "Lero.al" and no markup.
 *  - AC5: with the settings failing, or silent for longer than a second, every letter still goes out, with the word.
 * The real senders and templates run; the settings, the database, Auth, the mailer and the guards are doubles. Every address is synthetic.
 */
import type * as React from 'react'
import { render } from '@react-email/render'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SITE_URL } from '@/lib/siteUrl'

const state = vi.hoisted(() => ({
  sent: [] as Array<{ to: string; html?: string; react?: unknown }>,
  setting: (async () => '') as () => Promise<string>,
  reads: [] as string[],
}))

vi.mock('@/lib/siteSettings', () => ({ readSiteSettings: () => { state.reads.push('site_settings'); return state.setting().then((value) => ({ logo_url: value })) } }))
vi.mock('@/modules/notifications/lib/emails/send', () => ({ sendEmail: async (letter: { to: string; html?: string; react?: unknown }) => { state.sent.push(letter); return { id: 'm' } } }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let columns = ''
      let unreminded = false
      const rows = () => (table === 'users' ? (unreminded ? [{ id: 'u1' }, { id: 'u2' }] : []) : [{ id: 'row' }])
      const one = () => {
        if (table === 'email_templates') return { key: 'k', locale: 'sq', is_active: true, subject: 's', html_body: '<p>body</p>' }
        return columns === 'status' ? { status: 'pending' } : { user_id: 'reporter', listings: { user_id: 'owner', title: 'Flat', slug: 'flat' } }
      }
      const chain = {
        select: (wanted = '') => { columns = wanted; return chain },
        insert: async () => ({ error: null }),
        update: () => chain,
        eq: () => chain,
        is: (column: string) => { if (column === 'inactivity_warning_sent_at') unreminded = true; return chain },
        not: () => chain,
        or: () => chain,
        limit: () => chain,
        single: async () => ({ data: one(), error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ data: rows(), error: null }),
      }
      return chain
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'person@example.com' } }, error: null }) } },
  }),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => ({ id: 'staff' }) }))
vi.mock('@/lib/auth/blockCheck', () => ({ getBlockedError: async () => null }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => ({ ok: true, role: 'admin' }) }))
vi.mock('@/lib/auth/permissions', () => ({ hasPermission: async () => true }))
vi.mock('@/modules/notifications/lib/createNotification', () => ({ createNotification: async () => {} }))
vi.mock('@/lib/cron/verifyCronRequest', () => ({ verifyCronRequest: () => ({ ok: true }) }))

import { POST as authHook } from '@/app/api/auth-email-hook/route'
import { POST as inactivity } from '@/app/api/cron/inactivity/route'
import { updateReportStatusAction } from '@/modules/listings/actions/reportListing'
import { sendContactInquiryNotification, sendContactInquiryReply } from '../contactInquiry'
import { sendEmailChangeEmails } from '../emailChange'
import { sendPasswordChangedEmail } from '../passwordChanged'
import { sendTemplatedEmail } from '../../sendTemplatedEmail'

const TO = 'person@example.com'
const ACTION = 'https://action.example/go'
const MEDIA = 'https://media.lero.al'
const MEDIA_LOGO = `${MEDIA}/general-media/logo.png`
const CLOUD = 'https://res.cloudinary.com/test-cloud'
const CLOUD_LOGO = `${CLOUD}/image/upload/v1/brand/logo.svg`
const HOSTILE_TAIL = '"><a href="https://evil.example">x</a>'

const hook = (type: string) => authHook(new NextRequest(`${SITE_URL}/api/auth-email-hook`, {
  method: 'POST',
  body: JSON.stringify({ user: { id: 'u', email: TO }, email_data: { token: '123456', token_hash: 'h', redirect_to: SITE_URL, email_action_type: type } }),
}))

/** every sender of a letter, with the number of letters one call of it sends */
const SENDERS: Record<string, { letters: number; send: () => Promise<unknown> }> = {
  'a template of the database': { letters: 1, send: () => sendTemplatedEmail({ key: 'k', to: TO, userId: 'u' }) },
  'the two letters of an address change': { letters: 2, send: () => sendEmailChangeEmails({ userId: 'u', oldEmail: TO, newEmail: 'new@example.com', verificationUrl: ACTION, locale: 'sq' }) },
  'the contact notification': { letters: 1, send: () => sendContactInquiryNotification({ to: TO, replyTo: TO, name: 'A', email: TO, topic: 't', displaySubject: 's', message: 'm' }) },
  'the contact reply': { letters: 1, send: () => sendContactInquiryReply({ to: TO, fromMailbox: 'support@example.com', displaySubject: 's', replyBody: 'r' }) },
  'the password change': { letters: 1, send: () => sendPasswordChangedEmail({ to: TO }) },
  'the answer to a report': { letters: 1, send: () => updateReportStatusAction('r1', 'resolved', '') },
  'the inactivity reminder': { letters: 2, send: () => inactivity(new NextRequest(`${SITE_URL}/api/cron/inactivity`, { method: 'POST' })) },
  'the hook, signup': { letters: 1, send: () => hook('signup') },
  'the hook, invite': { letters: 1, send: () => hook('invite') },
  'the hook, recovery': { letters: 1, send: () => hook('recovery') },
  'the hook, magic link': { letters: 1, send: () => hook('magiclink') },
  'the hook, address change': { letters: 1, send: () => hook('email_change') },
  'the hook, reauthentication': { letters: 1, send: () => hook('reauthentication') },
}
const NAMES = Object.keys(SENDERS)
/** one letter drawn by React and one written as text */
const BOTH_KINDS = ['the password change', 'a template of the database']

const sentHtml = () => Promise.all(state.sent.map(async (letter) => letter.html ?? render(letter.react as React.ReactElement)))

async function lettersOf(name: string): Promise<string[]> {
  await SENDERS[name].send()
  const letters = await sentHtml()
  expect(letters).toHaveLength(SENDERS[name].letters)
  return letters
}

const documentOf = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const imagesOf = (html: string) => [...documentOf(html).querySelectorAll('img')].map((img) => ({ src: img.getAttribute('src'), alt: img.getAttribute('alt'), link: img.closest('a')?.getAttribute('href') }))
const homeLinksOf = (html: string) => [...documentOf(html).querySelectorAll('a')].filter((a) => a.getAttribute('href') === SITE_URL).map((a) => a.textContent)

/** the word stands where the image would: in the head of the letter and in its footer line, both linked to the home page */
function expectTheWord(html: string) {
  expect(imagesOf(html)).toEqual([])
  expect(homeLinksOf(html)).toEqual(['Lero.al', 'Lero.al'])
}

let logged: ReturnType<typeof vi.spyOn>[] = []

beforeEach(() => {
  state.sent = []
  state.reads = []
  state.setting = async () => ''
  vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'test-cloud')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://action.example')
  vi.stubEnv('SUPABASE_EMAIL_HOOK_SECRET', '')
  logged = [vi.spyOn(console, 'error').mockImplementation(() => {}), vi.spyOn(console, 'warn').mockImplementation(() => {}), vi.spyOn(console, 'info').mockImplementation(() => {})]
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('AC3: the saved logo is in the letter', () => {
  // the cases of AC3 and AC5 are made from this list, so a sender that leaves it would take its cases with it (Task 1277 Revision 1, R1-2)
  it('every sender of a letter is held by name', () => {
    expect(NAMES).toEqual([
      'a template of the database',
      'the two letters of an address change',
      'the contact notification',
      'the contact reply',
      'the password change',
      'the answer to a report',
      'the inactivity reminder',
      'the hook, signup',
      'the hook, invite',
      'the hook, recovery',
      'the hook, magic link',
      'the hook, address change',
      'the hook, reauthentication',
    ])
  })

  it.each(NAMES)('[SEC-1277-LETTER-LOGO-ALLOW] %s carries it once, linked to the home page', async (name) => {
    state.setting = async () => MEDIA_LOGO
    for (const html of await lettersOf(name)) {
      expect(imagesOf(html)).toEqual([{ src: MEDIA_LOGO, alt: 'Lero.al', link: SITE_URL }])
      expect(homeLinksOf(html)).toEqual(['', 'Lero.al'])
    }
    // one read for one call of the sender, whatever the number of its letters
    expect(state.reads).toEqual(['site_settings'])
  })

  it.each(BOTH_KINDS)('[SEC-1277-LETTER-LOGO-ALLOW] %s: a logo of Cloudinary is asked for as PNG', async (name) => {
    state.setting = async () => CLOUD_LOGO
    const [html] = await lettersOf(name)
    expect(imagesOf(html).map((image) => image.src)).toEqual([`${CLOUD}/image/upload/h_96,f_png/v1/brand/logo.svg`])
  })

  it.each(['logo.PNG', 'logo.jpg', 'a/logo.jpeg', 'logo.gif'])('[SEC-1277-LETTER-LOGO-ALLOW] a file of the brand folder named %s is taken', async (file) => {
    state.setting = async () => `${MEDIA}/general-media/${file}`
    const [html] = await lettersOf('the password change')
    expect(imagesOf(html).map((image) => image.src)).toEqual([`${MEDIA}/general-media/${file}`])
  })

  it('an unsigned call of the hook reads no setting and sends nothing', async () => {
    vi.stubEnv('SUPABASE_EMAIL_HOOK_SECRET', ['v1', `whsec_${Buffer.from('synthetic-test-value-0123456789').toString('base64')}`].join(','))
    const response = await hook('signup')
    expect(response.status).toBe(401)
    expect(state.reads).toEqual([])
    expect(state.sent).toEqual([])
  })
})

const REFUSED: Array<[string, string]> = [
  ['an image of another host', 'https://evil.example/logo.png'],
  ["a user's photo", `${MEDIA}/0b1c2d3e/listings/11111111-2222-3333-4444-555555555555/full.jpg`],
  ['an image of another Cloudinary account', 'https://res.cloudinary.com/other-cloud/image/upload/logo.png'],
  ['an SVG of the media host', `${MEDIA}/general-media/logo.svg`],
  ['a WebP of the media host', `${MEDIA}/general-media/logo.webp`],
  ['a data address', 'data:image/png;base64,AAAA'],
  ['an empty value', ''],
  ['a quote mark on the media host', `${MEDIA}/general-media/logo.png${HOSTILE_TAIL}`],
  ['a quote mark on Cloudinary', `${CLOUD}/image/upload/logo.png${HOSTILE_TAIL}`],
  ['a Cloudinary address that takes no transformation', `${CLOUD}/image/fetch/logo.svg`],
]

describe('AC4: nothing else is in the letter', () => {
  it.each(REFUSED)('[SEC-1277-LETTER-LOGO-DENY] %s gives the word and no markup', async (_what, value) => {
    for (const name of BOTH_KINDS) {
      state.sent = []
      state.setting = async () => value
      const [html] = await lettersOf(name)
      expectTheWord(html)
      expect(html).not.toContain('evil.example')
    }
  })

  it('[SEC-1277-LETTER-LOGO-DENY] the frames written as text escape the address they are given', async () => {
    const { letterLogoHtml } = await import('../letterParts')
    const hostile = `${MEDIA_LOGO}${HOSTILE_TAIL}`
    const html = letterLogoHtml(hostile)
    expect(documentOf(html).querySelectorAll('a')).toHaveLength(1)
    expect(imagesOf(html).map((image) => image.src)).toEqual([hostile])
  })
})

describe('AC5: the letter does not wait for the settings', () => {
  it.each(NAMES)('%s goes out with the word when the settings cannot be read', async (name) => {
    state.setting = () => Promise.reject(new Error('site_settings read failed'))
    for (const html of await lettersOf(name)) expectTheWord(html)
    expect(state.reads).toEqual(['site_settings'])
    // nothing of the failure, the letter or its address is written to a log
    const lines = JSON.stringify(logged.flatMap((spy) => spy.mock.calls))
    expect(lines).not.toContain('site_settings read failed')
    expect(lines).not.toContain(TO)
  })

  it.each(NAMES)('%s goes out with the word after one second of silence', async (name) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    state.setting = () => new Promise<string>(() => {})
    const sending = SENDERS[name].send()
    while (state.reads.length === 0 && state.sent.length === 0) await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(999)
    expect(state.sent).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await sending
    vi.useRealTimers()
    const letters = await sentHtml()
    expect(letters).toHaveLength(SENDERS[name].letters)
    for (const html of letters) expectTheWord(html)
  })

  it('the time limit of a read that answered is cleared', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    state.setting = async () => MEDIA_LOGO
    await SENDERS['the password change'].send()
    expect(state.reads).toEqual(['site_settings'])
    expect(vi.getTimerCount()).toBe(0)
  })
})
