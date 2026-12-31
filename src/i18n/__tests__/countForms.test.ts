// @vitest-environment node
/**
 * Task 1272 (owner, 2026-12-31): every text that names a number reads right in the four languages. The categories of the numbers are written out by hand from the
 * CLDR table (never asked of the rule under test): https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html. `#` in a form below stands
 * for the number. A missing key, a missing form or a text that keeps one form for every number fails.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTranslator } from 'next-intl'

type Locale = 'en' | 'sq' | 'uk' | 'it'
type Category = 'one' | 'few' | 'many' | 'other'

const COUNTS = [0, 1, 2, 5, 11, 21, 22] as const
const ONE_OTHER: Category[] = ['other', 'one', 'other', 'other', 'other', 'other', 'other']
const CATEGORIES: Record<Locale, Category[]> = {
  en: ONE_OTHER,
  sq: ONE_OTHER,
  it: ONE_OTHER,
  uk: ['many', 'one', 'few', 'many', 'many', 'one', 'few'],
}

type Forms = Partial<Record<Category, string>> & { other: string }
type Row = { key: string; texts: Record<Locale, Forms> }

const same = (other: string): Forms => ({ other })
const two = (one: string, other: string): Forms => ({ one, other })
const four = (one: string, few: string, many: string, other: string = few): Forms => ({ one, few, many, other })

const ROWS: Row[] = [
  {
    key: 'listing.found_results',
    texts: { en: two('# listing', '# listings'), sq: two('# njoftim', '# njoftime'), it: two('# annuncio', '# annunci'), uk: four('# оголошення', '# оголошення', '# оголошень') },
  },
  {
    key: 'listing.views',
    texts: { en: two('view', 'views'), sq: two('shikim', 'shikime'), it: two('visualizzazione', 'visualizzazioni'), uk: four('перегляд', 'перегляди', 'переглядів') },
  },
  {
    key: 'cabinet.views',
    texts: { en: two('view', 'views'), sq: two('shikim', 'shikime'), it: two('visualizzazione', 'visualizzazioni'), uk: four('перегляд', 'перегляди', 'переглядів') },
  },
  // the line of a listing's facts under its link card and in the price letter
  {
    key: 'listing.rooms_count',
    texts: { en: two('# Room', '# Rooms'), sq: two('# Dhomë', '# Dhoma'), it: two('# Stanza', '# Stanze'), uk: four('# Кімната', '# Кімнати', '# Кімнат') },
  },
  {
    key: 'listing.photo_count',
    texts: { en: two('photo', 'photos'), sq: same('foto'), it: same('foto'), uk: same('фото') },
  },
  {
    key: 'cabinet.searches_count',
    texts: {
      en: two('# Saved Search', '# Saved Searches'), sq: two('# Kërkim i Ruajtur', '# Kërkime të Ruajtura'), it: two('# Ricerca salvata', '# Ricerche salvate'),
      uk: four('# Збережений пошук', '# Збережені пошуки', '# Збережених пошуків'),
    },
  },
  {
    key: 'admin.companies.agents_count_other',
    texts: { en: two('# agent', '# agents'), sq: two('# agjent', '# agjentë'), it: two('# agente', '# agenti'), uk: four('# агент', '# агенти', '# агентів') },
  },
  {
    key: 'admin.property_types.delete_blocked',
    texts: {
      en: two('Cannot delete: # listing uses this type', 'Cannot delete: # listings use this type'),
      sq: two('Nuk mund të fshihet: # njoftim e përdor këtë lloj', 'Nuk mund të fshihet: # njoftime e përdorin këtë lloj'),
      it: two('Impossibile eliminare: # annuncio usa questo tipo', 'Impossibile eliminare: # annunci usano questo tipo'),
      uk: four('Неможливо видалити: # оголошення використовує цей тип', 'Неможливо видалити: # оголошення використовують цей тип', 'Неможливо видалити: # оголошень використовують цей тип'),
    },
  },
  {
    key: 'notifications.saved_search_match_body',
    texts: {
      en: two('# new listing matches your saved search', '# new listings match your saved search'),
      sq: two('# njoftim i ri për kërkimin tuaj të ruajtur', '# njoftime të reja për kërkimin tuaj të ruajtur'),
      it: two('# nuovo annuncio corrisponde alla tua ricerca salvata', '# nuovi annunci corrispondono alla tua ricerca salvata'),
      uk: four('# нове оголошення відповідає вашому збереженому пошуку', '# нові оголошення відповідають вашому збереженому пошуку', '# нових оголошень відповідають вашому збереженому пошуку'),
    },
  },
  {
    key: 'notifications.unread_count',
    texts: {
      en: same('# unread'), sq: two('# i palexuar', '# të palexuara'), it: two('# non letta', '# non lette'),
      uk: four('# непрочитане', '# непрочитані', '# непрочитаних'),
    },
  },
  {
    key: 'chats.header_unread',
    texts: {
      en: same('Messages, # unread'), sq: two('Mesazhet, # i palexuar', 'Mesazhet, # të palexuara'), it: two('Messaggi, # non letto', 'Messaggi, # non letti'),
      uk: same('Чати, непрочитаних: #'),
    },
  },
  {
    key: 'chats.open_archive_unread',
    texts: {
      en: same('Archive, # unread'), sq: two('Arkivi, # i palexuar', 'Arkivi, # të palexuara'), it: two('Archivio, # non letto', 'Archivio, # non letti'),
      uk: same('Архів, непрочитаних: #'),
    },
  },
]

/** the filter chips of the search page: the number as the address writes it ("5+"), the form by the number itself */
const CHIPS: Row[] = [
  {
    key: 'common.chip_rooms',
    texts: { en: two('# room', '# rooms'), sq: two('# dhomë', '# dhoma'), it: two('# stanza', '# stanze'), uk: four('# кімната', '# кімнати', '# кімнат') },
  },
  {
    key: 'common.chip_floors_total',
    texts: {
      en: two('# building floor', '# building floors'), sq: two('# kat në ndërtesë', '# kate në ndërtesë'), it: two("# piano dell'edificio", "# piani dell'edificio"),
      uk: four('# поверх у будинку', '# поверхи у будинку', '# поверхів у будинку'),
    },
  },
]

