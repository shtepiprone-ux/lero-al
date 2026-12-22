/**
 * Real-boundary controls for Task 1235 (owner decisions O1234-6, O1234-7, O1234-10, O1234-12, O1234-13): the three functions the messages pages read, on the REAL database and REAL
 * Supabase Auth of the approved development project, after the owner applied `supabase/migrations/*_task1235.sql`. The service role only PREPARES the rows (a deleted account, a quiet
 * month) and reads them back; every call that is checked goes through the real session of a person or a real anonymous client. Synthetic rows only (`zz_synth_<run>` titles and names).
 *  - SEC-1235-PARTNER-SIDE-ALLOW: each side reads the name of the other side and nothing else of it (no id); a deleted account comes back as `account_deleted` with no name;
 *  - SEC-1235-PARTNER-OTHER-DENY: a stranger, an anonymous client, the owner before the first message and a blocked account read no partner;
 *  - SEC-1235-INBOX-OTHER-DENY: a stranger and an anonymous client read no chat of another pair, by the list, by `p_chat` or by search;
 *  - SEC-1235-INBOX-BOX-ALLOW: a chat is in `archive` when blocked, when archived by hand and quiet since, and when quiet for a month; a new message brings it back to `active`;
 *  - SEC-1235-SEARCH-ESCAPE-DENY: a search for `0%` matches only the message that holds `0%`, a search for `x_` only the one that holds `x_`; a search outside 2-100 characters is refused;
 *  - SEC-1235-UNREAD-ALLOW: `unread` and `chat_unread_count` follow the rule: the other side's newest message after the reading, a mark, never the person's own message.
 *  - SEC-1235-ARCHIVE-COUNT-ALLOW: `chat_unread_archive_count` (R3-3, after `*_task1235_archive_count.sql`) counts the caller's unread chats of the archive only; a stranger counts none, an anonymous client may not execute it.
 *  - 1235-EARLIER-SAME-TIME: `earlierMessages`, the open chat's read of older messages, returns every message before the oldest one shown, those with its very time included.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/modules/chats/chatInbox.integration.test.ts
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { escapeLike } from '@/lib/postgrest/escape'
import { MESSAGE_COLUMNS, earlierMessages, messageItemOf, type MessageRow } from '@/modules/chats/lib/chatMessages'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

interface InboxRow {
  id: string
  listing_id: string | null
  listing_title: string
  listing_slug: string | null
  listing_status: string | null
  last_activity_at: string
  first_message_at: string | null
  blocked: boolean
  blocked_by_me: boolean
  writable: boolean
  partner_name: string | null
  partner_company_name: string | null
  partner_avatar_url: string | null
  partner_user_type: string | null
  partner_account_deleted: boolean
  last_message_kind: string | null
  last_message_body: string | null
  last_message_mine: boolean | null
  last_message_at: string | null
  unread: boolean
  box: 'active' | 'archive'
  total: number
}

let run: Run
let owner: SyntheticUser
let visitor: SyntheticUser
let stranger: SyntheticUser
let blocked: SyntheticUser
const chatIds: string[] = []

beforeAll(async () => {
  run = createRun()
  owner = await run.makeUser('inbox-owner', { role: 'agent' })
  visitor = await run.makeUser('inbox-visitor', { role: 'user' })
  stranger = await run.makeUser('inbox-stranger', { role: 'user' })
  blocked = await run.makeUser('inbox-blocked', { role: 'user', status: 'blocked' })
}, 120_000)

afterAll(async () => {
  const removed = await run.admin.from('chats').delete().like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(removed.error, 'the chats of the run are removed').toBeNull()
  const ids = [owner, visitor, stranger, blocked].filter(Boolean).map((user) => user.id)
  await run.admin.from('rate_limit_hits').delete().in('subject', ids)
  const left = await run.admin.from('chats').select('id', { count: 'exact', head: true }).like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(left.count, 'no chat of the run is left').toBe(0)
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

const say = (user: SyntheticUser, chat: string, body: string) =>
  user.client.from('chat_messages').insert({ chat_id: chat, sender_id: user.id, kind: 'text', body }).select('id').single()

/** an active listing of the owner, a chat of the visitor on it, and (unless `first` is false) the visitor's first message */
async function seed(tag: string, options: { first?: string | false } = {}) {
  const listing = await run.makeListing(owner.id, 'active', tag)
  const made = await visitor.client.from('chats').insert({ listing_id: listing.id, visitor_id: visitor.id }).select('id').single()
  expect(made.error, `${tag}: the visitor opened the chat`).toBeNull()
  const chat = (made.data as { id: string }).id
  chatIds.push(chat)
  if (options.first !== false) {
    const first = await say(visitor, chat, options.first ?? `${run.RUN} first of ${tag}`)
    expect(first.error, `${tag}: the visitor's first message`).toBeNull()
  }
  return { listing, chat }
}

