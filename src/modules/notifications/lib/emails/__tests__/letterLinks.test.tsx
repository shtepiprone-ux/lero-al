/**
 * Task 1277: every letter leads only to pages the site has, ends with the footer line of the owner and holds no text too pale to read.
 *  - AC1: every address of the site in every letter is a page file of the site, or a page of the CMS the site's footer links to; a letter with no link fails.
 *  - AC2: the footer line is "Kontakt", "Politika e privatësisë", "© <year> Lero.al", with its three links.
 *  - AC6: the button after a password change and the button of the inactivity reminder open the sign-in.
 *  - AC7: the answer to a report links to the contact page and names no help page.
 *  - AC8: no letter holds the pale grey #a1a1aa.
 * The real senders and templates run; the database, Auth, the mailer, the settings and the cron secret check are doubles.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as React from 'react'
import { render } from '@react-email/render'
import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { SITE_URL } from '@/lib/siteUrl'

const state = vi.hoisted(() => ({ sent: [] as Array<{ to: string; html?: string; react?: unknown }> }))

vi.mock('@/lib/siteSettings', () => ({ readSiteSettings: async () => ({}) }))
vi.mock('@/modules/notifications/lib/emails/send', () => ({ sendEmail: async (letter: { to: string; html?: string; react?: unknown }) => { state.sent.push(letter); return { id: 'm' } } }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let unreminded = false
      const chain = {
        select: () => chain,
        update: () => chain,
        eq: () => chain,
        is: (column: string) => { if (column === 'inactivity_warning_sent_at') unreminded = true; return chain },
        not: () => chain,
        or: () => chain,
        limit: () => chain,
        single: async () => ({ data: { key: 'k', locale: 'sq', is_active: true, subject: 's', html_body: '<p>body</p>' }, error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ data: table === 'users' && unreminded ? [{ id: 'u1' }] : [], error: null }),
      }
      return chain
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'person@example.com' } }, error: null }) } },
  }),
}))
vi.mock('@/lib/cron/verifyCronRequest', () => ({ verifyCronRequest: () => ({ ok: true }) }))

import { POST as authHook } from '@/app/api/auth-email-hook/route'
import { POST as inactivity } from '@/app/api/cron/inactivity/route'
import { sendContactInquiryNotification, sendContactInquiryReply } from '../contactInquiry'
import { sendEmailChangeEmails } from '../emailChange'
import { InactivityFinalEmail } from '../InactivityFinalEmail'
import { InactivityWarningEmail } from '../InactivityWarningEmail'
import { MagicLinkEmail } from '../MagicLinkEmail'
import { PasswordChangedEmail } from '../PasswordChangedEmail'
import { ReauthEmail } from '../ReauthEmail'
import { RecoveryEmail } from '../RecoveryEmail'
import { ReporterNotificationEmail } from '../ReporterNotificationEmail'
import { sendTemplatedEmail } from '../../sendTemplatedEmail'
import { VerifyEmail } from '../VerifyEmail'

const LOCALES = ['sq', 'en', 'uk', 'it'] as const
/** the address a caller hands to a letter (a link with a token): not one the letter writes itself */
const ACTION = 'https://action.example/go'
const TO = 'person@example.com'
const NBSP = String.fromCharCode(0xa0)

const documentOf = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const textOf = (html: string) => (documentOf(html).body.textContent ?? '').replace(/\s+/g, ' ').trim()
const linksOf = (html: string) => [...documentOf(html).querySelectorAll('a')].map((a) => ({ text: a.textContent ?? '', href: a.getAttribute('href') ?? '' }))
/** the links a letter writes itself: every one outside the origin of the address its caller hands to it */
const ownLinksOf = (html: string) => linksOf(html).filter((link) => new URL(link.href).origin !== new URL(ACTION).origin)

