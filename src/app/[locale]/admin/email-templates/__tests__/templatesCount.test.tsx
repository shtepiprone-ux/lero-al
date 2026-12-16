// @vitest-environment node
/**
 * Task 1000 Revision 1 (AC6, F1, O1000-3): the number under the heading of the e-mail templates page is the number of templates, one per key, as the cards of
 * `AdminEmailTemplatesManager` (`groupByKey`), not the number of rows (one row per key and language).
 *  - ten rows of four keys (4, 4, 1 and 1 languages) → 4; no rows → 0; no data at all → 0;
 *  - the manager still gets every row, in the order the page read them.
 * The real page runs. The staff guard, the admin locale, `next-intl/server`, the viewer and the admin client are doubles (a page-render test cannot run the real
 * guard outside a request scope; its order is proved by staffPage.security.test.ts). The double's `count` is the number of rows, as the database's own. Every row is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const state = vi.hoisted(() => ({
  rows: null as Record<string, unknown>[] | null,
}))

vi.mock('@/lib/auth/staff', () => ({ requireStaffPage: async () => ({ userId: 'u-viewer', role: 'admin' }) }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => ({ ok: true, role: 'admin' }) }))
vi.mock('@/lib/admin/getAdminLocale', () => ({ getAdminLocale: async () => 'en' }))
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: { count?: number }) => (values ? `${key}:${values.count}` : key),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const answer = { data: state.rows, count: state.rows ? state.rows.length : null }
      const chain = {
        select: () => chain,
        order: () => chain,
        then: (resolve: (value: typeof answer) => unknown) => resolve(answer),
      }
      return chain
    },
  }),
}))

const row = (key: string, locale: string) => ({ id: `${key}-${locale}`, key, locale, subject: key, html_body: '', variables: [], is_active: true })

const TEN_ROWS = [
  row('listing_approved', 'en'), row('listing_approved', 'it'), row('listing_approved', 'sq'), row('listing_approved', 'uk'),
  row('price_change', 'en'), row('price_change', 'it'), row('price_change', 'sq'), row('price_change', 'uk'),
  row('welcome', 'sq'),
  row('report_resolved', 'sq'),
]

/** the heading's subtitle and the manager's props of the page's tree */
function parts(tree: ReactElement): { subtitle: string; templates: unknown; isAdmin: unknown } {
  const children = (tree.props as { children: ReactElement[] }).children
  return {
    subtitle: (children[0].props as { subtitle: string }).subtitle,
    ...(children[1].props as { templates: unknown; isAdmin: unknown }),
  }
}

beforeEach(() => {
  state.rows = TEN_ROWS
})

describe('the e-mail templates page counts templates, not language versions (Task 1000 AC6)', () => {
  it('ten rows of four keys read 4', async () => {
    const { default: Page } = await import('../page')
    const { subtitle, templates, isAdmin } = parts(await Page())
    expect(subtitle).toBe('email_templates_subtitle:4')
    expect(templates).toEqual(TEN_ROWS)
    expect(isAdmin).toBe(true)
  })

  it('no rows read 0', async () => {
    state.rows = []
    const { default: Page } = await import('../page')
    const { subtitle, templates } = parts(await Page())
    expect(subtitle).toBe('email_templates_subtitle:0')
    expect(templates).toEqual([])
  })

  it('no data at all reads 0 and hands the manager an empty list', async () => {
    state.rows = null
    const { default: Page } = await import('../page')
    const { subtitle, templates } = parts(await Page())
    expect(subtitle).toBe('email_templates_subtitle:0')
    expect(templates).toEqual([])
  })

  it('one key in four languages reads 1', async () => {
    state.rows = TEN_ROWS.slice(0, 4)
    const { default: Page } = await import('../page')
    expect(parts(await Page()).subtitle).toBe('email_templates_subtitle:1')
  })
})