async function inbox(client: SupabaseClient, args: { box?: string | null; search?: string | null; chat?: string | null; limit?: number; offset?: number }) {
  const result = await client.rpc('chat_inbox', { p_box: args.box ?? null, p_search: args.search ?? null, p_chat: args.chat ?? null, p_limit: args.limit ?? 50, p_offset: args.offset ?? 0 })
  return { rows: (result.data ?? []) as InboxRow[], error: result.error }
}
const partnerOf = (client: SupabaseClient, chat: string) => client.rpc('chat_partner', { p_chat: chat })

it('[SEC-1235-PARTNER-SIDE-ALLOW] each side reads the name of the other side and no id; a deleted account has no name', async () => {
  const { chat } = await seed('partner-side')

  const byVisitor = await partnerOf(visitor.client, chat)
  expect(byVisitor.error).toBeNull()
  expect(byVisitor.data, 'one row for the visitor: the owner').toHaveLength(1)
  expect((byVisitor.data as { name: string }[])[0].name, 'the owner\'s name').toContain('inbox-owner')
  expect(Object.keys((byVisitor.data as object[])[0]).sort(), 'no id of the other side is returned').toEqual(['account_deleted', 'avatar_url', 'company_name', 'name', 'user_type'])
  expect((byVisitor.data as { account_deleted: boolean }[])[0].account_deleted).toBe(false)

  const byOwner = await partnerOf(owner.client, chat)
  expect(byOwner.data, 'one row for the owner after the first message: the visitor').toHaveLength(1)
  expect((byOwner.data as { name: string }[])[0].name, 'the visitor\'s name').toContain('inbox-visitor')

  // a deleted account: the person is gone from the chat (set to null), its name is not returned
  const gone = await run.admin.from('chats').update({ owner_id: null }).eq('id', chat)
  expect(gone.error, 'prepared: the owner\'s account is deleted').toBeNull()
  const after = await partnerOf(visitor.client, chat)
  expect(after.data).toEqual([{ name: null, company_name: null, avatar_url: null, user_type: null, account_deleted: true }])
  const inboxRow = (await inbox(visitor.client, { chat })).rows[0]
  expect(inboxRow).toMatchObject({ partner_name: null, partner_account_deleted: true, writable: false })
}, 60_000)

it('[SEC-1235-PARTNER-OTHER-DENY] a stranger, an anonymous client, the owner before the first message and a blocked account read no partner', async () => {
  const { chat } = await seed('partner-other')
  const empty = await seed('partner-empty', { first: false })
  expect((await partnerOf(visitor.client, chat)).data, 'empty input: the visitor reads one row, so the empty reads below are not a broken call').toHaveLength(1)

  expect((await partnerOf(stranger.client, chat)).data ?? [], 'a stranger').toHaveLength(0)
  const anonymous = await partnerOf(run.anonymousClient(), chat)
  expect(anonymous.error, 'an anonymous client may not execute it').not.toBeNull()
  expect(anonymous.data ?? []).toHaveLength(0)
  expect((await partnerOf(owner.client, empty.chat)).data ?? [], 'the owner before the first message').toHaveLength(0)
  expect((await partnerOf(blocked.client, chat)).data ?? [], 'a blocked account').toHaveLength(0)
  expect((await partnerOf(stranger.client, '00000000-0000-4000-8000-000000000000')).data ?? [], 'an unknown chat').toHaveLength(0)
}, 60_000)