// The pages of the site: every `page.tsx` under `(site)` with no dynamic segment, and the information pages of the footer, which the CMS page draws.
const SITE_PAGES = new Set(
  readdirSync(join(process.cwd(), 'src/app/[locale]/(site)'), { recursive: true, encoding: 'utf8' })
    .map((file) => file.replace(/\\/g, '/'))
    .filter((file) => (file === 'page.tsx' || file.endsWith('/page.tsx')) && !file.includes('['))
    .map((file) => `/${file.slice(0, -'page.tsx'.length)}`.replace(/(?<=.)\/$/, '')),
)
const CMS_PAGES = new Set(
  [...readFileSync(join(process.cwd(), 'src/components/layout/Footer.tsx'), 'utf8').matchAll(/fallback\('info-[a-z]+', t\('[a-z_]+'\), '(\/[a-z-]+)'/g)].map((match) => match[1]),
)

function isSitePage(href: string): boolean {
  const url = new URL(href)
  if (url.origin !== new URL(SITE_URL).origin) return false
  const path = url.pathname.replace(/^\/(?:sq|en|uk|it)(?=\/|$)/, '') || '/'
  return SITE_PAGES.has(path) || CMS_PAGES.has(path)
}

interface Letter { name: string; html: string }
let letters: Letter[] = []
let reminders: string[] = []

const rendered = async (name: string, element: React.ReactElement): Promise<Letter> => ({ name, html: await render(element) })

async function sentBy(name: string, send: () => Promise<unknown>): Promise<Letter[]> {
  state.sent = []
  await send()
  return Promise.all(state.sent.map(async (letter, i) => ({ name: `${name} ${i + 1}`, html: letter.html ?? (await render(letter.react as React.ReactElement)) })))
}

beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://action.example')
  vi.stubEnv('SUPABASE_EMAIL_HOOK_SECRET', '')
  vi.spyOn(console, 'info').mockImplementation(() => {})

  const templates = await Promise.all(LOCALES.flatMap((locale) => [
    rendered(`verify ${locale}`, <VerifyEmail confirmUrl={ACTION} locale={locale} />),
    rendered(`recovery ${locale}`, <RecoveryEmail resetUrl={ACTION} locale={locale} />),
    rendered(`magic link ${locale}`, <MagicLinkEmail signInUrl={ACTION} locale={locale} />),
    rendered(`reauthentication ${locale}`, <ReauthEmail otp="482913" locale={locale} />),
    rendered(`inactivity warning ${locale}`, <InactivityWarningEmail signInUrl={ACTION} locale={locale} />),
    rendered(`inactivity final ${locale}`, <InactivityFinalEmail signInUrl={ACTION} locale={locale} />),
    rendered(`report resolved ${locale}`, <ReporterNotificationEmail status="resolved" listingTitle="Flat" locale={locale} />),
    rendered(`report dismissed ${locale}`, <ReporterNotificationEmail status="dismissed" locale={locale} />),
  ]))
  templates.push(await rendered('password changed', <PasswordChangedEmail name="Ana" changedAt={new Date('2026-03-01T10:30:00Z')} />))

  // one after the other: the mailer double is one list
  const senders: Letter[] = []
  for (const locale of LOCALES) {
    senders.push(...await sentBy(`contact notification ${locale}`, () => sendContactInquiryNotification({ to: TO, replyTo: TO, name: 'A', email: TO, topic: 't', displaySubject: 's', message: 'm', locale })))
    senders.push(...await sentBy(`contact reply ${locale}`, () => sendContactInquiryReply({ to: TO, fromMailbox: 'support@example.com', displaySubject: 's', replyBody: 'r', locale })))
  }
  senders.push(...await sentBy('address change', () => sendEmailChangeEmails({ userId: 'u', oldEmail: TO, newEmail: 'new@example.com', verificationUrl: ACTION, locale: 'sq' })))
  senders.push(...await sentBy('hook address change', () => authHook(new NextRequest(`${SITE_URL}/api/auth-email-hook`, {
    method: 'POST',
    body: JSON.stringify({ user: { id: 'u', email: TO }, email_data: { token: '1', token_hash: 'h', redirect_to: SITE_URL, email_action_type: 'email_change' } }),
  }))))
  senders.push(...await sentBy('database template', () => sendTemplatedEmail({ key: 'k', to: TO, userId: 'u' })))
  const reminded = await sentBy('inactivity reminder', () => inactivity(new NextRequest(`${SITE_URL}/api/cron/inactivity`, { method: 'POST' })))
  reminders = reminded.map((letter) => letter.html)

  letters = [...templates, ...senders, ...reminded]
  vi.unstubAllEnvs()
})

describe('AC1: a letter leads only to pages the site has', () => {
  it('the check knows a page of the site from an address the site does not have', () => {
    expect([`${SITE_URL}`, `${SITE_URL}/contact`, `${SITE_URL}/privacy-policy`, `${SITE_URL}/sq/auth/login`].map(isSitePage)).toEqual([true, true, true, true])
    expect([`${SITE_URL}/help`, `${SITE_URL}/privacy`, `${SITE_URL}/sq/auth/forgot-password`, 'https://evil.example/contact'].map(isSitePage)).toEqual([false, false, false, false])
  })

  it('every letter is here', () => {
    // 4 languages × 8 templates, the password change, 4 × 2 contact letters, both address letters, the hook's own, a database template, the reminder
    expect(letters).toHaveLength(32 + 1 + 8 + 2 + 1 + 1 + 1)
  })

  it('[AC1] only an address on the origin a caller hands in is not one the letter writes itself', () => {
    const handed = ['https://action.example', ACTION]
    const own = ['https://action.example.evil.example/go', 'https://action.examples/go', 'http://action.example/go', `${SITE_URL}/contact`]
    const html = [...handed, ...own].map((href) => `<a href="${href}">x</a>`).join('')
    expect(ownLinksOf(html).map((link) => link.href)).toEqual(own)
  })

  it('every address a letter writes itself is a page of the site, and every letter has one', () => {
    const wrong = letters.flatMap(({ name, html }) => {
      const own = ownLinksOf(html)
      return own.length === 0 ? [`${name}: no link`] : own.filter((link) => !isSitePage(link.href)).map((link) => `${name}: ${link.href}`)
    })
    expect(wrong).toEqual([])
  })
})

