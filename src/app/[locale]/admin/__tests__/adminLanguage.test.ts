// @vitest-environment node
/**
 * Task 988 AC7 (owner decision O988-4; first written as AC3 of the reviewed tree): every admin page renders in the language of its slug.
 *  1. A scan of every `page.tsx` and `layout.tsx` under `src/app/[locale]/admin`: in the page function and in `generateMetadata`, a call of `getTranslations`, `getLocale`
 *     or `getMessages` comes after `await getAdminLocale()` (the request locale), and `requireStaffPage()` stays the first await of each page and `generateMetadata`
 *     (Task 923 R68 (a)); no `page.tsx` keeps a static `export const metadata` with a literal `title`. One exception (Task 1002): the layout function itself (not its
 *     `generateMetadata`) takes the language from the slug, so it needs `setRequestLocale(locale)` and `await requireViewer()` before its first such call.
 *  2. Each page's `generateMetadata` really runs with the request locale of each of the four slugs and returns the key its heading renders, in that language, with
 *     " — Admin"; the profile title falls back to `admin.user_profile.header.title_fallback`. An `admin-locale` cookie of another language changes nothing.
 * The real `getAdminLocale` runs; the cookie jar, next-intl's server lookups (the request locale is the slug of the address), the staff guard and the database are
 * doubles. Every id is synthetic.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Locale = 'sq' | 'en' | 'uk' | 'it'
const LOCALES: Locale[] = ['sq', 'en', 'uk', 'it']

const state = vi.hoisted(() => ({ adminCookie: 'it' as string | undefined, requestLocale: undefined as string | undefined, order: [] as string[] }))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'admin-locale' && state.adminCookie ? { name, value: state.adminCookie } : undefined), getAll: () => [], set: () => undefined }),
  headers: async () => ({ get: () => null }),
}))
vi.mock('next-intl/server', async () => {
  const { readFileSync: read } = await import('node:fs')
  const { join: joinPath } = await import('node:path')
  const lookup = (locale: string, key: string) =>
    key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
      JSON.parse(read(joinPath(process.cwd(), 'messages', `${locale}.json`), 'utf8')))
  return {
    setRequestLocale: (locale: string) => { state.requestLocale = locale },
    getLocale: async () => { state.order.push('getLocale'); return state.requestLocale ?? 'sq' },
    getTranslations: async (namespace?: string) => {
      state.order.push('getTranslations')
      const locale = state.requestLocale ?? 'sq'
      return (key: string) => {
        const value = lookup(locale, namespace ? `${namespace}.${key}` : key)
        return typeof value === 'string' ? value : `${namespace}.${key}`
      }
    },
  }
})
vi.mock('@/lib/auth/staff', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  requireStaffPage: async () => { state.order.push('requireStaffPage'); return { userId: 'u-admin', role: 'admin' } },
}))
vi.mock('@/lib/supabase/admin', () => {
  const empty = { data: null, error: null, count: 0 }
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'order', 'limit', 'not', 'is', 'ilike', 'or', 'range']) chain[m] = () => chain
  chain.single = async () => empty
  chain.maybeSingle = async () => empty
  return { createAdminClient: () => ({ from: () => chain }) }
})
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined, updateTag: () => undefined, unstable_cache: (fn: unknown) => fn }))

const ADMIN_ROOT = join(process.cwd(), 'src', 'app', '[locale]', 'admin')
const relative = (file: string) => file.slice(process.cwd().length + 1).split('\\').join('/')

function routeFiles(dir = ADMIN_ROOT, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { if (entry.name !== '__tests__') routeFiles(full, out) }
    else if (entry.name === 'page.tsx' || entry.name === 'layout.tsx') out.push(full)
  }
  return out.sort()
}

/** the text of a top-level function, from its signature to its closing brace at the start of a line */
function functionText(text: string, signature: RegExp): string | null {
  const match = signature.exec(text)
  if (!match) return null
  const end = text.slice(match.index).search(/\n\}(?:\r?\n|$)/)
  return text.slice(match.index, end < 0 ? text.length : match.index + end)
}