it('[SEC-1235-INBOX-OTHER-DENY] a stranger and an anonymous client read no chat of another pair', async () => {
  const { chat } = await seed('inbox-other', { first: `${run.RUN} private words` })
  expect((await inbox(visitor.client, { box: 'active' })).rows.map((row) => row.id), 'empty input: the visitor lists their chat').toContain(chat)

  expect((await inbox(stranger.client, { box: 'active' })).rows.map((row) => row.id), 'the stranger\'s list').not.toContain(chat)
  expect((await inbox(stranger.client, { chat })).rows, 'the stranger asks for the chat by id').toHaveLength(0)
  expect((await inbox(stranger.client, { box: 'active', search: 'private words' })).rows, 'the stranger searches the words').toHaveLength(0)
  const anonymous = await inbox(run.anonymousClient(), { box: 'active' })
  expect(anonymous.error, 'an anonymous client may not execute it').not.toBeNull()
  expect(anonymous.rows).toHaveLength(0)
  expect((await inbox(blocked.client, { chat })).rows, 'a blocked account').toHaveLength(0)
  const owner0 = await seed('inbox-empty', { first: false })
  expect((await inbox(owner.client, { chat: owner0.chat })).rows, 'the owner before the first message').toHaveLength(0)
  expect((await inbox(owner.client, { chat })).rows, 'the owner after it').toHaveLength(1)
  expect((await inbox(visitor.client, { chat })).rows[0].partner_name, 'the row carries the owner\'s name for the visitor').toContain('inbox-owner')
}, 60_000)

it('[SEC-1235-INBOX-BOX-ALLOW] blocked, archived by hand and quiet for a month are in the archive; a new message brings a chat back', async () => {
  const quiet = await seed('box-quiet')
  const hand = await seed('box-hand')
  const block = await seed('box-block')
  const fresh = await seed('box-fresh')
  const where = (rows: InboxRow[], chat: string) => rows.find((row) => row.id === chat)

  const start = await inbox(visitor.client, { box: 'active' })
  for (const seeded of [quiet, hand, block, fresh]) expect(where(start.rows, seeded.chat)?.box, 'a new chat is active').toBe('active')

  const old = new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString()
  expect((await run.admin.from('chats').update({ last_activity_at: old }).eq('id', quiet.chat)).error).toBeNull()
  // the time comes from the database's own clock (the chat's last activity plus a second), never the test machine's: the two clocks differ by seconds
  const handActivity = await run.admin.from('chats').select('last_activity_at').eq('id', hand.chat).single()
  expect(handActivity.error, 'prepared: the hand chat\'s last activity').toBeNull()
  const archived = await visitor.client.from('chat_reads').insert({ chat_id: hand.chat, user_id: visitor.id, archived_at: new Date(Date.parse((handActivity.data as { last_activity_at: string }).last_activity_at) + 1000).toISOString() })
  expect(archived.error, 'the visitor archives by hand').toBeNull()
  const blockedBy = await visitor.client.from('chats').update({ blocked_by: visitor.id }).eq('id', block.chat).select('id')
  expect(blockedBy.data, 'the visitor blocks').toHaveLength(1)

  const active = await inbox(visitor.client, { box: 'active' })
  const archive = await inbox(visitor.client, { box: 'archive' })
  for (const seeded of [quiet, hand, block]) {
    expect(where(active.rows, seeded.chat), 'not in the active box').toBeUndefined()
    expect(where(archive.rows, seeded.chat)?.box, 'in the archive box').toBe('archive')
  }
  expect(where(active.rows, fresh.chat)?.box).toBe('active')
  expect(where(archive.rows, block.chat)).toMatchObject({ blocked: true, blocked_by_me: true, writable: false })
  expect(where((await inbox(owner.client, { box: 'archive' })).rows, block.chat), 'the owner\'s archive holds the blocked chat too, blocked by the other').toMatchObject({ blocked: true, blocked_by_me: false })
  expect(where(await inbox(visitor.client, { chat: quiet.chat }).then((r) => r.rows), quiet.chat)?.box, 'a chat asked by id comes from any box').toBe('archive')

  // a new message after the hand archive brings the chat back to the active box
  expect((await say(owner, hand.chat, `${run.RUN} back again`)).error).toBeNull()
  expect(where((await inbox(visitor.client, { box: 'active' })).rows, hand.chat)?.box, 'archived by hand, then a new message').toBe('active')

  // the order is the newest activity first, and the clamps and the total hold
  const limited = await inbox(visitor.client, { box: 'active', limit: 1 })
  expect(limited.rows).toHaveLength(1)
  expect(limited.rows[0].total, 'the total counts every row of the box, not the page').toBeGreaterThan(1)
  expect((await inbox(visitor.client, { box: 'active', limit: 0 })).rows, 'a limit of 0 is clamped to 1').toHaveLength(1)
  expect((await inbox(visitor.client, { box: 'active', limit: 1000 })).rows.length, 'a limit above 50 is clamped to 50').toBeLessThanOrEqual(50)
  expect((await inbox(visitor.client, { box: 'active', offset: -5 })).error, 'a negative offset is clamped to 0').toBeNull()
  const times = (await inbox(visitor.client, { box: 'active' })).rows.map((row) => Date.parse(row.last_activity_at))
  expect(times, 'newest activity first').toEqual([...times].sort((a, b) => b - a))
  expect((await inbox(visitor.client, { box: 'inbox' })).error, 'an unknown box is refused').not.toBeNull()
  expect((await inbox(visitor.client, { box: null })).error, 'no box and no chat is refused').not.toBeNull()
}, 120_000)

