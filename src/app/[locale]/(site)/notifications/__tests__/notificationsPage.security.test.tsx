// @vitest-environment node
/**
 * Security (Task 993 AC2): the notifications page shows only the viewer's own notifications.
 *  - a guest is sent to sign-in with `next` and `session=lost` before anything is read (T2);
 *  - `lookup_failed` renders the error state and reads nothing (fail closed);
 *  - the list and the `?id=` row are read through the SESSION client (row security: `auth.uid() = user_id`), never the service-role client;
 *  - SEC-993-NOTIF-READ-DENY: an id the session read does not return (another person's notification, an unknown one) and an id that is not a UUID render "not found" for the
 *    pane, hand it no row, and mark nothing read (T1).
 * The REAL page runs; the identity, the database client, the translations and the view are doubles. Every id is synthetic.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'

const OWN_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'

interface Call { table: string; select: string; opts: unknown; order: unknown; range: [number, number] | null; eq: [string, unknown][] }

const state = vi.hoisted(() => ({
  viewer: { ok: true, userId: 'viewer-1', role: 'user' } as { ok: true; userId: string; role: string | null } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
  /** the rows the SESSION client returns: only the viewer's own (what row security leaves) */
  rows: [] as { id: string; link?: string | null }[],
  /** what `getListingAccessState` answers (Task 1108) and the slugs it was asked about */
  access: 'public' as 'missing' | 'public' | 'hidden',
  accessCalls: [] as string[],
  readFails: false,
  /** an error the LIST read answers with (the `?id=` read is unaffected), e.g. `{ code: 'PGRST103' }` for a range past the last row */
  listError: null as { code?: string; message: string } | null,
  calls: [] as Call[],
  clientsMade: 0,
  adminUsed: false,
  redirected: null as string | null,
  viewProps: null as Record<string, unknown> | null,
  markRead: vi.fn(),
  /** runs while the LIST read is answered (Task 1237 AC7: what happens during the read) */
  duringListRead: null as (() => void) | null,
}))

function makeClient() {
  return {
    from: (table: string) => {
      const call: Call = { table, select: '', opts: undefined, order: null, range: null, eq: [] }
      state.calls.push(call)
      const q: Record<string, unknown> = {}
      q.select = (cols: string, opts?: unknown) => { call.select = cols; call.opts = opts; return q }
      q.order = (column: string, options: unknown) => { call.order = [column, options]; return q }
      q.range = (from: number, to: number) => { call.range = [from, to]; return q }
      q.eq = (column: string, value: unknown) => { call.eq.push([column, value]); return q }
      q.maybeSingle = async () => {
        if (state.readFails) return { data: null, error: { message: 'down' } }
        const id = call.eq.find(([column]) => column === 'id')?.[1]
        return { data: state.rows.find(row => row.id === id) ?? null, error: null }
      }
      q.then = (resolve: (value: unknown) => void) => {
        state.duringListRead?.()
        resolve(
          state.listError
            ? { data: null, count: null, error: state.listError }
            : state.readFails
            ? { data: null, count: null, error: { message: 'down' } }
            : { data: state.rows.slice(call.range?.[0] ?? 0, (call.range?.[1] ?? 0) + 1), count: state.rows.length, error: null },
        )
      }
      return q
    },
  }
}

vi.mock('next/navigation', () => ({
  redirect: (to: string) => { state.redirected = to; throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => state.viewer }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { state.clientsMade++; return makeClient() } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { state.adminUsed = true; return makeClient() } }))
vi.mock('@/modules/notifications/lib/mutations', () => ({ markNotificationRead: state.markRead, markAllNotificationsRead: vi.fn() }))
vi.mock('@/modules/listings/lib/listingAccessState', () => ({
  getListingAccessState: async (slug: string) => { state.accessCalls.push(slug); return state.access },
}))
vi.mock('@/modules/notifications/components/NotificationsPageView', () => ({
  NotificationsPageView: (props: Record<string, unknown>) => { state.viewProps = props; return <div data-testid="view" /> },
}))

import NotificationsPage, { generateMetadata } from '../page'

const COLUMNS = 'id, user_id, type, title, body, link, is_read, created_at, template_id, template_params'