const TRANSLATES = /\b(?:getTranslations|getLocale|getMessages)\(/

/** the key each page heading renders (`AdminPageHeader` title, or the heading of the client view it renders) */
const HEADINGS: Record<string, string> = {
  'src/app/[locale]/admin/arbitration/page.tsx': 'admin.pages.arbitration_title',
  'src/app/[locale]/admin/companies/page.tsx': 'admin.pages.companies_title',
  'src/app/[locale]/admin/currency/page.tsx': 'admin.currency.title',
  'src/app/[locale]/admin/email-templates/page.tsx': 'admin.pages.email_templates_title',
  'src/app/[locale]/admin/footer/page.tsx': 'admin.pages.footer_title',
  'src/app/[locale]/admin/inquiries/sales/page.tsx': 'admin.pages.inquiries_sales_title',
  'src/app/[locale]/admin/inquiries/support/page.tsx': 'admin.pages.inquiries_support_title',
  'src/app/[locale]/admin/listings/page.tsx': 'admin.pages.listings_title',
  'src/app/[locale]/admin/locations/page.tsx': 'admin.pages.locations_title',
  'src/app/[locale]/admin/pages/page.tsx': 'admin.pages.title',
  'src/app/[locale]/admin/permissions/page.tsx': 'admin.permissions.title',
  'src/app/[locale]/admin/popular-locations/page.tsx': 'admin.pages.popular_locations_title',
  'src/app/[locale]/admin/property-types/page.tsx': 'admin.property_types.title',
  'src/app/[locale]/admin/reports/page.tsx': 'admin.pages.reports_title',
  'src/app/[locale]/admin/settings/page.tsx': 'admin.pages.settings_title',
  'src/app/[locale]/admin/support/page.tsx': 'admin.pages.support_title',
  'src/app/[locale]/admin/users/new/page.tsx': 'admin.user_profile.header.new_user_title',
  'src/app/[locale]/admin/users/page.tsx': 'admin.pages.users_title',
  'src/app/[locale]/admin/users/[id]/page.tsx': 'admin.user_profile.header.title_fallback',
}

const messages = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(readFileSync(join(process.cwd(), 'messages', `${l}.json`), 'utf8'))])) as Record<Locale, unknown>
const message = (locale: Locale, key: string) => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages[locale])

beforeEach(() => {
  state.adminCookie = 'it'
  state.requestLocale = undefined
  state.order = []
})

describe('adminLanguage', () => {
  it('[AC7] every admin page and generateMetadata awaits getAdminLocale() before it translates, after requireStaffPage()', () => {
    const files = routeFiles()
    expect(files.length, 'the scanner found the admin pages').toBeGreaterThanOrEqual(20)
    const offenders: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      const isPage = file.endsWith('page.tsx')
      if (isPage && /export const metadata\s*(?::[^=]+)?=\s*\{[^}]*\btitle\s*:\s*['"`]/.test(text)) offenders.push(`${relative(file)}: a static metadata title`)
      for (const [name, signature] of [['page', /export default (?:async )?function \w+\s*\(/], ['generateMetadata', /export (?:async )?function generateMetadata\s*\(/]] as const) {
        const body = functionText(text, signature)
        if (!body) continue
        const translates = body.search(TRANSLATES)
        if (translates >= 0 && name === 'page' && file.endsWith('layout.tsx')) {
          // Task 1002 (owner decision 2026-12-16): the layout function takes its language from the slug (`setRequestLocale(locale)`) and reads the messages for its provider only after the viewer check;
          // the layout's `generateMetadata` keeps the rule of the pages below
          const slug = body.indexOf('setRequestLocale(locale)')
          if (slug < 0 || slug > translates) offenders.push(`${relative(file)} ${name}: translates before setRequestLocale(locale)`)
          const viewer = body.indexOf('await requireViewer()')
          if (viewer < 0 || viewer > translates) offenders.push(`${relative(file)} ${name}: reads the messages before await requireViewer()`)
        } else if (translates >= 0) {
          const locale = body.indexOf('await getAdminLocale()')
          if (locale < 0 || locale > translates) offenders.push(`${relative(file)} ${name}: translates before await getAdminLocale()`)
        }
        if (isPage) {
          const first = body.indexOf('await ')
          if (!body.slice(first).startsWith('await requireStaffPage(')) offenders.push(`${relative(file)} ${name}: the first await is not requireStaffPage()`)
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it.each(LOCALES)('[AC7] each generateMetadata returns its heading in the language of the slug (%s), after the staff check; the admin-locale cookie changes nothing', async (locale) => {
    const failures: string[] = []
    const props = { params: Promise.resolve({ id: '00000000-0000-4000-8000-0000000000aa' }), searchParams: Promise.resolve({}) }
    for (const [file, key] of Object.entries(HEADINGS)) {
      state.adminCookie = locale === 'it' ? 'sq' : 'it'   // a cookie of another language: never read
      state.requestLocale = locale                          // the request locale: the [locale] slug of the address
      state.order = []
      const mod = (await import(/* @vite-ignore */ join(process.cwd(), file))) as { generateMetadata?: (p: unknown) => Promise<{ title?: unknown }> }
      if (!mod.generateMetadata) { failures.push(`${file}: no generateMetadata`); continue }
      const expected = message(locale, key)
      if (typeof expected !== 'string') { failures.push(`${file}: ${key} is missing in ${locale}`); continue }
      const { title } = await mod.generateMetadata(props)
      if (title !== `${expected} — Admin`) failures.push(`${file}: title ${JSON.stringify(title)}, expected ${JSON.stringify(`${expected} — Admin`)}`)
      if (state.order[0] !== 'requireStaffPage') failures.push(`${file}: ${state.order[0]} ran before requireStaffPage`)
    }
    expect(failures, failures.join('\n')).toEqual([])
  }, 120_000)
})
