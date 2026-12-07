/**
 * Task 1152 Revision 1 (owner O1152-16, 2026-12-07): the page read `.limit(200)` of 216 locations, so 16 were never listed. The list keeps `main`'s 200 rows a
 * page and pages through the rest (`?page=`), and the admin search (`?q=`) finds a location by any of its four names; the search text stays a value of the
 * PostgREST filter (`orContains`, Task 923 Revision 7 S8). The staff guard, the locale, the translations and the database are doubles, as in
 * `src/app/[locale]/admin/footer/__tests__/footerPage.test.tsx`; the page's element tree is read without rendering it.
 */
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminLocationsManager } from '@/components/admin/AdminLocationsManager'
import { orContains } from '@/lib/postgrest/escape'
import AdminLocationsPage from '../page'

const LOCATIONS = Array.from({ length: 216 }, (_, i) => ({ id: i + 1, name_al: `Location ${i + 1}`, type: 'city' }))
const calls: unknown[][] = []

function query(table: string) {
  const range = { from: 0, to: LOCATIONS.length - 1 }
  const builder = {
    select: (...args: unknown[]) => { calls.push([table, 'select', ...args]); return builder },
    order: (...args: unknown[]) => { calls.push([table, 'order', ...args]); return builder },
    eq: (...args: unknown[]) => { calls.push([table, 'eq', ...args]); return builder },
    in: (...args: unknown[]) => { calls.push([table, 'in', ...args]); return builder },
    or: (...args: unknown[]) => { calls.push([table, 'or', ...args]); return builder },
    limit: (n: number) => { calls.push([table, 'limit', n]); range.to = range.from + n - 1; return builder },
    range: (from: number, to: number) => { calls.push([table, 'range', from, to]); range.from = from; range.to = to; return builder },
    then: (resolve: (value: { data: unknown[]; count: number }) => unknown) =>
      resolve({ data: LOCATIONS.slice(range.from, range.to + 1), count: LOCATIONS.length }),
  }
  return builder
}

vi.mock('@/lib/auth/staff', () => ({
  requireStaffPage: vi.fn(async (options: unknown) => { calls.push(['requireStaffPage', options]); return { userId: 'u-admin', role: 'admin' } }),
}))
vi.mock('@/lib/admin/getAdminLocale', () => ({ getAdminLocale: async () => 'en' }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/modules/admin/actions', () => ({ createLocation: vi.fn(), updateLocation: vi.fn(), deleteLocation: vi.fn(), toggleLocationFeatured: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (table: string) => query(table) }) }))

/** the first element of the tree whose type is `type` */
function find(node: unknown, type: unknown): React.ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) { const hit = find(child, type); if (hit) return hit }
    return null
  }
  if (!React.isValidElement(node)) return null
  if (node.type === type) return node as React.ReactElement<Record<string, unknown>>
  return find((node.props as { children?: unknown }).children, type)
}

async function managerFor(searchParams: Record<string, string>) {
  const manager = find(await AdminLocationsPage({ searchParams: Promise.resolve(searchParams) }), AdminLocationsManager)
  expect(manager).not.toBeNull()
  return manager!.props
}

beforeEach(() => { calls.length = 0 })

describe('AdminLocationsPage: every location is reachable (O1152-16)', () => {
  it('lists the 201st location on the second page', async () => {
    const props = await managerFor({ page: '2' })
    const ids = (props.locations as { id: number }[]).map(l => l.id)
    expect(ids).toContain(201)
    expect(ids).toEqual(LOCATIONS.slice(200).map(l => l.id))
    expect(props).toMatchObject({ page: 2, total: 216, perPage: 200 })
  })

  it('keeps 200 rows a page, the first page from the first location', async () => {
    const props = await managerFor({})
    expect((props.locations as unknown[]).length).toBe(200)
    expect((props.locations as { id: number }[])[0].id).toBe(1)
    expect(props).toMatchObject({ page: 1, total: 216, perPage: 200, searchQuery: '' })
    expect(calls).toContainEqual(['locations', 'range', 0, 199])
  })

  it('reads a page number that is not a positive whole number as the first page', async () => {
    for (const page of ['0', '-3', 'abc', '1.5']) {
      calls.length = 0
      const props = await managerFor({ page })
      expect(props.page, page).toBe(1)
      expect(calls, page).toContainEqual(['locations', 'range', 0, 199])
    }
  })

  it('searches the four names with the text kept a value of the filter, and keeps the type filter', async () => {
    const q = 'Tir,type.eq.region'
    const props = await managerFor({ q: ` ${q} `, type: 'city' })
    expect(calls).toContainEqual(['locations', 'or', orContains(['name_al', 'name_en', 'name_uk', 'name_it'], q)])
    expect(calls).toContainEqual(['locations', 'eq', 'type', 'city'])
    expect(props).toMatchObject({ searchQuery: ` ${q} `, activeType: 'city' })
  })

  it('checks the viewer before the first read', async () => {
    await managerFor({})
    expect(calls[0]).toEqual(['requireStaffPage', { page: 'page.locations' }])
  })
})
