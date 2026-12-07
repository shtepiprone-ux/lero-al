/**
 * Task 1036 AC1: the alternates of a public page are complete and reciprocal. Each language version names itself as canonical and lists all four language versions
 * plus `x-default` (sq), so every version points to every other one (Google Search Central, localized-versions: "Each language version must list itself as well as all
 * other language versions.").
 */
import { describe, expect, it } from 'vitest'
import { localeAlternates } from '../alternates'
import { SITE_URL } from '@/lib/siteUrl'
import { routing } from '@/i18n/routing'

const LOCALES = routing.locales

describe('localeAlternates (Task 1036 AC1)', () => {
  it('each locale names its own absolute URL as canonical and all four locales plus x-default = sq', () => {
    for (const path of ['', '/listings', '/listings/apartament-1']) {
      for (const locale of LOCALES) {
        const alternates = localeAlternates(locale, path)
        expect(alternates.canonical, `${locale}${path}: canonical`).toBe(`${SITE_URL}/${locale}${path}`)
        expect(alternates.languages, `${locale}${path}: languages`).toEqual({
          sq: `${SITE_URL}/sq${path}`,
          en: `${SITE_URL}/en${path}`,
          uk: `${SITE_URL}/uk${path}`,
          it: `${SITE_URL}/it${path}`,
          'x-default': `${SITE_URL}/sq${path}`,
        })
        for (const url of [alternates.canonical, ...Object.values(alternates.languages)]) {
          expect(url.startsWith(`${SITE_URL}/`), `${locale}${path}: ${url} starts with SITE_URL`).toBe(true)
        }
      }
    }
  })

  it('the four language versions list the same set, so each points back to every other one', () => {
    const path = '/listings/apartament-1'
    const [first, ...rest] = LOCALES.map((locale) => localeAlternates(locale, path).languages)
    for (const languages of rest) expect(languages).toEqual(first)
    expect(Object.keys(first).sort()).toEqual([...LOCALES, 'x-default'].sort())
  })
})