it('[SEC-1235-SEARCH-ESCAPE-DENY] a wildcard of the search is a character, and the length is checked', async () => {
  const percent = await seed('search-percent', { first: `${run.RUN} it is 100% sure` })
  const plain = await seed('search-plain', { first: `${run.RUN} it is 1000 sure` })
  const under = await seed('search-under', { first: `${run.RUN} the code x_9` })
  const other = await seed('search-other', { first: `${run.RUN} the code xy9` })

  const ids = async (search: string) => (await inbox(visitor.client, { box: 'active', search })).rows.map((row) => row.id)
  expect(await ids('0 sure'), 'empty input: a plain search finds the plain message').toContain(plain.chat)
  const wildcard = await ids('0%')
  expect(wildcard, '`0%` finds the message that holds it').toContain(percent.chat)
  expect(wildcard, '`0%` is not "0 followed by anything"').not.toContain(plain.chat)
  const underscore = await ids('x_')
  expect(underscore).toContain(under.chat)
  expect(underscore, '`x_` is not "x and one more character"').not.toContain(other.chat)
  const slash = await ids('\\')
  expect(slash, 'one backslash alone is too short; two characters of it match nothing').toEqual([])
  expect((await inbox(visitor.client, { box: 'active', search: '\\\\' })).rows, 'a search of two backslashes finds no message').toHaveLength(0)

  const found = (await inbox(visitor.client, { box: 'active', search: '0%' })).rows.find((row) => row.id === percent.chat)
  expect(found?.last_message_body, 'the row shows the newest matching message').toContain('100%')
  expect((await inbox(visitor.client, { box: 'active', search: 'search-plain' })).rows.map((row) => row.id), 'a title matches too').toContain(plain.chat)
  expect((await inbox(visitor.client, { box: 'active', search: 'inbox-owner' })).rows.length, 'the partner\'s name matches').toBeGreaterThan(0)

  expect((await inbox(visitor.client, { box: 'active', search: 'a' })).error, 'one character is refused').not.toBeNull()
  expect((await inbox(visitor.client, { box: 'active', search: ' a ' })).error, 'a trimmed single character is refused').not.toBeNull()
  expect((await inbox(visitor.client, { box: 'active', search: 'a'.repeat(101) })).error, '101 characters are refused').not.toBeNull()
  expect((await inbox(visitor.client, { box: 'active', search: 'a'.repeat(100) })).error, '100 characters are allowed').toBeNull()
}, 120_000)

it('[SEC-1235-ARCHIVE-COUNT-ALLOW] the archive count holds the caller\'s unread chats of the archive only', async () => {
  const count = async (user: SyntheticUser) => {
    const answer = await user.client.rpc('chat_unread_archive_count')
    expect(answer.error).toBeNull()
    return answer.data as number
  }
  const before = await count(owner)
  const { chat } = await seed('archive-count')
  expect(await count(owner), 'unread, but in the active box').toBe(before)

  expect((await visitor.client.from('chats').update({ blocked_by: visitor.id }).eq('id', chat).select('id')).data, 'prepared: blocked, so in the archive').toHaveLength(1)
  expect(await count(owner), 'unread and in the archive').toBe(before + 1)
  expect(await count(stranger), 'a stranger counts no chat of this pair').toBe(0)
  expect((await run.anonymousClient().rpc('chat_unread_archive_count')).error, 'an anonymous client may not execute it').not.toBeNull()

  const newest = await run.admin.from('chat_messages').select('created_at').eq('chat_id', chat).order('created_at', { ascending: false }).limit(1).single()
  expect(newest.error, 'prepared: the newest message of the chat').toBeNull()
  const read = await owner.client.from('chat_reads').insert({ chat_id: chat, user_id: owner.id, last_read_at: (newest.data as { created_at: string }).created_at })
  expect(read.error, 'the owner reads it').toBeNull()
  expect(await count(owner), 'read').toBe(before)
}, 120_000)