async function renderPage(search: Record<string, string | string[] | undefined> = {}, locale = 'uk') {
  const page = await NotificationsPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(search) })
  return renderToStaticMarkup(<MantineProvider theme={theme} env="test">{page}</MantineProvider>)
}

beforeEach(() => {
  state.viewer = { ok: true, userId: 'viewer-1', role: 'user' }
  state.rows = [{ id: OWN_ID }]
  state.access = 'public'
  state.accessCalls = []
  state.readFails = false
  state.listError = null
  state.calls = []
  state.clientsMade = 0
  state.adminUsed = false
  state.redirected = null
  state.viewProps = null
  state.duringListRead = null
  state.markRead.mockReset()
})

describe('the notifications page — who gets in', () => {
  it('a guest is sent to sign-in with `next` and `session=lost`, and nothing is read', async () => {
    state.viewer = { ok: false, reason: 'unauthenticated' }
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT')
    expect(state.redirected).toBe(`/uk/auth/login?next=${encodeURIComponent('/uk/notifications')}&session=lost`)
    expect(state.clientsMade).toBe(0)
    expect(state.calls).toEqual([])
    expect(state.viewProps).toBeNull()
  })

  it('a failed lookup of the account renders the error state and reads nothing (fail closed)', async () => {
    state.viewer = { ok: false, reason: 'lookup_failed' }
    const html = await renderPage({ id: OWN_ID })
    expect(html).toContain('data-testid="view"')
    expect(state.viewProps).toMatchObject({ failed: true, notifications: [], selected: null })
    expect(state.clientsMade).toBe(0)
    expect(state.calls).toEqual([])
    expect(state.adminUsed).toBe(false)
  })

  it('a language outside the four is a 404 before any identity or database access', async () => {
    await expect(renderPage({}, 'xx')).rejects.toThrow('NEXT_NOT_FOUND')
    expect(state.clientsMade).toBe(0)
  })

  it('the title of the page comes from the translations', async () => {
    expect(await generateMetadata({ params: Promise.resolve({ locale: 'uk' }) })).toEqual({ title: 'page_title | Lero.al' })
  })
})

describe('the notifications page — what is read, and with which client', () => {
  it('the list is the viewer\'s rows, newest first, 20 per page with the exact count, through the session client only', async () => {
    await renderPage()
    expect(state.adminUsed).toBe(false)
    const list = state.calls.filter(call => call.table === 'notifications')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ select: COLUMNS, opts: { count: 'exact' }, order: ['created_at', { ascending: false }], range: [0, 19], eq: [] })
    expect(state.calls.every(call => call.table === 'notifications')).toBe(true)
    expect(state.viewProps).toMatchObject({ failed: false, notifications: [{ id: OWN_ID }], total: 1, page: 1, perPage: 20, idGiven: false, selected: null })
  })

  it.each([
    ['3', [40, 59], 3],
    ['abc', [0, 19], 1],
    ['0', [0, 19], 1],
    ['-2', [0, 19], 1],
    ['2.5', [0, 19], 1],
  ])('?page=%s reads the range %j (page %i)', async (raw, range, page) => {
    await renderPage({ page: raw })
    expect(state.calls[0].range).toEqual(range)
    expect(state.viewProps).toMatchObject({ page })
  })

  it('a failed list read renders the error state', async () => {
    state.readFails = true
    await renderPage()
    expect(state.viewProps).toMatchObject({ failed: true, notifications: [] })
  })

  // Task 993 Revision 1 F5: a number that is not a safe integer is not a page number; the range it would build is unusable.
  it.each([
    ['a number beyond the safe integers', '99999999999999999999'],
    ['the largest safe integer, whose first row is not one', String(Number.MAX_SAFE_INTEGER)],
  ])('?page= %s reads the first page', async (_label, raw) => {
    await renderPage({ page: raw })
    expect(state.calls[0].range).toEqual([0, 19])
    expect(state.viewProps).toMatchObject({ failed: false, page: 1 })
  })

  // Task 993 Revision 1 F5: PostgREST answers 416 `PGRST103` for a range past the last row (a stale or edited link): not a failure, so not an error state and not a log line.
  describe('a list read past the last page (PGRST103)', () => {
    let logged: ReturnType<typeof vi.spyOn>
    beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })
    afterEach(() => { logged.mockRestore() })

    it('redirects to the address without `page`, and logs nothing', async () => {
      state.listError = { code: 'PGRST103', message: 'Requested range not satisfiable' }
      await expect(renderPage({ page: '99' })).rejects.toThrow('NEXT_REDIRECT')
      expect(state.redirected).toBe('/uk/notifications')
      expect(logged).not.toHaveBeenCalled()
    })

    it('keeps a valid `id` in the address', async () => {
      state.listError = { code: 'PGRST103', message: 'Requested range not satisfiable' }
      await expect(renderPage({ page: '99', id: OWN_ID })).rejects.toThrow('NEXT_REDIRECT')
      expect(state.redirected).toBe(`/uk/notifications?id=${OWN_ID}`)
      expect(logged).not.toHaveBeenCalled()
    })

    it('drops an `id` that is not a UUID from the address', async () => {
      state.listError = { code: 'PGRST103', message: 'Requested range not satisfiable' }
      await expect(renderPage({ page: '99', id: 'abc' })).rejects.toThrow('NEXT_REDIRECT')
      expect(state.redirected).toBe('/uk/notifications')
    })

    it('on the first page it is a failed read (an address without `page` would loop): the error state, logged', async () => {
      state.listError = { code: 'PGRST103', message: 'Requested range not satisfiable' }
      await renderPage()
      expect(state.redirected).toBeNull()
      expect(state.viewProps).toMatchObject({ failed: true, notifications: [] })
      expect(logged).toHaveBeenCalledTimes(1)
    })

    it('any other list error stays the error state, logged', async () => {
      state.listError = { code: '57014', message: 'timeout' }
      await renderPage({ page: '99' })
      expect(state.redirected).toBeNull()
      expect(state.viewProps).toMatchObject({ failed: true, notifications: [] })
      expect(logged).toHaveBeenCalledTimes(1)
    })
  })

  it('?id= of the viewer\'s own notification is read through the session client by that id and handed to the pane', async () => {
    await renderPage({ id: OWN_ID })
    expect(state.adminUsed).toBe(false)
    const byId = state.calls.filter(call => call.eq.some(([column]) => column === 'id'))
    expect(byId).toHaveLength(1)
    expect(byId[0]).toMatchObject({ table: 'notifications', select: COLUMNS, eq: [['id', OWN_ID]] })
    expect(state.viewProps).toMatchObject({ idGiven: true, selected: { id: OWN_ID } })
  })
})