const LOCALES: Locale[] = ['en', 'sq', 'uk', 'it']

function translator(locale: Locale) {
  const messages = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf8'))
  return createTranslator({ locale, messages, onError: (error) => { throw error } }) as unknown as {
    (key: string, values: Record<string, string | number>): string
    has(key: string): boolean
  }
}

const expected = (locale: Locale, forms: Forms, shown: string, at: number): string => (forms[CATEGORIES[locale][at]] ?? forms.other).replace('#', shown)

describe('the texts that name a number', () => {
  it('the table has a category for each number in each language', () => {
    for (const locale of LOCALES) expect(CATEGORIES[locale]).toHaveLength(COUNTS.length)
  })

  it.each(LOCALES.flatMap((locale) => ROWS.map((row) => [locale, row.key, row.texts[locale]] as const)))('%s %s', (locale, key, forms) => {
    const t = translator(locale)
    expect(t.has(key), key).toBe(true)
    expect(COUNTS.map((count) => t(key, { count }))).toEqual(COUNTS.map((count, at) => expected(locale, forms, String(count), at)))
  })

  it.each(LOCALES.flatMap((locale) => CHIPS.map((row) => [locale, row.key, row.texts[locale]] as const)))('%s %s', (locale, key, forms) => {
    const t = translator(locale)
    expect(t.has(key), key).toBe(true)
    expect(COUNTS.map((count) => t(key, { count, value: String(count) }))).toEqual(COUNTS.map((count, at) => expected(locale, forms, String(count), at)))
  })

  it.each(LOCALES)('%s: five or more rooms read "5+" in the form of 5', (locale) => {
    const t = translator(locale)
    expect(t('common.chip_rooms', { count: 5, value: '5+' })).toBe(expected(locale, CHIPS[0].texts[locale], '5+', COUNTS.indexOf(5)))
  })

  // the header icon hands its text the number it shows, a string: "1", "21" and "99+"
  it.each(LOCALES)('%s: the header icon reads right for the text it shows', (locale) => {
    const t = translator(locale)
    const forms = ROWS.find((row) => row.key === 'chats.header_unread')!.texts[locale]
    for (const [shown, count] of [['1', 1], ['21', 21]] as const) expect(t('chats.header_unread', { count: shown })).toBe(expected(locale, forms, shown, COUNTS.indexOf(count)))
    expect(t('chats.header_unread', { count: '99+' })).toBe(forms.other.replace('#', '99+'))
  })
})