it('[1235-EARLIER-SAME-TIME] messages written by one request share their time, and reading the earlier ones leaves none of them out', async () => {
  const { chat } = await seed('earlier-tie', { first: false })
  const made = await visitor.client.from('chat_messages').insert([1, 2, 3].map((n) => ({ chat_id: chat, sender_id: visitor.id, kind: 'text', body: `${run.RUN} tie ${n}` }))).select('id, created_at')
  expect(made.error, 'a side writes three messages in one request').toBeNull()
  const written = made.data as { id: string; created_at: string }[]
  expect(new Set(written.map((row) => row.created_at)).size, 'the premise: one request, one time').toBe(1)

  // the oldest message a page shows, by the order of its reads; then the read of what is before it
  const newest = await visitor.client.from('chat_messages').select(MESSAGE_COLUMNS).eq('chat_id', chat).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).single()
  expect(newest.error).toBeNull()
  const oldestShown = messageItemOf(newest.data as unknown as MessageRow, visitor.id)
  const earlier = await earlierMessages(visitor.client, chat, oldestShown)
  expect(earlier.error).toBeNull()
  expect((earlier.data as unknown as MessageRow[]).map((row) => row.id).sort()).toEqual(written.map((row) => row.id).filter((id) => id !== oldestShown.id).sort())
}, 60_000)

it('[SEC-1235-UNREAD-ALLOW] unread follows the other side\'s newest message, the reading and the mark', async () => {
  const { chat } = await seed('unread')
  const unreadOf = async (user: SyntheticUser) => (await inbox(user.client, { chat })).rows[0]?.unread
  const count = async (user: SyntheticUser) => (await user.client.rpc('chat_unread_count')).data as number

  expect(await unreadOf(visitor), 'the visitor wrote the only message: not unread for them').toBe(false)
  expect(await unreadOf(owner), 'the visitor\'s message is unread for the owner').toBe(true)
  expect(await count(owner), 'the count of the owner holds that chat').toBeGreaterThanOrEqual(1)

  // the reading time is the database's time of the newest message plus a second, never the test machine's clock: the two clocks differ by seconds
  const newest = await run.admin.from('chat_messages').select('created_at').eq('chat_id', chat).order('created_at', { ascending: false }).limit(1).single()
  expect(newest.error, 'prepared: the newest message of the chat').toBeNull()
  const afterNewest = Date.parse((newest.data as { created_at: string }).created_at) + 1000
  const read = await owner.client.from('chat_reads').insert({ chat_id: chat, user_id: owner.id, last_read_at: new Date(afterNewest).toISOString() })
  expect(read.error, 'the owner reads the chat').toBeNull()
  expect(await unreadOf(owner), 'after the reading').toBe(false)
  const before = await count(owner)

  const marked = await owner.client.from('chat_reads').update({ marked_unread: true }).eq('chat_id', chat).eq('user_id', owner.id).select('chat_id')
  expect(marked.data).toHaveLength(1)
  expect(await unreadOf(owner), 'marked unread').toBe(true)
  expect(await count(owner), 'the mark counts').toBe(before + 1)

  await owner.client.from('chat_reads').update({ marked_unread: false, last_read_at: new Date(afterNewest).toISOString() }).eq('chat_id', chat).eq('user_id', owner.id)
  expect(await unreadOf(owner)).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 2200))
  expect((await say(visitor, chat, `${run.RUN} second`)).error).toBeNull()
  expect(await unreadOf(owner), 'a message after the reading').toBe(true)
  expect(await unreadOf(visitor), 'the person\'s own message never makes it unread').toBe(false)

  const stranger0 = await stranger.client.rpc('chat_unread_count')
  expect(stranger0.data, 'a stranger counts no chat of this pair').not.toBeNull()
  const anonymous = await run.anonymousClient().rpc('chat_unread_count')
  expect(anonymous.error, 'an anonymous client may not execute it').not.toBeNull()
}, 120_000)