describe('the notifications page — the server\'s time goes to the view (Task 1237 AC7)', () => {
  const SERVER_NOW = '2026-06-15T12:00:00.000Z'
  let logged: ReturnType<typeof vi.spyOn>
  beforeEach(() => { vi.setSystemTime(SERVER_NOW); logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.useRealTimers(); logged.mockRestore() })

  it('[AC7] a page with rows hands the view `now`', async () => {
    await renderPage()
    expect(state.viewProps).toMatchObject({ failed: false, notifications: [{ id: OWN_ID }], now: SERVER_NOW })
  })

  it.each([
    ['a failed lookup of the account', () => { state.viewer = { ok: false, reason: 'lookup_failed' } }],
    ['a failed list read', () => { state.readFails = true }],
  ])('[AC7] the failed page (%s) hands the view `now` too', async (_label, arrange) => {
    arrange()
    await renderPage()
    expect(state.viewProps).toMatchObject({ failed: true, now: SERVER_NOW })
  })

  it('[AC7] `now` is read after the rows, so a row stored while they are read is not later than it', async () => {
    state.duringListRead = () => vi.setSystemTime('2026-06-15T12:00:05.000Z')
    await renderPage()
    expect(state.viewProps).toMatchObject({ now: '2026-06-15T12:00:05.000Z' })
  })
})

