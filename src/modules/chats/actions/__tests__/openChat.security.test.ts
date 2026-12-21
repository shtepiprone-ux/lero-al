// @vitest-environment node
/**
 * Task 1234 AC4: `openChat({ listingId })` opens the viewer's chat of one listing, or returns the one that is there.
 *  - SEC-1234-OPEN-DENY: an anonymous caller, a failed identity lookup, a malformed or missing id, the viewer's own listing and a closed listing are refused; the first two and the
 *    malformed id before any database call;
 *  - SEC-1234-OPEN-ALLOW: a first call inserts one row of exactly `listing_id` and `visitor_id` (the viewer, never a value of the caller); a second call returns the same id and inserts
 *    nothing; two parallel calls end with one id (the loser of the unique key reads the winner's row back);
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

  it('[SEC-1234-OPEN-DENY] the viewer\'s own listing is refused by the database and mapped to own_listing', async () => {
    h.state.answer = (call) => (call.op === 'insert' ? { data: null, error: { code: 'P0001', message: 'chat_own_listing' } } : { data: null, error: null })
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'own_listing' })
  })

  it('[SEC-1234-OPEN-DENY] a closed listing is refused by the database and mapped to listing_closed', async () => {
    h.state.answer = (call) => (call.op === 'insert' ? { data: null, error: { code: 'P0001', message: 'chat_listing_closed' } } : { data: null, error: null })
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'listing_closed' })
  })

  it('[SEC-1234-OPEN-DENY] an unknown database failure is save_failed and no database text is answered', async () => {
    h.state.answer = (call) => (call.op === 'insert' ? { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE relation "secret_table"' } } : { data: null, error: null })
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
  it('[SEC-1234-OPEN-ALLOW] a first call inserts exactly the listing and the viewer, whatever else the caller sends', async () => {
    h.state.answer = (call) => (call.op === 'insert' ? { data: { id: CHAT }, error: null } : { data: null, error: null })
    const forged = { listingId: LISTING, visitorId: 'other-visitor', ownerId: 'other-owner', listing_title: 'forged', blocked_by: 'someone' }
    expect(await openChat(forged as never)).toEqual({ chatId: CHAT })
    const inserts = h.state.calls.filter((call) => call.op === 'insert')
    expect(inserts).toHaveLength(1)
    expect(inserts[0].table).toBe('chats')
    expect(inserts[0].payload).toEqual({ listing_id: LISTING, visitor_id: VIEWER })
  })

  it('[SEC-1234-OPEN-ALLOW] the lookup is by the listing and by the viewer, so a second call returns the same id and inserts nothing', async () => {
    h.state.answer = (call) => (call.op === 'select' ? { data: { id: CHAT }, error: null } : { data: null, error: null })
    expect(await openChat({ listingId: LISTING })).toEqual({ chatId: CHAT })
    expect(h.state.calls).toHaveLength(1)
    expect(h.state.calls[0]).toMatchObject({ table: 'chats', op: 'select' })
    expect(h.state.calls[0].filters).toEqual([['listing_id', LISTING], ['visitor_id', VIEWER]])
  })

  it('[SEC-1234-OPEN-ALLOW] two parallel calls end with one id: the loser of the unique key reads the winner\'s row back', async () => {
    let stored: string | null = null
    h.state.answer = (call) => {
      if (call.op === 'select') return { data: stored === null ? null : { id: stored }, error: null }
      if (stored === null) { stored = CHAT; return { data: { id: CHAT }, error: null } }
      return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "chats_listing_id_visitor_id_key"' } }
    }
    // both look first and find nothing; the first insert wins, the second hits the unique key
    const reads = h.state.answer
    let lookups = 0
    h.state.answer = (call) => {
      if (call.op === 'select' && lookups < 2) { lookups += 1; return { data: null, error: null } }
      return reads(call)
    }
    const [first, second] = await Promise.all([openChat({ listingId: LISTING }), openChat({ listingId: LISTING })])
    expect(first).toEqual({ chatId: CHAT })
    expect(second).toEqual({ chatId: CHAT })
  })

  it('[SEC-1234-OPEN-ALLOW] a unique-key loser whose read-back finds nothing is an error, never an invented id', async () => {
    h.state.answer = (call) => (call.op === 'insert' ? { data: null, error: { code: '23505', message: 'duplicate key' } } : { data: null, error: null })
    expect(await openChat({ listingId: LISTING })).toEqual({ error: 'save_failed' })
  })
})
