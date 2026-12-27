/**
 * notificationText (Task 993 AC5) — the one resolution of a notification's title and body, used by the drawer item and the page. The cases of
 * `NotificationItem.templateLocalization.smoke.test.tsx` and `NotificationItem.priceChange.smoke.test.tsx` (the render-time locale binding, Task 319/595/880;
 * the hydration-safe price grouping, Task 564) are carried here against the helper itself, with real translators of the real message bundles.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator } from 'next-intl'
import { formatDistance } from 'date-fns'
import { enUS, it as italian, sq, uk } from 'date-fns/locale'
import { notificationHref } from '../notificationHref'
import { notificationAge, resolveNotificationText } from '../notificationText'
import type { Notification } from '@/types/database'

const NBSP = String.fromCharCode(160)
const DF = { sq, en: enUS, uk, it: italian } as const

function messagesOf(locale: string) {
  return JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf-8'))
}

function resolve(locale: string, notification: Notification) {
  const messages = messagesOf(locale)
  const t = createTranslator({ locale, messages, namespace: 'notifications', timeZone: 'UTC' })
  const tl = createTranslator({ locale, messages, namespace: 'listing', timeZone: 'UTC' })
  return resolveNotificationText(notification, t as never, tl as never, locale)
}

function make(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 'n1',
    user_id: 'u1',
    type: 'support_reply',
    title: 'stub-stored-title',
    body: 'stub-stored-body',
    link: null,
    is_read: false,
    created_at: '2026-06-15T12:00:00.000Z',
    template_id: 'support_created',
    template_params: {},
    ...overrides,
  }
}

describe('resolveNotificationText — a template row renders in the reader\'s locale (Task 595)', () => {
  it('uk: the title is the Ukrainian template, not the stored stub title', () => {
    const { title } = resolve('uk', make())
    expect(title).toBe('Скарга на ваш акаунт')
  })

  it('sq: the SAME row resolves to the Albanian template', () => {
    expect(resolve('sq', make()).title).toBe('Ankesë për llogarinë tuaj')
  })

  it('uk: the body of a template without params is the Ukrainian template body (the full text the page shows)', () => {
    expect(resolve('uk', make()).body).toBe('Адміністратор відкрив скаргу щодо вашого акаунту. Наша команда її розгляне.')
  })

  it('regression guard: without template_id the stored title and body come back verbatim', () => {
    const { title, body } = resolve('uk', make({ template_id: null, type: 'marketing', title: 'Legacy stored title', body: 'Legacy stored body' }))
    expect(title).toBe('Legacy stored title')
    expect(body).toBe('Legacy stored body')
  })

  it('an unknown template_id falls back to the stored title and body, never to a raw key', () => {
    const { title, body } = resolve('uk', make({ template_id: 'no_such_template' }))
    expect(title).toBe('stub-stored-title')
    expect(body).toBe('stub-stored-body')
  })
})

describe('resolveNotificationText — Task 880 producers', () => {
  it('uk: listing_report_filed interpolates {listingName}', () => {
    const { title } = resolve('uk', make({ type: 'report_outcome', template_id: 'listing_report_filed', template_params: { listingName: 'Квартира 2+1 Тирана' } }))
    expect(title).toBe('На ваше оголошення надійшла скарга: Квартира 2+1 Тирана')
  })

  it('sq: listing_report_filed resolves to the Albanian template', () => {
    const { title } = resolve('sq', make({ type: 'report_outcome', template_id: 'listing_report_filed', template_params: { listingName: 'Apartament 2+1 Tiranë' } }))
    expect(title).toBe('Njoftimi juaj u raportua: Apartament 2+1 Tiranë')
  })

  it('uk: listing_inquiry_email_failed body carries the sender\'s name and e-mail', () => {
    const { title, body } = resolve('uk', make({
      type: 'new_message',
      template_id: 'listing_inquiry_email_failed',
      template_params: { listingName: 'Квартира 2+1 Тирана', senderName: 'Арбен', senderEmail: 'arben@example.al' },
    }))
    expect(title).toBe('Повідомлення не доставлено на пошту: Квартира 2+1 Тирана')
    expect(body).toBe('Арбен (arben@example.al) надіслав(ла) вам повідомлення, але лист не вдалося доставити. Ви можете відповісти прямо на цю адресу.')
  })

  it('missing senderEmail: the body falls back to the stored body, not a broken interpolation', () => {
    const { body } = resolve('uk', make({
      type: 'new_message',
      template_id: 'listing_inquiry_email_failed',
      template_params: { listingName: 'Квартира 2+1 Тирана', senderName: 'Арбен' },
    }))
    expect(body).toBe('stub-stored-body')
  })
})

// Task 1237 AC3: the entry of a new chat message holds the listing's title and the link of the chat, and nothing of the message
describe('resolveNotificationText — the new chat message (Task 1237)', () => {
  const HOSTILE = '<img src=x onerror=alert(1)> {count} flat'
  const row = (title: string) => make({
    type: 'new_message',
    template_id: 'chat_message',
    template_params: { listingName: title },
    title: 'stub-stored-title',
    body: 'stub-stored-body',
    link: '/messages?chat=33333333-3333-4333-8333-333333333333',
  })

  it.each([
    ['sq', 'Mesazh i ri në bisedë: Apartament 2+1', "Hapni bisedën për ta lexuar dhe për t'u përgjigjur."],
    ['en', 'New message in chat: Apartament 2+1', 'Open the chat to read it and reply.'],
    ['uk', 'Нове повідомлення в чаті: Apartament 2+1', 'Відкрийте чат, щоб прочитати й відповісти.'],
    ['it', 'Nuovo messaggio in chat: Apartament 2+1', 'Apri la chat per leggerlo e rispondere.'],
  ])('%s: the title and the body of the entry in the reader\'s language', (locale, title, body) => {
    expect(resolve(locale, row('Apartament 2+1'))).toEqual({ title, body })
  })

  it('a title of a stranger stays text: its markup and braces are kept as written, not read as a message pattern', () => {
    expect(resolve('en', row(HOSTILE)).title).toBe(`New message in chat: ${HOSTILE}`)
  })

  it.each(['sq', 'en', 'uk', 'it'])('%s: the link opens the chat in the reader\'s language', (locale) => {
    expect(notificationHref(row('a').link, locale)).toBe(`/${locale}/messages?chat=33333333-3333-4333-8333-333333333333`)
  })
})

describe('resolveNotificationText — price_change body (Task 564)', () => {
  const priceRow = make({
    type: 'price_change',
    template_id: 'price_change',
    template_params: { listingName: 'Test Listing', oldPrice: 50000, newPrice: 45000, currency: 'ALL' },
  })

  it('sq: NBSP space-grouped prices, not comma-grouped', () => {
    expect(resolve('sq', priceRow).body).toBe(`50${NBSP}000 ALL → 45${NBSP}000 ALL`)
  })

  it('en: comma-grouped prices', () => {
    expect(resolve('en', priceRow).body).toBe('50,000 ALL → 45,000 ALL')
  })

  it('sq: makes zero `new Intl.NumberFormat` calls of its own while resolving the price body', () => {
    const OriginalNumberFormat = Intl.NumberFormat
    const messages = messagesOf('sq')
    const t = createTranslator({ locale: 'sq', messages, namespace: 'notifications', timeZone: 'UTC' })
    const tl = createTranslator({ locale: 'sq', messages, namespace: 'listing', timeZone: 'UTC' })
    const spy = vi.fn()
    class SpyNumberFormat extends OriginalNumberFormat {
      constructor(locale?: string | string[], options?: Intl.NumberFormatOptions) {
        spy()
        super(locale, options)
      }
    }
    Object.setPrototypeOf(SpyNumberFormat, OriginalNumberFormat)
    try {
      // @ts-expect-error -- test-only global override
      Intl.NumberFormat = SpyNumberFormat
      const { body } = resolveNotificationText(priceRow, t as never, tl as never, 'sq')
      expect(body).toBe(`50${NBSP}000 ALL → 45${NBSP}000 ALL`)
      expect(spy).not.toHaveBeenCalled()
    } finally {
      Intl.NumberFormat = OriginalNumberFormat
    }
  })

  it('malformed price params: the stored body', () => {
    const { body } = resolve('en', make({ type: 'price_change', template_id: 'price_change', template_params: { oldPrice: 'x' }, body: 'stub-stored-body' }))
    expect(body).toBe('stub-stored-body')
  })
})

describe('resolveNotificationText — the two pre-template special cases', () => {
  it('saved_search_match, legacy numeric body: the localized count body', () => {
    const { body } = resolve('en', make({ type: 'saved_search_match', template_id: null, title: 'Saved', body: '7' }))
    expect(body).toBe(createTranslator({ locale: 'en', messages: messagesOf('en'), namespace: 'notifications' })('saved_search_match_body', { count: 7 }))
  })

  it('listing_status_change, JSON body: the localized status labels', () => {
    const { body } = resolve('en', make({ type: 'listing_status_change', template_id: null, body: JSON.stringify({ from: 'pending', to: 'active' }) }))
    expect(body).toMatch(/^.+ → .+$/)
    expect(body).not.toContain('pending')
    expect(body).not.toContain('{')
  })

  it('listing_status_change, legacy "a → b" body: the localized status labels', () => {
    const { body } = resolve('en', make({ type: 'listing_status_change', template_id: null, body: 'pending → active' }))
    expect(body).toMatch(/^.+ → .+$/)
    expect(body).not.toContain('pending')
  })

  it('listing_status_change, an unknown format: shown as stored', () => {
    expect(resolve('en', make({ type: 'listing_status_change', template_id: null, body: 'something else' })).body).toBe('something else')
  })
})

// Task 1238 AC6: the entries of an arbitration hold the listing's title and the link of the chat; the text of the entry is the template's, so no reason and no decision is in it
describe('resolveNotificationText — the arbitration of a chat (Task 1238)', () => {
  const TITLES: Record<string, Record<string, string>> = {
    chat_arbitration_started: { sq: 'Arbitrazh i hapur në bisedë: Vila', en: 'Arbitration started in chat: Vila', uk: 'Відкрито арбітраж у чаті: Vila', it: 'Arbitrato aperto nella chat: Vila' },
    chat_arbitration_in_review: { sq: 'Arbitrazhi po shqyrtohet: Vila', en: 'The arbitration is under review: Vila', uk: 'Арбітраж на розгляді: Vila', it: 'Arbitrato in esame: Vila' },
    chat_arbitration_done: { sq: 'Arbitrazhi përfundoi: Vila', en: 'The arbitration is finished: Vila', uk: 'Арбітраж завершено: Vila', it: 'Arbitrato concluso: Vila' },
  }

  it.each(Object.keys(TITLES))('%s reads in the reader\'s language with the listing\'s title, whatever else the entry carries', (templateId) => {
    for (const locale of ['sq', 'en', 'uk', 'it']) {
      const { title, body } = resolve(locale, make({ template_id: templateId, template_params: { listingName: 'Vila', reason: 'MARKER-REASON', decision: 'MARKER-DECISION' } }))
      expect(title, locale).toBe(TITLES[templateId][locale])
      expect(body, locale).not.toBe('stub-stored-body')
      expect(`${title} ${body}`, locale).not.toContain('MARKER')
      expect(body, locale).not.toContain('{')
    }
  })

  it('a title of a stranger stays text', () => {
    const { title } = resolve('en', make({ template_id: 'chat_arbitration_done', template_params: { listingName: '<img src=x> {count}' } }))
    expect(title).toBe('The arbitration is finished: <img src=x> {count}')
  })
})

// Task 1238 AC11 (O1237-5): the age of an entry is never a time to come: the server's clock and the database's differ, so an entry can be stored after the time the age is counted from
describe('notificationAge — never a future time (Task 1238)', () => {
  const NOW = '2026-12-24T12:00:00.000Z'
  const later = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString()
  const atZero = (locale: keyof typeof DF) => formatDistance(new Date(NOW), new Date(NOW), { addSuffix: true, locale: DF[locale] })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('the text of no time at all is "less than a minute ago" in English', () => {
    expect(atZero('en')).toBe('less than a minute ago')
  })

  it.each(['sq', 'en', 'uk', 'it'] as const)('%s: an entry stored 1 second or 3 minutes after the time counted from reads as no time ago, with that time given and without it', (locale) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    for (const ahead of [1000, 3 * 60_000]) {
      expect(notificationAge(later(ahead), locale, NOW), `${ahead} ms, now given`).toBe(atZero(locale))
      expect(notificationAge(later(ahead), locale), `${ahead} ms, the reader's clock`).toBe(atZero(locale))
    }
  })

  it.each(['sq', 'en', 'uk', 'it'] as const)('%s: an entry of 3 hours before reads as before', (locale) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    const before = later(-3 * 3_600_000)
    const expected = formatDistance(new Date(before), new Date(NOW), { addSuffix: true, locale: DF[locale] })
    expect(notificationAge(before, locale, NOW)).toBe(expected)
    expect(notificationAge(before, locale)).toBe(expected)
    expect(expected).not.toBe(atZero(locale))
  })
})