describe('AC2: the footer line', () => {
  it('ends every letter, with its three links in this order', () => {
    const year = new Date().getFullYear()
    for (const { name, html } of letters) {
      expect(linksOf(html).slice(-3), name).toEqual([
        { text: 'Kontakt', href: `${SITE_URL}/contact` },
        { text: 'Politika e privatësisë', href: `${SITE_URL}/privacy-policy` },
        { text: 'Lero.al', href: SITE_URL },
      ])
      expect(textOf(html).endsWith(`Kontakt · Politika e privatësisë · © ${year} Lero.al`), name).toBe(true)
      // a narrow screen may break before "©", never inside "© <year> Lero.al"
      expect(documentOf(html).body.textContent, name).toContain(` ©${NBSP}${year}${NBSP}Lero.al`)
    }
  })
})

describe('AC6: the buttons that ask to sign in', () => {
  const signIn = `${SITE_URL}/sq/auth/login`

  it('the button after a password change opens the sign-in', () => {
    const { html } = letters.find((letter) => letter.name === 'password changed')!
    expect(linksOf(html).find((link) => link.text === 'Rivendos fjalëkalimin')?.href).toBe(signIn)
  })

  it('the button of the inactivity reminder opens the sign-in', () => {
    expect(reminders).toHaveLength(1)
    expect(linksOf(reminders[0]).find((link) => link.text === 'Hyni tani')?.href).toBe(signIn)
  })
})

const REPORT_NOTICES = [
  { status: 'resolved', locale: 'sq', before: 'Nëse keni pyetje shtesë, mund të na kontaktoni nëpërmjet ', link: 'faqes sonë të kontaktit', after: '.' },
  { status: 'resolved', locale: 'en', before: 'If you have further questions, you can reach us through ', link: 'our contact page', after: '.' },
  { status: 'resolved', locale: 'uk', before: 'Якщо у вас є додаткові питання, ви можете зв\'язатися з нами через ', link: 'нашу сторінку контактів', after: '.' },
  { status: 'resolved', locale: 'it', before: 'Per ulteriori domande, puoi contattarci tramite ', link: 'la nostra pagina dei contatti', after: '.' },
  { status: 'dismissed', locale: 'sq', before: 'Nëse besoni se ky vendim nuk është i drejtë, mund të ', link: 'na kontaktoni', after: ' dhe do t\'ju ndihmojmë.' },
  { status: 'dismissed', locale: 'en', before: 'If you believe this decision is incorrect, please ', link: 'contact us', after: ' and we will be happy to help.' },
  { status: 'dismissed', locale: 'uk', before: 'Якщо ви вважаєте це рішення неправильним, будь ласка, ', link: 'зв\'яжіться з нами', after: ' — ми з радістю допоможемо.' },
  { status: 'dismissed', locale: 'it', before: 'Se ritieni che questa decisione sia errata, ti invitiamo a ', link: 'contattarci', after: ' e saremo lieti di aiutarti.' },
] as const

describe('AC7: the answer to a report', () => {
  it.each(REPORT_NOTICES)('$status $locale: the words of the contact page are the link to it, and no help page is named', ({ status, locale, before, link, after }) => {
    const { html } = letters.find((letter) => letter.name === `report ${status} ${locale}`)!
    const anchor = [...documentOf(html).querySelectorAll('a')].find((a) => a.textContent === link)
    expect(anchor?.getAttribute('href')).toBe(`${SITE_URL}/contact`)
    expect(anchor?.closest('p')?.textContent).toBe(`${before}${link}${after}`)
    expect(textOf(html)).not.toMatch(/faqes sonë të ndihmës|help centre|центр допомоги|centro assistenza/i)
  })
})

describe('AC8: small print can be read', () => {
  it('no letter holds the pale grey', () => {
    expect(letters.filter(({ html }) => html.toLowerCase().includes('#a1a1aa')).map(({ name }) => name)).toEqual([])
  })
})
