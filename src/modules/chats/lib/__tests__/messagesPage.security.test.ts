// @vitest-environment node
/**
 * Task 1235 AC3: `loadMessagesPage` reads the messages pages of a signed-in person.
 *  - every read goes through the SESSION client (`@/lib/supabase/server`), never the service-role client (T1, T5; OWASP Multi_Tenant_Security);
 *  - `chat` is sent as `p_chat` only when it is a UUID, `q` as `p_search` only when its trimmed length is 2-100 characters, `page` is a safe integer of at least 1 (OWASP Input_Validation);
 *  - a malformed `chat` is "given but not found": no second read, no row (SEC-1235-PAGE-MALFORMED-DENY);
 *  - the open chat's messages are the newest 20 (R3-4; one more is read to know whether earlier ones exist), oldest first, with their files; `mine` is decided here, no sender id leaves;
 *  - a failed read of the list, of the chat or of the messages is the error state, never a half answer;
 *  - nothing that names another person (an id, a key) is in the answer (Nextjs_Security: only authorized result fields);
 *  - on the messages page the number of unread chats of the archive is read with the same session (R3-3); a failed read shows none, never the error state.
 *  - the rows' photos are one more read with the same session, of the listed chats' listings only and one photo each; a listing the person may not read has none, and a failed read shows none.
 * The REAL loader runs; the Supabase client is a double that records every call. Every id is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const VIEWER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const CHAT = '33333333-3333-4333-8333-333333333333'
const FILE = '44444444-4444-4444-8444-444444444444'

const state = vi.hoisted(() => ({
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
  froms: [] as { table: string; select: string; in?: [string, unknown]; eq: [string, unknown][]; order: [string, unknown][]; limit: number | null }[],
  clientsMade: 0,
  adminUsed: false,
  list: [] as Record<string, unknown>[],
  chat: [] as Record<string, unknown>[],
  messages: [] as Record<string, unknown>[],
  photos: [] as Record<string, unknown>[],
  failPhotos: false,
  failList: false,
  failChat: false,
  failMessages: false,
  archiveUnread: 0 as unknown,
  failCount: false,
  viewer: null as Record<string, unknown> | null,
  failViewer: false,
  arbitrations: [] as unknown,
  failArbitrations: false,
}))

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: CHAT,
    listing_id: '55555555-5555-4555-8555-555555555555',
    listing_title: 'Two rooms in Tirana',
    listing_slug: 'two-rooms-tirana-abc',
    listing_status: 'active',
    last_activity_at: '2026-12-20T10:00:00.000Z',
    first_message_at: '2026-12-19T10:00:00.000Z',
    blocked: false,
    blocked_by_me: false,
    writable: true,
    partner_name: 'Ardit',
    partner_company_name: null,
    partner_avatar_url: null,
    partner_user_type: 'private',
    partner_account_deleted: false,
    last_message_kind: 'text',
    last_message_body: 'Hello',
    last_message_mine: false,
    last_message_at: '2026-12-20T10:00:00.000Z',
    unread: true,
    box: 'active',
    total: 1,
    ...overrides,
  }
}

function makeClient() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpcs.push({ name, args: args ?? {} })
      if (name === 'chat_unread_archive_count') return state.failCount ? { data: null, error: { code: 'P0001', message: 'down' } } : { data: state.archiveUnread, error: null }
      if (name === 'chat_arbitration') return state.failArbitrations ? { data: null, error: { code: 'P0001', message: 'down' } } : { data: state.arbitrations, error: null }
      if (name !== 'chat_inbox') return { data: null, error: { message: 'unknown function' } }
      if (args.p_chat) return state.failChat ? { data: null, error: { code: 'P0001', message: 'down' } } : { data: state.chat, error: null }
      return state.failList ? { data: null, error: { code: 'P0001', message: 'down' } } : { data: state.list, error: null }
    },
    from: (table: string) => {
      const call: (typeof state.froms)[number] = { table, select: '', eq: [], order: [], limit: null }
      state.froms.push(call)
      const q: Record<string, unknown> = {}
      q.select = (cols: string) => { call.select = cols; return q }
      q.eq = (column: string, value: unknown) => { call.eq.push([column, value]); return q }
      q.in = (column: string, values: unknown) => { call.in = [column, values]; return q }
      q.order = (column: string, options: unknown) => { call.order.push([column, options]); return q }
      q.limit = (count: number) => { call.limit = count; return q }
      q.maybeSingle = async () => (state.failViewer ? { data: null, error: { message: 'down' } } : { data: state.viewer, error: null })
      if (table === 'listings') {
        q.then = (resolve: (value: unknown) => void) => resolve(state.failPhotos ? { data: null, error: { message: 'down' } } : { data: state.photos, error: null })
        return q
      }
      q.then = (resolve: (value: unknown) => void) => resolve(state.failMessages ? { data: null, error: { message: 'down' } } : { data: state.messages, error: null })
      return q
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { state.clientsMade++; return makeClient() } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { state.adminUsed = true; return makeClient() } }))

import { loadMessagesPage } from '../messagesPage'

const load = (input: { box?: 'active' | 'archive'; chat?: unknown; q?: unknown; page?: unknown } = {}) =>
  loadMessagesPage({ box: 'active', viewerId: VIEWER, ...input } as Parameters<typeof loadMessagesPage>[0])
const listCalls = () => state.rpcs.filter((call) => call.name === 'chat_inbox' && !call.args.p_chat)
const countCalls = () => state.rpcs.filter((call) => call.name === 'chat_unread_archive_count')
const chatCalls = () => state.rpcs.filter((call) => call.name === 'chat_inbox' && call.args.p_chat)
const arbitrationCalls = () => state.rpcs.filter((call) => call.name === 'chat_arbitration')

beforeEach(() => {
  state.arbitrations = []
  state.failArbitrations = false
  state.rpcs = []
  state.froms = []
  state.clientsMade = 0
  state.adminUsed = false
  state.list = [row()]
  state.chat = [row()]
  state.messages = []
  state.photos = []
  state.failPhotos = false
  state.failList = false
  state.failChat = false
  state.failMessages = false
  state.archiveUnread = 0
  state.failCount = false
  state.viewer = null
  state.failViewer = false
})

describe('loadMessagesPage — what is read, and with which client (AC3)', () => {
  it('the list is one call of chat_inbox for the box, 30 a page, and one count of the archive, through the session client only', async () => {
    const page = await load()
    expect(state.adminUsed).toBe(false)
    expect(state.clientsMade).toBe(1)
    expect(state.rpcs).toEqual([
      { name: 'chat_inbox', args: { p_box: 'active', p_search: null, p_chat: null, p_limit: 30, p_offset: 0 } },
      { name: 'chat_unread_archive_count', args: {} },
    ])
    expect(state.froms.map((call) => call.table), 'only the photos of the listed chats').toEqual(['listings'])
    expect(page).toMatchObject({ failed: false, total: 1, page: 1, perPage: 30, search: '', chatGiven: false, selected: null })
    expect((page as { chats: unknown[] }).chats).toHaveLength(1)
  })

  // owner, 2026-12-23: the list shows no message, so none is sent to the browser with it
  it('[LIST-NO-BODY] a chat of the list carries the time of its newest message and none of its text', async () => {
    const page = await load()
    expect((page as { chats: unknown[] }).chats[0]).toMatchObject({ lastMessageAt: '2026-12-20T10:00:00.000Z' })
    expect(JSON.stringify(page)).not.toContain('Hello')
  })

  it('[1235-ARCHIVE-UNREAD-ALLOW] the messages page carries the number of unread chats of the archive', async () => {
    state.archiveUnread = 2
    expect(await load()).toMatchObject({ failed: false, archiveUnread: 2 })
    expect(countCalls()).toHaveLength(1)
    expect(state.adminUsed).toBe(false)
  })

  it('the archive page does not ask for that number', async () => {
    state.archiveUnread = 2
    expect(await load({ box: 'archive' })).toMatchObject({ failed: false, archiveUnread: 0 })
    expect(countCalls()).toEqual([])
  })

  it.each([
    ['a failed read', true, 2],
    ['an answer that is not a number', false, '2'],
  ])('[1235-ARCHIVE-UNREAD-DENY] %s of that number shows none, never the error state', async (_name, fail, answer) => {
    state.failCount = fail
    state.archiveUnread = answer
    expect(await load()).toMatchObject({ failed: false, total: 1, archiveUnread: 0 })
    expect(countCalls()).toHaveLength(1)
  })

  it('the archive box is asked for by name', async () => {
    await load({ box: 'archive' })
    expect(state.rpcs[0].args).toMatchObject({ p_box: 'archive' })
  })

  it.each([
    ['3', 60, 3],
    ['abc', 0, 1],
    ['0', 0, 1],
    ['-2', 0, 1],
    ['2.5', 0, 1],
    ['99999999999999999999', 0, 1],
    [String(Number.MAX_SAFE_INTEGER), 0, 1],
    [['2', '3'], 0, 1],
    [undefined, 0, 1],
  ])('?page=%j reads the offset %i (page %i)', async (raw, offset, page) => {
    const answer = await load({ page: raw })
    expect(listCalls()[0].args.p_offset).toBe(offset)
    expect(answer).toMatchObject({ page })
  })
})

describe('loadMessagesPage — the search (AC3, T5, OWASP Input_Validation)', () => {
  it.each([
    ['ab', 'ab'],
    ['  ab  ', 'ab'],
    ['a'.repeat(100), 'a'.repeat(100)],
    ['100%', '100%'],
  ])('q=%j is sent as p_search %j', async (raw, sent) => {
    const answer = await load({ q: raw })
    expect(listCalls()[0].args.p_search).toBe(sent)
    expect(answer).toMatchObject({ search: sent })
  })

  it.each([
    ['one character', 'a'],
    ['one character with space', ' a '],
    ['nothing but space', '    '],
    ['101 characters', 'a'.repeat(101)],
    ['an empty value', ''],
    ['a list', ['ab', 'cd']],
    ['missing', undefined],
  ])('q is %s: no p_search is sent', async (_label, raw) => {
    const answer = await load({ q: raw })
    expect(listCalls()[0].args.p_search).toBeNull()
    expect(answer).toMatchObject({ search: '' })
  })
})

describe('loadMessagesPage — the open chat (AC3, T1, IDOR)', () => {
  it('a UUID is sent as p_chat once, then that chat\'s newest 21 messages with their files are read, by its id only', async () => {
    state.messages = [
      { id: 'm2', chat_id: CHAT, sender_id: OTHER, kind: 'text', body: 'second', created_at: '2026-12-20T10:00:00.000Z', chat_files: null },
      // `chat_files.message_id` is unique, so the database gives the embedded file as one object, never a list
      { id: 'm1', chat_id: CHAT, sender_id: VIEWER, kind: 'file', body: '', created_at: '2026-12-19T10:00:00.000Z', chat_files: { id: FILE, filename: 'plan.pdf', content_type: 'application/pdf', size: 1200 } },
    ]
    const answer = await load({ chat: CHAT })
    expect(chatCalls()).toEqual([{ name: 'chat_inbox', args: { p_box: null, p_search: null, p_chat: CHAT, p_limit: 1, p_offset: 0 } }])
    expect(state.froms.map((call) => call.table)).toEqual(['listings', 'chat_messages', 'users'])
    expect(state.froms[1]).toMatchObject({ table: 'chat_messages', eq: [['chat_id', CHAT]], order: [['created_at', { ascending: false }], ['id', { ascending: false }]], limit: 21 })
    expect(state.froms[1].select).toContain('chat_files(id, filename, content_type, size)')
    expect(state.adminUsed).toBe(false)
    const selected = (answer as { selected: { messages: { id: string; mine: boolean; file: unknown }[]; hasEarlier: boolean } }).selected
    expect(selected.messages.map((message) => message.id), 'oldest first').toEqual(['m1', 'm2'])
    expect(selected.messages.map((message) => message.mine)).toEqual([true, false])
    expect(selected.messages[0].file).toEqual({ id: FILE, filename: 'plan.pdf', contentType: 'application/pdf', size: 1200 })
    expect(selected.hasEarlier).toBe(false)
    expect(answer).toMatchObject({ chatGiven: true })
  })

  it('21 rows read mean earlier messages exist: 20 are shown', async () => {
    state.messages = Array.from({ length: 21 }, (_, i) => ({ id: `m${i}`, chat_id: CHAT, sender_id: OTHER, kind: 'text', body: `b${i}`, created_at: new Date(Date.UTC(2026, 11, 20, 10, 21 - i)).toISOString(), chat_files: null }))
    const selected = ((await load({ chat: CHAT })) as { selected: { messages: unknown[]; hasEarlier: boolean } }).selected
    expect(selected.messages).toHaveLength(20)
    expect(selected.hasEarlier).toBe(true)
  })

  it.each([
    ['a word', 'abc'],
    ['an injection attempt', `${CHAT}' or '1'='1`],
    ['a path', '../../etc/passwd'],
    ['a UUID with a suffix', `${CHAT}x`],
    ['an empty value', ''],
    ['a list of ids', [CHAT, OTHER]],
  ])('[SEC-1235-PAGE-MALFORMED-DENY] %s is not a UUID: given but not found, no read by it', async (_label, raw) => {
    const answer = await load({ chat: raw })
    expect(chatCalls()).toEqual([])
    expect(state.froms.map((call) => call.table), 'only the photos of the listed chats').toEqual(['listings'])
    expect(answer).toMatchObject({ failed: false, chatGiven: true, selected: null })
  })

  it('a chat the database does not return (another pair, an unknown id) is not found, and no message is read', async () => {
    state.chat = []
    const answer = await load({ chat: OTHER })
    expect(chatCalls()).toHaveLength(1)
    expect(state.froms.map((call) => call.table), 'only the photos of the listed chats').toEqual(['listings'])
    expect(answer).toMatchObject({ failed: false, chatGiven: true, selected: null })
  })

  it('no id of another person and no storage key is in the answer', async () => {
    state.messages = [{ id: 'm1', chat_id: CHAT, sender_id: OTHER, kind: 'text', body: 'hi', created_at: '2026-12-20T10:00:00.000Z', chat_files: null }]
    const text = JSON.stringify(await load({ chat: CHAT }))
    expect(text).not.toContain(OTHER)
    for (const key of ['sender_id', 'owner_id', 'visitor_id', 'user_id', 'r2_key', 'blocked_by"']) expect(text, key).not.toContain(key)
  })
})

// Task 1238 AC7: the open chat's arbitrations are one more read with the session; the database decides what each side gets
describe('loadMessagesPage — the arbitrations of the open chat (Task 1238)', () => {
  const ticket = (overrides: Record<string, unknown>) => ({ id: FILE, status: 'open', mine: true, reason: 'why', decision: null, created_at: '2026-12-20T10:00:00.000Z', decided_at: null, ...overrides })
  const selectedOf = async () => ((await load({ chat: CHAT })) as { selected: { arbitrations: unknown[] } }).selected

  it('[1238-ARBITRATION-ALLOW] one call of chat_arbitration with the chat\'s id, through the session client, oldest first, with no id of a person', async () => {
    state.arbitrations = [
      ticket({ id: 'second', status: 'open', mine: false, reason: null, created_at: '2026-12-21T10:00:00.000Z', started_by: OTHER }),
      ticket({ id: 'first', status: 'done', decision: 'refunded', decided_at: '2026-12-22T10:00:00.000Z' }),
    ]
    expect((await selectedOf()).arbitrations).toStrictEqual([
      { id: 'first', status: 'done', mine: true, reason: 'why', decision: 'refunded', createdAt: '2026-12-20T10:00:00.000Z', decidedAt: '2026-12-22T10:00:00.000Z' },
      { id: 'second', status: 'open', mine: false, reason: null, decision: null, createdAt: '2026-12-21T10:00:00.000Z', decidedAt: null },
    ])
    expect(arbitrationCalls()).toEqual([{ name: 'chat_arbitration', args: { p_chat: CHAT } }])
    expect(state.adminUsed).toBe(false)
  })

  it('a chat with none has an empty list', async () => {
    expect((await selectedOf()).arbitrations).toEqual([])
  })

  it.each([
    ['a failed read', () => { state.failArbitrations = true }],
    ['an answer that is not a list', () => { state.arbitrations = null }],
  ])('[1238-ARBITRATION-DENY] %s is the error state, never "no arbitration"', async (_label, arrange) => {
    arrange()
    expect(await load({ chat: CHAT })).toMatchObject({ failed: true })
  })

  it('with no chat open, and with one that is not found, nothing is asked', async () => {
    await load()
    state.chat = []
    await load({ chat: OTHER })
    expect(arbitrationCalls()).toEqual([])
  })
})

// owner, 2026-12-23: the person's own picture stands beside their messages
describe('loadMessagesPage — the name and the picture of the signed-in person', () => {
  const PICTURE = 'https://res.cloudinary.com/demo/image/upload/v1/avatars/me.jpg'

  it('[VIEWER-ALLOW] with a chat open, one read with the session, of the signed-in person\'s own row and these two columns', async () => {
    state.viewer = { name: 'Elira Kola', avatar_url: PICTURE }
    const answer = await load({ chat: CHAT })
    expect(state.froms.filter((call) => call.table === 'users')).toEqual([{ table: 'users', select: 'name, avatar_url', eq: [['id', VIEWER]], order: [], limit: null }])
    expect(state.adminUsed).toBe(false)
    expect(answer).toMatchObject({ selected: { viewer: { name: 'Elira Kola', avatarUrl: PICTURE } } })
  })

  it.each([
    ['a failed read', true],
    ['no row', false],
  ])('[VIEWER-DENY] %s gives no name and no picture, and the chat still opens', async (_label, fail) => {
    state.failViewer = fail
    state.viewer = fail ? { name: 'Elira Kola', avatar_url: PICTURE } : null
    expect(await load({ chat: CHAT })).toMatchObject({ failed: false, selected: { viewer: { name: null, avatarUrl: null } } })
  })

  it('[VIEWER-DENY] with no chat open, and with one that is not found, the row is not read', async () => {
    await load()
    state.chat = []
    await load({ chat: OTHER })
    expect(state.froms.map((call) => call.table)).not.toContain('users')
  })
})

describe('loadMessagesPage — the instant the times are counted from (R3-6)', () => {
  it("is the server's now, or the newest time shown when the database's clock runs ahead of it", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-21T00:00:00.000Z'))
      expect(await load()).toMatchObject({ readAt: '2026-12-21T00:00:00.000Z' })

      vi.setSystemTime(new Date('2026-12-20T09:59:58.000Z'))
      expect(await load()).toMatchObject({ readAt: '2026-12-20T10:00:00.000Z' })

      state.messages = [{ id: 'm1', chat_id: CHAT, sender_id: OTHER, kind: 'text', body: 'hi', created_at: '2026-12-20T10:00:01.000Z', chat_files: null }]
      expect(await load({ chat: CHAT })).toMatchObject({ readAt: '2026-12-20T10:00:01.000Z' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('loadMessagesPage — a failed read is the error state (AC3, OWASP Authorization_Decisions: fail closed)', () => {
  it('a failed list read: failed, no rows', async () => {
    state.failList = true
    expect(await load()).toMatchObject({ failed: true })
  })

  it('a failed read of the chat: failed', async () => {
    state.failChat = true
    expect(await load({ chat: CHAT })).toMatchObject({ failed: true })
  })

  it('a failed read of the messages: failed', async () => {
    state.failMessages = true
    expect(await load({ chat: CHAT })).toMatchObject({ failed: true })
  })

  it('a database answer that is not a list is a failed read', async () => {
    state.list = null as unknown as Record<string, unknown>[]
    expect(await load()).toMatchObject({ failed: true })
  })
})

describe('the photos of the rows', () => {
  const LISTING = '55555555-5555-4555-8555-555555555555'
  const PHOTO = 'https://res.cloudinary.com/demo/image/upload/v1/listings/one.jpg'

  it("[ROW-PHOTO-ALLOW] one read with the session, of the listed chats' listings only: the cover, else the first photo, one for each listing", async () => {
    state.list = [row(), row({ id: OTHER }), row({ id: FILE, listing_id: null })]
    state.photos = [{ id: LISTING, listing_images: [{ url: PHOTO }] }]
    const data = await load()
    if (data.failed) throw new Error('failed')
    expect(data.chats.map((chat) => chat.listingPhotoUrl)).toEqual([PHOTO, PHOTO, null])
    expect(state.froms).toEqual([{
      table: 'listings',
      select: 'id, listing_images(url)',
      in: ['id', [LISTING]],
      eq: [],
      order: [['is_cover', { referencedTable: 'listing_images', ascending: false, nullsFirst: false }], ['order', { referencedTable: 'listing_images' }]],
      limit: 1,
    }])
    expect(state.adminUsed).toBe(false)
  })

  it('[ROW-PHOTO-DENY] a listing the database does not return, and one with no photo, have none', async () => {
    expect(await load()).toMatchObject({ failed: false, chats: [{ listingPhotoUrl: null }] })
    state.photos = [{ id: LISTING, listing_images: [] }]
    expect(await load()).toMatchObject({ failed: false, chats: [{ listingPhotoUrl: null }] })
  })

  it('a failed read of the photos leaves the page as it is, without photos', async () => {
    state.failPhotos = true
    expect(await load()).toMatchObject({ failed: false, chats: [{ id: CHAT, listingPhotoUrl: null }] })
  })

  it('no chat with a listing: no read', async () => {
    state.list = [row({ listing_id: null })]
    await load()
    expect(state.froms).toEqual([])
  })
})
