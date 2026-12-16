// @vitest-environment node
/**
 * Task 1000 AC4: the number under the heading of six admin pages reads right for every number in the four languages.
 * The six texts of `admin.pages` are ICU plurals read from the real catalogues in `messages/`; each expected text below is written out in full (never built by
 * the rule under test). The numbers: 0, 1, 2, 5, 11, 21, 22 and 1234 (the digits stay ungrouped, as before the plural). A missing key fails the test.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTranslator } from 'next-intl'

const COUNTS = [0, 1, 2, 5, 11, 21, 22, 1234] as const

type Row = [locale: 'en' | 'sq' | 'uk' | 'it', key: string, texts: readonly string[]]

const ROWS: Row[] = [
  ['en', 'reports_subtitle', ['0 reports', '1 report', '2 reports', '5 reports', '11 reports', '21 reports', '22 reports', '1234 reports']],
  ['en', 'inquiries_subtitle', ['0 inquiries', '1 inquiry', '2 inquiries', '5 inquiries', '11 inquiries', '21 inquiries', '22 inquiries', '1234 inquiries']],
  ['en', 'locations_subtitle', ['0 records', '1 record', '2 records', '5 records', '11 records', '21 records', '22 records', '1234 records']],
  ['en', 'companies_subtitle', ['0 companies', '1 company', '2 companies', '5 companies', '11 companies', '21 companies', '22 companies', '1234 companies']],
  ['en', 'email_templates_subtitle', ['0 templates', '1 template', '2 templates', '5 templates', '11 templates', '21 templates', '22 templates', '1234 templates']],
  ['en', 'popular_locations_subtitle', ['0 featured locations', '1 featured location', '2 featured locations', '5 featured locations', '11 featured locations', '21 featured locations', '22 featured locations', '1234 featured locations']],

  ['sq', 'reports_subtitle', ['0 raporte', '1 raport', '2 raporte', '5 raporte', '11 raporte', '21 raporte', '22 raporte', '1234 raporte']],
  ['sq', 'inquiries_subtitle', ['0 kërkesa', '1 kërkesë', '2 kërkesa', '5 kërkesa', '11 kërkesa', '21 kërkesa', '22 kërkesa', '1234 kërkesa']],
  ['sq', 'locations_subtitle', ['0 regjistrime', '1 regjistrim', '2 regjistrime', '5 regjistrime', '11 regjistrime', '21 regjistrime', '22 regjistrime', '1234 regjistrime']],
  ['sq', 'companies_subtitle', ['0 kompani', '1 kompani', '2 kompani', '5 kompani', '11 kompani', '21 kompani', '22 kompani', '1234 kompani']],
  ['sq', 'email_templates_subtitle', ['0 shablone', '1 shablon', '2 shablone', '5 shablone', '11 shablone', '21 shablone', '22 shablone', '1234 shablone']],
  ['sq', 'popular_locations_subtitle', ['0 vendndodhje të shfaqura', '1 vendndodhje e shfaqur', '2 vendndodhje të shfaqura', '5 vendndodhje të shfaqura', '11 vendndodhje të shfaqura', '21 vendndodhje të shfaqura', '22 vendndodhje të shfaqura', '1234 vendndodhje të shfaqura']],

  ['it', 'reports_subtitle', ['0 segnalazioni', '1 segnalazione', '2 segnalazioni', '5 segnalazioni', '11 segnalazioni', '21 segnalazioni', '22 segnalazioni', '1234 segnalazioni']],
  ['it', 'inquiries_subtitle', ['0 richieste', '1 richiesta', '2 richieste', '5 richieste', '11 richieste', '21 richieste', '22 richieste', '1234 richieste']],
  ['it', 'locations_subtitle', ['0 record', '1 record', '2 record', '5 record', '11 record', '21 record', '22 record', '1234 record']],
  ['it', 'companies_subtitle', ['0 aziende', '1 azienda', '2 aziende', '5 aziende', '11 aziende', '21 aziende', '22 aziende', '1234 aziende']],
  ['it', 'email_templates_subtitle', ['0 template', '1 template', '2 template', '5 template', '11 template', '21 template', '22 template', '1234 template']],
  ['it', 'popular_locations_subtitle', ['0 luoghi in evidenza', '1 luogo in evidenza', '2 luoghi in evidenza', '5 luoghi in evidenza', '11 luoghi in evidenza', '21 luoghi in evidenza', '22 luoghi in evidenza', '1234 luoghi in evidenza']],

  ['uk', 'reports_subtitle', ['0 скарг', '1 скарга', '2 скарги', '5 скарг', '11 скарг', '21 скарга', '22 скарги', '1234 скарги']],
  ['uk', 'inquiries_subtitle', ['0 запитів', '1 запит', '2 запити', '5 запитів', '11 запитів', '21 запит', '22 запити', '1234 запити']],
  ['uk', 'locations_subtitle', ['0 записів', '1 запис', '2 записи', '5 записів', '11 записів', '21 запис', '22 записи', '1234 записи']],
  ['uk', 'companies_subtitle', ['0 компаній', '1 компанія', '2 компанії', '5 компаній', '11 компаній', '21 компанія', '22 компанії', '1234 компанії']],
  ['uk', 'email_templates_subtitle', ['0 шаблонів', '1 шаблон', '2 шаблони', '5 шаблонів', '11 шаблонів', '21 шаблон', '22 шаблони', '1234 шаблони']],
  ['uk', 'popular_locations_subtitle', ['0 вибраних локацій', '1 вибрана локація', '2 вибрані локації', '5 вибраних локацій', '11 вибраних локацій', '21 вибрана локація', '22 вибрані локації', '1234 вибрані локації']],
]

const KEYS = ['reports_subtitle', 'inquiries_subtitle', 'locations_subtitle', 'companies_subtitle', 'email_templates_subtitle', 'popular_locations_subtitle']
const LOCALES = ['en', 'sq', 'uk', 'it'] as const

function translator(locale: string) {
  const messages = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf8'))
  return createTranslator({
    locale,
    messages,
    namespace: 'admin.pages',
    onError: (error) => { throw error },
  })
}

describe('the count under the heading of six admin pages (Task 1000 AC4)', () => {
  it('the table holds each of the six texts in each of the four languages, with every number', () => {
    expect(ROWS).toHaveLength(KEYS.length * LOCALES.length)
    for (const locale of LOCALES) {
      expect(ROWS.filter((row) => row[0] === locale).map((row) => row[1])).toEqual(KEYS)
    }
    for (const row of ROWS) expect(row[2]).toHaveLength(COUNTS.length)
  })

  it.each(ROWS)('%s %s reads right for 0, 1, 2, 5, 11, 21, 22 and 1234', (locale, key, texts) => {
    const t = translator(locale)
    expect(t.has(key)).toBe(true)
    expect(COUNTS.map((count) => t(key, { count }))).toEqual(texts)
  })

  it('a key that the catalogue lacks fails', () => {
    const t = translator('en')
    expect(t.has('no_such_subtitle')).toBe(false)
    expect(() => t('no_such_subtitle', { count: 1 })).toThrow()
  })
})
