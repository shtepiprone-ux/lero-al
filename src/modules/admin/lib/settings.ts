import 'server-only'
import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { ARCHIVED_NOINDEX_DAYS } from '@/modules/listings/constants'
import type { FooterLink, SiteFooter } from '@/types/database'

const SUPPORTED_LOCALES = ['sq', 'en', 'uk', 'it'] as const
type SupportedLocale = typeof SUPPORTED_LOCALES[number]
const LOCALE_FALLBACK: SupportedLocale = 'sq'

/** Reads the admin-configured default locale from site_settings. Falls back to 'sq'. */
export async function getDefaultSiteLocale(): Promise<SupportedLocale> {
  try {
    const value = await getSetting('default_locale', LOCALE_FALLBACK)
    return (SUPPORTED_LOCALES as readonly string[]).includes(value)
      ? (value as SupportedLocale)
      : LOCALE_FALLBACK
  } catch {
    return LOCALE_FALLBACK
  }
}

export const SITE_SETTINGS_CACHE_TAG = 'site-settings'
export const SITE_FOOTER_CACHE_TAG = 'site-footer'

/**
 * Every `site_settings` row (each is public: the policy `site_settings_public_read`), cached one hour and expired by the admin's saves (Task 1110, O1110-1). A failed
 * read throws: a throw is not cached, so one failure is never served for an hour.
 */
const readSiteSettings = unstable_cache(
  async (): Promise<Record<string, string>> => {
    const db = createAdminClient()
    const { data, error } = await db.from('site_settings').select('key, value')
    if (error) throw new Error('site_settings read failed')
    return Object.fromEntries((data ?? []).map((row) => [row.key as string, row.value as string]))
  },
  [SITE_SETTINGS_CACHE_TAG],
  { revalidate: 3600, tags: [SITE_SETTINGS_CACHE_TAG] },
)

/**
 * Task 1201: with `strict` a failed read passes through to the caller (the metadata of the cached guest listing page, which must throw so ISR keeps the last good page,
 * `incremental-static-regeneration.md:467`). Without `strict` it is the function of `main`: a failed read gives the fallback.
 */
export async function getSetting(key: string, fallback: string, strict = false): Promise<string> {
  try {
    const all = await readSiteSettings()
    return (Object.hasOwn(all, key) ? all[key] : undefined) ?? fallback
  } catch (err) {
    if (strict) throw err
    return fallback
  }
}

/**
 * The named settings (Task 989: the layouts and the footer read several keys per request). A key without a row is absent from the result; a failed
 * read is an error, and each caller then renders what it shows without the setting (the wordmark, the fixed favicon, a footer without the contacts).
 */
export async function getSettings(keys: readonly string[]): Promise<Record<string, string>> {
  if (keys.length === 0) return {}
  const all = await readSiteSettings()
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(all, key)).map((key) => [key, all[key]]))
}

export async function getArchivedNoindexDays(strict = false): Promise<number> {
  const raw = await getSetting('archived_noindex_days', String(ARCHIVED_NOINDEX_DAYS), strict)
  const n = parseInt(raw)
  return Number.isFinite(n) && n > 0 ? n : ARCHIVED_NOINDEX_DAYS
}

/**
 * The footer as the public site shows it: display fields only. `updated_by`, `updated_by_name` and `updated_at` are editor bookkeeping and never leave the server.
 */
export type PublicFooter = Omit<SiteFooter, 'updated_at' | 'updated_by'>

/** the display columns of `site_footer`, and nothing else (Task 923 R66 (n)) */
const PUBLIC_FOOTER_COLUMNS = 'locale, brand_title, tagline, nav_section_title, nav_links, info_section_title, info_links, social_section_title, social_links, copyright_template'

/**
 * The footer rows of one supported language and Albanian, display columns only, cached one hour per language and expired by the admin's saves (Task 1110). The
 * language is normalised by the caller first, so there are at most four entries; a failed read throws and is not cached.
 */
const readFooterRows = unstable_cache(
  async (locale: string): Promise<Array<Record<string, unknown> & { locale: string }>> => {
    const db = createAdminClient()
    const { data, error } = await db
      .from('site_footer')
      .select(PUBLIC_FOOTER_COLUMNS)
      .in('locale', locale !== LOCALE_FALLBACK ? [locale, LOCALE_FALLBACK] : [LOCALE_FALLBACK])
    if (error) throw new Error('site_footer read failed')
    return (data ?? []) as unknown as Array<Record<string, unknown> & { locale: string }>
  },
  [SITE_FOOTER_CACHE_TAG],
  { revalidate: 3600, tags: [SITE_FOOTER_CACHE_TAG] },
)

/**
 * Public footer read for the site footer (server rendering only).
 *
 * It lives here and not in `actions/footer.ts` on purpose (Task 923 R66 (n)): every export of a `'use server'` module is a Server Action that any visitor can call by id,
 * and this one read through the service role with `select('*')`, so a stranger got the whole row, editor ids included. A `server-only` module cannot be called from the
 * browser at all.
 *
 * Task 1200 Revision 4 (R4-1, Review 3 F6): with `strict` a failed read of the rows passes through to the caller (the footer of the cached guest page, which must throw so ISR
 * keeps the last good page). Without `strict` the function is the one of `main`: a failed read is `null`. No rows is `null` in both.
 */
export async function getFooterContent(locale: string, { strict = false }: { strict?: boolean } = {}): Promise<PublicFooter | null> {
  // called with a value the visitor can influence: anything but a supported language is Albanian (Task 923 Revision 7)
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(locale)) locale = LOCALE_FALLBACK
  let rows: Awaited<ReturnType<typeof readFooterRows>>
  if (strict) {
    rows = await readFooterRows(locale)
  } else {
    try {
      rows = await readFooterRows(locale)
    } catch {
      return null  // table not yet created — fallback to i18n in public footer
    }
  }
  if (!rows.length) return null
  const row = rows.find(r => r.locale === locale) ?? rows.find(r => r.locale === LOCALE_FALLBACK) ?? null
  if (!row) return null
  // the fields are copied one by one: whatever else a row carries (now or after a column is added) is not passed on
  return {
    locale:               row.locale,
    brand_title:          row.brand_title as string,
    tagline:              row.tagline as string,
    nav_section_title:    row.nav_section_title as string,
    nav_links:            (row.nav_links    as FooterLink[] | null) ?? [],
    info_section_title:   row.info_section_title as string,
    info_links:           (row.info_links   as FooterLink[] | null) ?? [],
    social_section_title: row.social_section_title as string,
    social_links:         (row.social_links as FooterLink[] | null) ?? [],
    copyright_template:   row.copyright_template as string,
  }
}

export async function getAllSettings(): Promise<Record<string, string>> {
  const db = createAdminClient()
  const { data } = await db.from('site_settings').select('key, value')
  return Object.fromEntries((data ?? []).map(r => [r.key, r.value]))
}
