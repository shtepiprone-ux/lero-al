// @vitest-environment node
/**
 * Task 1234 AC4: `openChat({ listingId })` opens the viewer's chat of one listing. Owner, 2026-12-24: a chat with no message is not stored, so with no chat yet the action answers the
 * listing for a draft and writes nothing; the chat is made with its first message (`sendChatMessage`, the file route).
 *  - SEC-1234-OPEN-DENY: an anonymous caller, a failed identity lookup, a malformed or missing id, the viewer's own listing, a listing that is not active and one the viewer cannot read are
 *    refused; the first two and the malformed id before any database call;
 *  - SEC-1251-OPEN-NO-ROW: no call inserts anything;
 *  - SEC-1234-OPEN-ALLOW: the lookup is by the listing and the viewer, and the existing chat's id comes back;
 *  - no database text is in any answer.
 * The real action runs. The doubles are the session identity and a scripted database client; the database's own rules are proved by `chatPolicies.integration.test.ts`.
 * Every value is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Failure = { code?: string; message?: string } | null
  type Answer = { data: unknown; error: Failure }
  type Call = { table: string; op: 'select' | 'insert' | 'update' | 'upsert'; payload?: unknown; options?: unknown; filters: [string, unknown][] }
  const state = {
    viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
    created: 0,
    calls: [] as Call[],
    answer: ((): Answer => ({ data: null, error: null })) as (call: Call) => Answer,
  }
  function from(table: string) {
    const call: Call = { table, op: 'select', filters: [] }
    const finish = () => {
      state.calls.push(call)
      return Promise.resolve(state.answer(call))
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      insert: (payload: unknown) => { call.op = 'insert'; call.payload = payload; return chain },
      update: (payload: unknown) => { call.op = 'update'; call.payload = payload; return chain },
      upsert: (payload: unknown, options: unknown) => { call.op = 'upsert'; call.payload = payload; call.options = options; return chain },
      eq: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
      single: finish,
      maybeSingle: finish,
      then: (resolve: (value: Answer) => unknown, reject: (reason: unknown) => unknown) => finish().then(resolve, reject),
    }
    return chain
  }
  return { state, client: { from } }
})

vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.state.viewer }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.state.created += 1; return h.client } }))

import { openChat } from '../openChat'

const VIEWER = '11111111-1111-4111-8111-111111111111'
const LISTING = '22222222-2222-4222-8222-222222222222'
const CHAT = '33333333-3333-4333-8333-333333333333'
/** an active listing of someone else, as the viewer's session reads it */
const ROW = { user_id: '99999999-9999-4999-8999-999999999999', title: 'Flat in Tirana', slug: 'flat', status: 'active' }

beforeEach(() => {
  h.state.viewer = { ok: true, userId: VIEWER, role: 'user' }
  h.state.created = 0
  h.state.calls.length = 0
  h.state.answer = () => ({ data: null, error: null })
})

describe('SEC-1234-OPEN-DENY', () => {
  it('[SEC-1234-OPEN-DENY] an anonymous caller is forbidden before any database call', async () => {
    h.state.viewer = { ok: false, reason: 'unauthenticated' }
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'forbidden' })
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
  })

  it('[SEC-1234-OPEN-DENY] a failed identity lookup is save_failed, not "sign in", and calls nothing', async () => {
    h.state.viewer = { ok: false, reason: 'lookup_failed' }
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'save_failed' })
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
  })

  it.each([['an empty string', ''], ['text', 'not-an-id'], ['a number', 42], ['undefined', undefined], ['an object', {}], ['an injection', `${LISTING}' or '1'='1`]])(
    '[SEC-1234-OPEN-DENY] %s is not a listing id: validation, no database call',
    async (_label, listingId) => {
      expect(await openChat({ listingId } as never)).toEqual({ error: 'validation' })
      expect(await openChat(null as never)).toEqual({ error: 'validation' })
      expect(h.state.created).toBe(0)
      expect(h.state.calls).toEqual([])
    },
  )

  /** no chat yet, and the listing is this row */
  const listingIs = (row: Record<string, unknown> | null) => {
    h.state.answer = (call) => (call.table === 'listings' ? { data: row, error: null } : { data: null, error: null })
  }

  it('[SEC-1234-OPEN-DENY] the viewer\'s own listing is own_listing', async () => {
    listingIs({ ...ROW, user_id: VIEWER })
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'own_listing' })
  })

  it.each(['sold', 'rented', 'archived', 'expired', 'pending', 'inactive'])('[SEC-1234-OPEN-DENY] a %s listing is listing_closed', async (status) => {
    listingIs({ ...ROW, status })
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'listing_closed' })
  })

  it('[SEC-1234-OPEN-DENY] a listing the viewer cannot read is not_found', async () => {
    listingIs(null)
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'not_found' })
  })

  it('[SEC-1234-OPEN-DENY] an unknown database failure is save_failed and no database text is answered', async () => {
    h.state.answer = (call) => (call.table === 'listings' ? { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE relation "secret_table"' } } : { data: null, error: null })
    const answer = await openChat({ listingId: LISTING })
    expect(answer).toEqual({ error: 'save_failed' })
    expect(JSON.stringify(answer)).not.toContain('MARKER-DB-MESSAGE')
  })

  it('[SEC-1234-OPEN-DENY] a failed read of the existing chat is an error and nothing is inserted', async () => {
    h.state.answer = () => ({ data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } })
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'save_failed' })
    expect(h.state.calls.filter((call) => call.op === 'insert')).toEqual([])
  })
})

describe('SEC-1234-OPEN-ALLOW', () => {
  it('[SEC-1251-OPEN-NO-ROW] with no chat yet it answers the listing for a draft and writes nothing, whatever else the caller sends', async () => {
    h.state.answer = (call) => (call.table === 'listings' ? { data: ROW, error: null } : { data: null, error: null })
    const forged = { listingId: LISTING, visitorId: 'other-visitor', ownerId: 'other-owner', listing_title: 'forged', blocked_by: 'someone' }
    expect(await openChat(forged as never)).toEqual({ listing: { title: ROW.title, slug: ROW.slug, status: 'active' } })
    expect(h.state.calls.map((call) => [call.table, call.op])).toEqual([['chats', 'select'], ['listings', 'select']])
    expect(h.state.calls[1].filters).toEqual([['id', LISTING]])
  })

  it('[SEC-1234-OPEN-ALLOW] the lookup is by the listing and by the viewer, so the existing chat comes back and nothing else is read', async () => {
    h.state.answer = (call) => (call.op === 'select' ? { data: { id: CHAT }, error: null } : { data: null, error: null })
    expect(await openChat({ listingId: LISTING })).toEqual({ chatId: CHAT })
    expect(h.state.calls).toHaveLength(1)
    expect(h.state.calls[0]).toMatchObject({ table: 'chats', op: 'select' })
    expect(h.state.calls[0].filters).toEqual([['listing_id', LISTING], ['visitor_id', VIEWER]])
  })
})
