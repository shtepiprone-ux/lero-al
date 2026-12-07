import { SITE_URL } from '@/lib/siteUrl'
import { routing } from '@/i18n/routing'

/**
 * Task 1036: the alternates of a public page — its own language version as canonical, and every language version plus `x-default` (the default locale, sq), so each
 * version points to every other one. `path` starts with `/` (or is empty for the home page) and is already encoded by the caller.
 */
export function localeAlternates(locale: string, path: string): { canonical: string; languages: Record<string, string> } {
  const languages: Record<string, string> = {}
  for (const l of routing.locales) languages[l] = `${SITE_URL}/${l}${path}`
  languages['x-default'] = `${SITE_URL}/${routing.defaultLocale}${path}`
  return { canonical: `${SITE_URL}/${locale}${path}`, languages }
}