describe('the notifications page — a link to a deleted listing (Task 1108 AC3)', () => {
  const LISTING_LINK = '/sq/listings/test1-mqidv5is'

  it.each([
    ['missing', true],
    ['public', false],
    ['hidden', false],
  ] as const)('[AC3] the selected row names a listing, the answer is %s: asked once with its slug, selectedLinkGone is %s', async (answer, gone) => {
    state.rows = [{ id: OWN_ID, link: LISTING_LINK }]
    state.access = answer
    await renderPage({ id: OWN_ID })
    expect(state.accessCalls).toEqual(['test1-mqidv5is'])
    expect(state.viewProps).toMatchObject({ idGiven: true, selected: { id: OWN_ID }, selectedLinkGone: gone })
  })

  it('[AC3] an absolute stored link of the site names the same listing', async () => {
    state.rows = [{ id: OWN_ID, link: 'https://lero.al/sq/listings/test1-mqidv5is' }]
    state.access = 'missing'
    await renderPage({ id: OWN_ID })
    expect(state.accessCalls).toEqual(['test1-mqidv5is'])
    expect(state.viewProps).toMatchObject({ selectedLinkGone: true })
  })

  it('[AC3] no selection: the listing is never asked about, even when the listed rows name listings', async () => {
    state.rows = [{ id: OWN_ID, link: LISTING_LINK }]
    state.access = 'missing'
    await renderPage()
    expect(state.accessCalls).toEqual([])
    expect(state.viewProps).toMatchObject({ selected: null, selectedLinkGone: false })
  })

  it.each([
    ['a listing search', '/sq/listings?city=tirane'],
    ['the create page', '/sq/listings/create'],
    ['a cabinet link', '/sq/cabinet?tab=searches'],
    ['no link', null],
    ['a foreign address', 'https://evil.com/sq/listings/x'],
  ])('[AC3] the selected row has %s: the listing is never asked about', async (_label, link) => {
    state.rows = [{ id: OWN_ID, link }]
    state.access = 'missing'
    await renderPage({ id: OWN_ID })
    expect(state.accessCalls).toEqual([])
    expect(state.viewProps).toMatchObject({ selected: { id: OWN_ID }, selectedLinkGone: false })
  })

  it('[AC3] an id that is not one of the viewer\'s rows: nothing is asked', async () => {
    state.rows = [{ id: OWN_ID, link: LISTING_LINK }]
    await renderPage({ id: OTHER_ID })
    expect(state.accessCalls).toEqual([])
    expect(state.viewProps).toMatchObject({ selected: null, selectedLinkGone: false })
  })

  it('[AC3] the list read is unchanged: the session client, the same columns, order and range, and no other read of notifications', async () => {
    state.rows = [{ id: OWN_ID, link: LISTING_LINK }]
    await renderPage({ id: OWN_ID })
    const list = state.calls.filter(call => call.table === 'notifications' && call.range)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ select: COLUMNS, opts: { count: 'exact' }, order: ['created_at', { ascending: false }], range: [0, 19], eq: [] })
    expect(state.calls.every(call => call.table === 'notifications')).toBe(true)
    expect(state.adminUsed).toBe(false)
  })
})

describe('[SEC-993-NOTIF-READ-DENY] an id that is not one of the viewer\'s rows', () => {
  it('another person\'s notification id (row security returns no row): "not found" for the pane, no row, nothing marked read', async () => {
    await renderPage({ id: OTHER_ID })
    expect(state.calls.some(call => call.eq.some(([column, value]) => column === 'id' && value === OTHER_ID))).toBe(true)
    expect(state.viewProps).toMatchObject({ idGiven: true, selected: null })
    expect(state.markRead).not.toHaveBeenCalled()
    expect(state.adminUsed).toBe(false)
  })

  it('an unknown UUID: "not found", nothing marked read', async () => {
    await renderPage({ id: '99999999-9999-4999-8999-999999999999' })
    expect(state.viewProps).toMatchObject({ idGiven: true, selected: null })
    expect(state.markRead).not.toHaveBeenCalled()
  })

  it.each([
    ['a word', 'abc'],
    ['an injection attempt', `${OWN_ID}' or '1'='1`],
    ['a path', '../../etc/passwd'],
    ['a UUID with a suffix', `${OWN_ID}x`],
    ['an empty value', ''],
    ['a list of ids', [OWN_ID, OTHER_ID]],
  ])('%s is not a UUID: "not found", no read by that id, nothing marked read', async (_label, id) => {
    await renderPage({ id: id as string | string[] })
    expect(state.calls.some(call => call.eq.some(([column]) => column === 'id'))).toBe(false)
    expect(state.viewProps).toMatchObject({ idGiven: true, selected: null })
    expect(state.markRead).not.toHaveBeenCalled()
  })

  it('a failed read of the id is "not found", never the row', async () => {
    state.readFails = true
    await renderPage({ id: OWN_ID })
    expect(state.viewProps).toMatchObject({ selected: null })
  })
})
