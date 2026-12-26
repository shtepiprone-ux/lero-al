/**
 * Real-boundary controls for Task 1234 (owner decisions O1234-1 to O1234-13, 2026-12-21): a chat between a visitor and a listing owner is stored and guarded by the database itself.
 * The REAL database, REAL Supabase Auth and REAL Realtime of the approved development project, after the owner applied `supabase/migrations/*_task1234.sql` and `*_task1251.sql`. The service role only
 * PREPARES the rows and reads them back; every read and write that is checked goes through the real session of a person or a real anonymous client (the Data API).
 * Synthetic rows only (`zz_synth_<run>` titles and names); the clean-up of the run is verified, the chats of the run included (their listing and people go to null, so they are removed by title).
 *  - SEC-1234-SIDE-ALLOW: both sides read and write a chat from its first message; the title and the owner are the database's, the activity times follow;
 *  - SEC-1234-OWNER-BEFORE-FIRST-DENY (Task 1251, owner 2026-12-24: a chat with no message is not stored): a chat written with no message is refused at commit and a refused first message
 *    leaves none, so the owner never has an empty chat to see; `chat_start_text` and `chat_start_file` make the chat with its first message, an anonymous client calls neither;
 *  - SEC-1234-READ-OTHER-DENY: a stranger, an anonymous client and a blocked account read no chat, message, file row or read row of another pair, and write none;
 *  - SEC-1234-FORGED-FIELD-DENY: a forged owner, title, sender, time, key, a file name that is not its type's extension or holds a bidirectional control (R2-1), a delete, a chat of a closed or own listing, and an unblock or a block by the other side are refused;
 *  - SEC-1234-READONLY-DENY: a message to the chat of a sold listing, of a deleted listing, of a blocked chat and to a person whose account is blocked is refused, the chat staying readable;
 *  - SEC-1234-RATE-DENY: the 31st message of a minute is refused;
 *  - SEC-1234-FILE-ATOMIC-DENY: the 21st file of an hour is refused and leaves no file message behind; a file message with no file row is refused at commit (the forged-field case);
 *  - SEC-1234-REALTIME-OTHER-DENY and SEC-1234-REALTIME-SIDE-ALLOW: a Realtime subscriber who is not a side gets no INSERT of `chat_messages`, a side gets it;
 *  - 1235-FILE-EMBED-ALLOW (Task 1235 R2-1): each side reads a file message with its file, by `MESSAGE_COLUMNS` and `messageItemOf`, which the messages pages use;
 *  - SEC-1235-READ-SIGNAL-ALLOW (Task 1235 R5-1, after `*_task1235_read_signal.sql`): a person's second session gets the private `read` broadcast when the first marks a chat read, its
 *    payload holding no chat, person or time; SEC-1235-READ-SIGNAL-OTHER-DENY: the other side, a stranger and an anonymous client do not join the topic, the same topic as a public
 *    channel gets nothing and a person's own session cannot send there; 1235-READ-SIGNAL-NONE: a mark "unread", an archive and a write of the same read time send nothing;
 *  - SEC-1242-PREVIEW-SIDE-ALLOW (Task 1242 R1-2, after `*_task1242.sql`): each side of a chat reads the stored card of its message; SEC-1242-PREVIEW-OTHER-DENY: a stranger, an
 *    anonymous client and a blocked account read none; SEC-1242-PREVIEW-WRITE-DENY: no session writes one, the service role only inserts and the checks refuse a card out of bounds;
 *    1242-PREVIEW-GOES-WITH-MESSAGE: the card is removed with its chat's message;
 *  - SEC-1237-NOTICE-ONCE-ALLOW (Task 1237, after `*_task1237.sql`): the first unread message gives the other side one bell entry, opening the chat marks it read and the next message gives a
 *    new one; SEC-1237-NOTICE-REPEAT-DENY: no second entry until then, also for two calls at once, and none for a message already read; SEC-1237-NOTICE-CALL-DENY: no session and no anonymous
 *    client runs `chat_message_notice` or writes `notified_at`; SEC-1237-NOTICE-OTHER-DENY: one side opening the chat leaves the other side's entry unread.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/modules/chats/chatPolicies.integration.test.ts
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { escapeLike } from '@/lib/postgrest/escape'
import { MESSAGE_COLUMNS, messageItemOf, type MessageRow } from '@/modules/chats/lib/chatMessages'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

let run: Run
let owner: SyntheticUser
let visitor: SyntheticUser
let stranger: SyntheticUser
let blockable: SyntheticUser
let spammer: SyntheticUser
let filer: SyntheticUser
/** the visitor of the card cases, so their messages do not count against the other visitor's limit of a minute */
let linker: SyntheticUser
/** the visitor of the notice cases */
let noticed: SyntheticUser
const chatIds: string[] = []

beforeAll(async () => {
  run = createRun()
  owner = await run.makeUser('chat-owner', { role: 'agent' })
  visitor = await run.makeUser('chat-visitor', { role: 'user' })
  stranger = await run.makeUser('chat-stranger', { role: 'user' })
  blockable = await run.makeUser('chat-blockable', { role: 'user' })
  spammer = await run.makeUser('chat-spammer', { role: 'user' })
  filer = await run.makeUser('chat-filer', { role: 'user' })
  linker = await run.makeUser('chat-linker', { role: 'user' })
  noticed = await run.makeUser('chat-noticed', { role: 'user' })
}, 120_000)

afterAll(async () => {
  // the chats of the run (their listing and people were set to null by the clean-up, or will be), then the limiter rows of the run's people, then the run itself
  const removed = await run.admin.from('chats').delete().like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(removed.error, 'the chats of the run are removed').toBeNull()
  const ids = [owner, visitor, stranger, blockable, spammer, filer, linker, noticed].filter(Boolean).map((user) => user.id)
  await run.admin.from('rate_limit_hits').delete().in('subject', ids)
  const left = await run.admin.from('chats').select('id', { count: 'exact', head: true }).like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(left.count, 'no chat of the run is left').toBe(0)
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

/** the visitor's first message about a listing through the Data API with their own session: the chat is made with it (Task 1251) */
async function open(user: SyntheticUser, listingId: string, body = `${run.RUN} first`) {
  const made = await user.client.rpc('chat_start_text', { p_listing_id: listingId, p_body: body })
  const chat = (made.data as { started_chat_id: string }[] | null)?.[0]?.started_chat_id ?? ''
  if (chat) chatIds.push(chat)
  return { chat, error: made.error }
}
const say = (user: SyntheticUser, chat: string, body: string) =>
  user.client.from('chat_messages').insert({ chat_id: chat, sender_id: user.id, kind: 'text', body }).select('id').single()
/** a file message and its row in one call, with the person's own session: the function the file route calls (the key is a fresh one under the chat's folder; the name and the type are `a.png` and `image/png` unless given) */
const sendFile = (user: SyntheticUser, chat: string, filename = 'a.png', contentType = 'image/png') =>
  user.client.rpc('chat_send_file', { p_chat_id: chat, p_r2_key: `chat/${chat}/${crypto.randomUUID()}`, p_filename: filename, p_content_type: contentType, p_size: 10 })

/** an active listing of the owner and a chat of the visitor on it, made with the visitor's first message */
async function seed(tag: string, options: { visitor?: SyntheticUser } = {}) {
  const listing = await run.makeListing(owner.id, 'active', tag)
  const made = await open(options.visitor ?? visitor, listing.id, `${run.RUN} first of ${tag}`)
  expect(made.error, `${tag}: the visitor's first message`).toBeNull()
  return { listing, chat: made.chat }
}

/** how many rows of a table a session reads for a chat, and the error if the read was refused */
async function reads(client: SupabaseClient, table: string, chat: string) {
  const column = table === 'chats' ? 'id' : 'chat_id'
  const result = await client.from(table).select('*').eq(column, chat)
  return { rows: (result.data ?? []) as Record<string, unknown>[], error: result.error }
}

it('[SEC-1234-SIDE-ALLOW] both sides read and write a chat from its first message; the owner, the title and the times are the database\'s', async () => {
  const listing = await run.makeListing(owner.id, 'active', 'side')
  const made = await open(visitor, listing.id, `${run.RUN} hello`)
  expect(made.error, 'the visitor started the chat').toBeNull()
  const chat = made.chat

  // empty input: the service role reads the row first, so the reads below cannot pass for "nothing was created"
  const prepared = await run.admin.from('chats').select('owner_id, listing_title, visitor_id, first_message_at, blocked_by, created_at, last_activity_at').eq('id', chat).single()
  expect(prepared.error).toBeNull()
  expect(prepared.data).toMatchObject({ owner_id: owner.id, visitor_id: visitor.id, listing_title: `${run.RUN} side`, blocked_by: null })
  expect(prepared.data?.first_message_at, 'the first message is recorded').not.toBeNull()
  expect(Date.parse(prepared.data!.last_activity_at as string), 'the activity time did not go back').toBeGreaterThanOrEqual(Date.parse(prepared.data!.created_at as string))

  expect((await reads(visitor.client, 'chats', chat)).rows, 'the visitor reads their chat').toHaveLength(1)
  expect((await reads(owner.client, 'chats', chat)).rows, 'the owner reads the chat from the first message').toHaveLength(1)
  expect((await reads(owner.client, 'chat_messages', chat)).rows, 'the owner reads the first message').toHaveLength(1)
  const reply = await say(owner, chat, `${run.RUN} reply`)
  expect(reply.error, 'the owner wrote').toBeNull()
  for (const [label, user] of [['the visitor', visitor], ['the owner', owner]] as const) {
    const rows = (await reads(user.client, 'chat_messages', chat)).rows
    expect(rows.map((row) => row.sender_id).sort(), `${label} reads both messages`).toEqual([owner.id, visitor.id].sort())
  }

  const own = await owner.client.from('chat_reads').insert({ chat_id: chat, user_id: owner.id, last_read_at: new Date().toISOString() })
  expect(own.error, 'the owner makes their own read row').toBeNull()
  const unread = await owner.client.from('chat_reads').update({ marked_unread: true }).eq('chat_id', chat).eq('user_id', owner.id).select('chat_id')
  expect(unread.data, 'the owner marks their own row unread').toHaveLength(1)
  expect((await reads(visitor.client, 'chat_reads', chat)).rows, 'the visitor does not read the owner\'s read row').toHaveLength(0)
  const forged = await visitor.client.from('chat_reads').insert({ chat_id: chat, user_id: owner.id })
  expect(forged.error?.code, 'the visitor cannot make a read row of the owner').toBe('42501')
}, 60_000)

it('[SEC-1234-OWNER-BEFORE-FIRST-DENY] no chat with no message is stored, so the owner has none to see: a chat is made only with its first message or file', async () => {
  const listing = await run.makeListing(owner.id, 'active', 'empty')
  const stored = async () => (await run.admin.from('chats').select('id', { count: 'exact', head: true }).eq('listing_id', listing.id)).count
  const fileArgs = (chat: string, filename: string) => ({ p_listing_id: listing.id, p_chat_id: chat, p_r2_key: `chat/${chat}/${crypto.randomUUID()}`, p_filename: filename, p_content_type: 'image/png', p_size: 10 })

  const direct = await visitor.client.from('chats').insert({ listing_id: listing.id, visitor_id: visitor.id }).select('id')
  expect(direct.error?.message, 'a chat written with no message is refused at commit').toBe('chat_empty')
  const tooLong = await visitor.client.rpc('chat_start_text', { p_listing_id: listing.id, p_body: 'a'.repeat(4001) })
  expect(tooLong.error?.code, 'a refused first message').toBe('23514')
  const badName = await visitor.client.rpc('chat_start_file', fileArgs(crypto.randomUUID(), 'a.exe'))
  expect(badName.error?.code, 'a refused first file').toBe('23514')
  expect(await stored(), 'none of them left a chat').toBe(0)
  expect((await owner.client.from('chats').select('id').eq('listing_id', listing.id)).data, 'the owner sees no chat of the listing').toEqual([])
  expect((await run.anonymousClient().rpc('chat_start_text', { p_listing_id: listing.id, p_body: 'x' })).error?.code, 'an anonymous client may not execute it').toBe('42501')
  expect((await run.anonymousClient().rpc('chat_start_file', fileArgs(crypto.randomUUID(), 'a.png'))).error?.code).toBe('42501')

  // the first file makes the chat under the id the route chose; a later start of the same listing writes into that chat
  const chosen = crypto.randomUUID()
  const file = await visitor.client.rpc('chat_start_file', fileArgs(chosen, 'a.png'))
  expect(file.error, 'the first file makes the chat').toBeNull()
  chatIds.push(chosen)
  expect((await reads(owner.client, 'chat_files', chosen)).rows, 'the owner reads the file').toHaveLength(1)
  const again = await open(visitor, listing.id, `${run.RUN} again`)
  expect(again.chat, 'the same chat').toBe(chosen)
  expect(await stored()).toBe(1)
}, 60_000)

it('[SEC-1234-READ-OTHER-DENY] a stranger, an anonymous client and a blocked account read and write nothing of another pair\'s chat', async () => {
  const { chat } = await seed('other')
  const message = await run.admin.from('chat_messages').select('id').eq('chat_id', chat).single()
  const messageId = (message.data as { id: string }).id
  // a file message with its row, written the one way the database accepts (R1-2): the visitor's own session calls `chat_send_file` (the key is under the chat's own folder)
  const fileMessage = await sendFile(visitor, chat)
  expect(fileMessage.error).toBeNull()
  await run.admin.from('chat_reads').insert({ chat_id: chat, user_id: visitor.id })
  for (const table of ['chats', 'chat_messages', 'chat_files', 'chat_reads']) {
    const count = await run.admin.from(table).select('*', { count: 'exact', head: true }).eq(table === 'chats' ? 'id' : 'chat_id', chat)
    expect(count.count, `${table}: the service role sees the seeded rows`).toBeGreaterThan(0)
  }

  for (const table of ['chats', 'chat_messages', 'chat_files', 'chat_reads']) {
    const found = await reads(stranger.client, table, chat)
    expect(found.error, `${table}: the stranger's read answered`).toBeNull()
    expect(found.rows, `${table}: a stranger reads nothing`).toEqual([])
    const anonymous = await reads(run.anonymousClient(), table, chat)
    expect(anonymous.error?.code, `${table}: an anonymous client has no grant`).toBe('42501')
  }
  const byId = await stranger.client.from('chat_messages').select('id').eq('id', messageId)
  expect(byId.data, 'a stranger reads no message by its id').toEqual([])

  const intrusion = await say(stranger, chat, `${run.RUN} intrusion`)
  expect(intrusion.error, 'a stranger cannot write into the chat').not.toBeNull()
  const block = await stranger.client.from('chats').update({ blocked_by: stranger.id }).eq('id', chat).select('id')
  expect(block.data ?? [], 'a stranger cannot block it').toHaveLength(0)
  const anonymousWrite = await run.anonymousClient().from('chat_messages').insert({ chat_id: chat, sender_id: visitor.id, kind: 'text', body: 'x' })
  expect(anonymousWrite.error?.code, 'an anonymous client cannot write').toBe('42501')

  // a blocked account reads and writes nothing, although it is a side of its own chat
  const own = await seed('blocked-account', { visitor: blockable })
  expect((await reads(blockable.client, 'chats', own.chat)).rows, 'before the block the person reads their chat').toHaveLength(1)
  const blocked = await run.admin.from('users').update({ status: 'blocked' }).eq('id', blockable.id)
  expect(blocked.error).toBeNull()
  expect((await reads(blockable.client, 'chats', own.chat)).rows, 'a blocked account reads nothing').toEqual([])
  expect((await reads(blockable.client, 'chat_messages', own.chat)).rows).toEqual([])
  const blockedWrite = await say(blockable, own.chat, `${run.RUN} from a blocked account`)
  expect(blockedWrite.error, 'a blocked account cannot write').not.toBeNull()
  const stored = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', own.chat)
  expect(stored.count, 'only the first message is there').toBe(1)
}, 90_000)

it('[SEC-1234-FORGED-FIELD-DENY] a forged owner, title, sender, time, key, a delete, a closed or own listing and an unblock or block by the other side are refused', async () => {
  const closedListing = await run.makeListing(owner.id, 'sold', 'closed')
  const closed = await open(visitor, closedListing.id)
  expect(closed.error?.message, 'a chat of a sold listing is not opened').toBe('chat_listing_closed')
  const ownListing = await run.makeListing(visitor.id, 'active', 'own')
  const own = await open(visitor, ownListing.id)
  expect(own.error?.message, 'a chat of the visitor\'s own listing is not opened').toBe('chat_own_listing')

  const listing = await run.makeListing(owner.id, 'active', 'forged')
  const withOwner = await visitor.client.from('chats').insert({ listing_id: listing.id, visitor_id: visitor.id, owner_id: stranger.id }).select('id')
  expect(withOwner.error?.code, 'owner_id is not a column the grant allows').toBe('42501')
  const withTitle = await visitor.client.from('chats').insert({ listing_id: listing.id, visitor_id: visitor.id, listing_title: 'forged' }).select('id')
  expect(withTitle.error?.code, 'listing_title is not a column the grant allows').toBe('42501')
  const asOther = await stranger.client.from('chats').insert({ listing_id: listing.id, visitor_id: visitor.id }).select('id')
  expect(asOther.error?.code, 'a chat in the name of another person is refused by the policy').toBe('42501')
  const none = await run.admin.from('chats').select('id', { count: 'exact', head: true }).eq('listing_id', listing.id)
  expect(none.count, 'none of them made a chat').toBe(0)

  const { chat } = await seed('forged-chat')
  const asOwner = await visitor.client.from('chat_messages').insert({ chat_id: chat, sender_id: owner.id, kind: 'text', body: 'forged sender' })
  expect(asOwner.error?.code, 'a message in the name of the other side is refused').toBe('42501')
  const stamped = await visitor.client.from('chat_messages').insert({ chat_id: chat, sender_id: visitor.id, kind: 'text', body: 'old', created_at: '2020-01-01T00:00:00Z' })
  expect(stamped.error?.code, 'created_at is not a column the grant allows').toBe('42501')
  const wrongKind = await visitor.client.from('chat_messages').insert({ chat_id: chat, sender_id: visitor.id, kind: 'file', body: 'text in a file message' })
  expect(wrongKind.error?.code, 'a file message holds no text').toBe('23514')
  const tooLong = await visitor.client.from('chat_messages').insert({ chat_id: chat, sender_id: visitor.id, kind: 'text', body: 'a'.repeat(4001) })
  expect(tooLong.error?.code, 'a text of 4001 characters breaks the check').toBe('23514')

  // R1-2: a `file` message written straight through the Data API has no file row at commit, so the deferred constraint trigger refuses it, and nothing is stored
  const before = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', chat)
  const emptyFile = await visitor.client.from('chat_messages').insert({ chat_id: chat, sender_id: visitor.id, kind: 'file', body: '' }).select('id').single()
  expect(emptyFile.error?.message, 'a file message with no file row is refused at commit').toBe('chat_forbidden')
  const after = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', chat)
  expect(after.count, 'the refused file message left no row').toBe(before.count)
  const fileMessage = await sendFile(visitor, chat)
  expect(fileMessage.error).toBeNull()
  const messageId = fileMessage.data as string
  const otherFolder = await visitor.client.from('chat_files').insert({ message_id: messageId, chat_id: chat, r2_key: `chat/99999999-9999-4999-8999-999999999999/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, filename: 'a.png', content_type: 'image/png', size: 10 })
  expect(otherFolder.error?.code, 'a key under another chat\'s folder breaks the check').toBe('23514')
  const wrongType = await visitor.client.from('chat_files').insert({ message_id: messageId, chat_id: chat, r2_key: `chat/${chat}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, filename: 'a.exe', content_type: 'application/x-msdownload', size: 10 })
  expect(wrongType.error?.code, 'a type outside the four breaks the check').toBe('23514')
  // R2-1 (F8): the name is held by the database too, so a direct call stores no name but the type's own extension, and none with a control, bidirectional or path character
  const wrongExtension = await visitor.client.from('chat_files').insert({ message_id: messageId, chat_id: chat, r2_key: `chat/${chat}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, filename: 'a.pdf', content_type: 'image/png', size: 10 })
  expect(wrongExtension.error?.code, 'a name that ends in another type\'s extension breaks the check').toBe('23514')
  const messagesBefore = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', chat)
  const executable = await sendFile(visitor, chat, 'invoice.exe', 'image/png')
  expect(executable.error?.code, 'invoice.exe sent as image/png is refused by the name check').toBe('23514')
  const reordered = await sendFile(visitor, chat, `a${String.fromCharCode(0x202e)}gpj.png`, 'image/png')
  expect(reordered.error?.code, 'a name with a bidirectional control is refused by the name check').toBe('23514')
  const messagesAfter = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', chat)
  expect(messagesAfter.count, 'the two refused calls left no message row').toBe(messagesBefore.count)
  const bigger = await visitor.client.from('chat_files').insert({ message_id: messageId, chat_id: chat, r2_key: `chat/${chat}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, filename: 'a.png', content_type: 'image/png', size: 4194305 })
  expect(bigger.error?.code, 'a size above 4 MiB breaks the check').toBe('23514')
  const ownersFile = await owner.client.from('chat_files').insert({ message_id: messageId, chat_id: chat, r2_key: `chat/${chat}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, filename: 'a.png', content_type: 'image/png', size: 10 })
  expect(ownersFile.error, 'the other side cannot attach a file to the visitor\'s message').not.toBeNull()

  const forgedBlock = await visitor.client.from('chats').update({ blocked_at: '2020-01-01T00:00:00Z' }).eq('id', chat)
  expect(forgedBlock.error?.code, 'blocked_at is not a column the grant allows').toBe('42501')
  const retitle = await visitor.client.from('chats').update({ listing_title: 'forged' }).eq('id', chat)
  expect(retitle.error?.code, 'listing_title cannot be changed').toBe('42501')
  for (const [table, key] of [['chats', 'id'], ['chat_messages', 'chat_id'], ['chat_files', 'chat_id'], ['chat_reads', 'chat_id']] as const) {
    for (const [label, client] of [['the visitor', visitor.client], ['the owner', owner.client]] as const) {
      const removed = await client.from(table).delete().eq(key, chat)
      expect(removed.error?.code, `${label} cannot delete from ${table}`).toBe('42501')
    }
  }
  const kept = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', chat)
  expect(kept.count, 'every message is still there after the deletes').toBeGreaterThanOrEqual(2)

  // block: the owner (a side, the first message was sent) blocks; only the owner unblocks
  const blockedByOwner = await owner.client.from('chats').update({ blocked_by: owner.id }).eq('id', chat).select('id, blocked_by, blocked_at')
  expect(blockedByOwner.error).toBeNull()
  expect(blockedByOwner.data?.[0], 'the block holds who and when (set by the database)').toMatchObject({ blocked_by: owner.id })
  expect((blockedByOwner.data?.[0] as { blocked_at: string | null }).blocked_at).not.toBeNull()
  const unblockByVisitor = await visitor.client.from('chats').update({ blocked_by: null }).eq('id', chat).select('id')
  expect(unblockByVisitor.data ?? [], 'the other side cannot unblock').toHaveLength(0)
  const takeOver = await visitor.client.from('chats').update({ blocked_by: visitor.id }).eq('id', chat).select('id')
  expect(takeOver.data ?? [], 'the other side cannot take the block over').toHaveLength(0)
  const stillBlocked = await run.admin.from('chats').select('blocked_by').eq('id', chat).single()
  expect(stillBlocked.data).toEqual({ blocked_by: owner.id })
  const blamed = await owner.client.from('chats').update({ blocked_by: visitor.id }).eq('id', chat)
  expect(blamed.error?.code, 'a block cannot name the other side').toBe('42501')
  const unblocked = await owner.client.from('chats').update({ blocked_by: null }).eq('id', chat).select('id, blocked_by, blocked_at')
  expect(unblocked.data?.[0], 'the blocker unblocks, and the time goes with the block').toEqual({ id: chat, blocked_by: null, blocked_at: null })
}, 120_000)

it('[SEC-1234-READONLY-DENY] a message to the chat of a sold or deleted listing, of a blocked chat and to a person whose account is blocked is refused, the chat staying readable', async () => {
  // a sold listing
  const sold = await seed('readonly-sold')
  expect((await say(owner, sold.chat, `${run.RUN} still open`)).error, 'before the sale the owner writes').toBeNull()
  const sale = await run.admin.from('listings').update({ status: 'sold' }).eq('id', sold.listing.id)
  expect(sale.error).toBeNull()
  const afterSale = await say(visitor, sold.chat, `${run.RUN} after the sale`)
  expect(afterSale.error?.message, 'a message to a sold listing\'s chat is refused').toBe('chat_read_only')
  expect((await reads(visitor.client, 'chat_messages', sold.chat)).rows, 'the chat stays readable').toHaveLength(2)

  // a deleted listing: the chat keeps its title and goes read only
  const gone = await seed('readonly-deleted')
  const deleted = await run.admin.from('listings').delete().eq('id', gone.listing.id)
  expect(deleted.error).toBeNull()
  const after = await run.admin.from('chats').select('listing_id, listing_title').eq('id', gone.chat).single()
  expect(after.data?.listing_id, 'the chat lost its listing').toBeNull()
  expect(after.data?.listing_title, 'the chat kept the title').toContain('readonly-deleted')
  expect((await say(visitor, gone.chat, `${run.RUN} to a deleted listing`)).error?.message).toBe('chat_read_only')
  expect((await reads(visitor.client, 'chat_messages', gone.chat)).rows).toHaveLength(1)

  // a blocked chat: neither side writes
  const blockedChat = await seed('readonly-blocked')
  expect((await owner.client.from('chats').update({ blocked_by: owner.id }).eq('id', blockedChat.chat).select('id')).data).toHaveLength(1)
  expect((await say(visitor, blockedChat.chat, `${run.RUN} to a blocked chat`)).error?.message).toBe('chat_read_only')
  expect((await say(owner, blockedChat.chat, `${run.RUN} from the blocker`)).error?.message).toBe('chat_read_only')

  // the other side's account is blocked
  const person = await run.makeUser('chat-suspended', { role: 'user' })
  const peer = await seed('readonly-account', { visitor: person })
  const suspended = await run.admin.from('users').update({ status: 'blocked' }).eq('id', person.id)
  expect(suspended.error).toBeNull()
  expect((await say(owner, peer.chat, `${run.RUN} to a blocked account`)).error?.message, 'the owner cannot write to a chat whose visitor is blocked').toBe('chat_read_only')
}, 120_000)

it('[SEC-1234-RATE-DENY] the 30th message of a minute passes and the 31st is refused', async () => {
  // the first message, which made the chat, is one of the thirty
  const { chat } = await seed('rate', { visitor: spammer })
  const batch = Array.from({ length: 29 }, (_, index) => ({ chat_id: chat, sender_id: spammer.id, kind: 'text', body: `${run.RUN} ${index}` }))
  const burst = await spammer.client.from('chat_messages').insert(batch)
  expect(burst.error, 'thirty messages in a minute pass').toBeNull()
  const extra = await say(spammer, chat, `${run.RUN} the 31st`)
  expect(extra.error?.message, 'the 31st is refused by the limiter').toBe('chat_rate_limited')
  const stored = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', chat)
  expect(stored.count, 'thirty messages are stored').toBe(30)
}, 60_000)

it('[SEC-1234-FILE-ATOMIC-DENY] the 20th file of an hour passes and the 21st is refused with no message row left behind', async () => {
  const { chat } = await seed('files', { visitor: filer })
  for (let index = 0; index < 20; index += 1) {
    const sent = await sendFile(filer, chat)
    expect(sent.error, `file ${index + 1} of 20 passes`).toBeNull()
  }
  const extra = await sendFile(filer, chat)
  expect(extra.error?.message, 'the 21st file is refused by the limiter').toBe('chat_rate_limited')
  const fileMessages = await run.admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('chat_id', chat).eq('kind', 'file')
  const fileRows = await run.admin.from('chat_files').select('id', { count: 'exact', head: true }).eq('chat_id', chat)
  expect(fileMessages.count, 'twenty file messages are stored: the refused one rolled back with its file row').toBe(20)
  expect(fileRows.count, 'every file message has its file row').toBe(20)
}, 180_000)

it('[1235-FILE-EMBED-ALLOW] each side reads a file message with its file, by the columns and the mapping of the messages pages', async () => {
  const { chat } = await seed('file-embed')
  const sent = await sendFile(visitor, chat, 'plan.png')
  expect(sent.error, 'the visitor sent a file').toBeNull()
  const fileId = sent.data as string
  const text = await say(owner, chat, `${run.RUN} a text beside the file`)
  expect(text.error, 'the owner wrote').toBeNull()
  const textId = (text.data as { id: string }).id

  for (const [label, user] of [['the visitor', visitor], ['the owner', owner]] as const) {
    const read = await user.client.from('chat_messages').select(MESSAGE_COLUMNS).eq('chat_id', chat)
    expect(read.error, `${label} reads the messages`).toBeNull()
    const items = (read.data as unknown as MessageRow[]).map((row) => messageItemOf(row, user.id))
    expect(items.find((item) => item.id === fileId)?.file, `${label} gets the file's name, type and size`).toEqual({ id: expect.any(String), filename: 'plan.png', contentType: 'image/png', size: 10 })
    expect(items.find((item) => item.id === textId), `${label} reads the text message`).toBeDefined()
    expect(items.find((item) => item.id === textId)?.file, `${label}: a text message has no file`).toBeNull()
  }
}, 60_000)

/** a Realtime subscription of `user` to the INSERTs of chat_messages, ready once the server listens to the database; resolves with the ids it received and a way to stop */
async function listen(user: SyntheticUser, name: string) {
  const received: string[] = []
  let listening = false
  // A channel joins with the token the Realtime client holds at that moment and the policy is checked with the role in it: the token is set first (as `useChatUnread`).
  await user.client.realtime.setAuth()
  const channel = user.client
    .channel(`${run.RUN}-${name}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (payload) => {
      received.push((payload.new as { id: string }).id)
    })
    .on('system', {}, (payload: { extension?: unknown; status?: unknown }) => {
      if (payload.extension === 'postgres_changes' && payload.status === 'ok') listening = true
    })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${name}: the channel was not subscribed in time`)), 15_000)
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve() }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(timer); reject(new Error(`${name}: ${status}`)) }
    })
  })
  // `SUBSCRIBED` comes before that: a message written in between is never delivered, so a subscriber that "received nothing" would have proved nothing
  if (!(await waitFor(() => listening, 30_000))) {
    await user.client.removeChannel(channel)
    throw new Error(`${name}: the server did not start listening to the database in time`)
  }
  return { received, stop: () => user.client.removeChannel(channel) }
}

async function waitFor(condition: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (condition()) return true
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
  }
  return condition()
}

it('[SEC-1234-REALTIME-OTHER-DENY] [SEC-1234-REALTIME-SIDE-ALLOW] a subscriber who is not a side gets no INSERT of chat_messages, a side gets it', async () => {
  const { chat } = await seed('realtime')
  const side = await listen(owner, 'owner')
  const other = await listen(stranger, 'stranger')
  try {
    const sent = await say(visitor, chat, `${run.RUN} realtime`)
    expect(sent.error, 'the visitor wrote').toBeNull()
    const id = (sent.data as { id: string }).id
    expect(await waitFor(() => side.received.includes(id), 15_000), 'a side receives the INSERT').toBe(true)
    // the side has it; the stranger gets a further moment to receive it, and must not
    await new Promise((resolveWait) => setTimeout(resolveWait, 2_000))
    expect(other.received, 'a subscriber who is not a side receives nothing').toEqual([])
  } finally {
    await side.stop()
    await other.stop()
  }
}, 60_000)

/** the topic of the read signal of a person (Task 1235 R5-1), as `useChatUnread` names it */
const readsOf = (user: SyntheticUser) => `chat-reads:user:${user.id}`
const pause = (ms: number) => new Promise((resolveWait) => setTimeout(resolveWait, ms))

/** a channel of `topic` on `client`, private or public: what it received on the broadcast `read`, how its join ended and a way to stop */
async function joinReads(client: SupabaseClient, topic: string, isPrivate: boolean) {
  const received: { payload?: Record<string, unknown> }[] = []
  await client.realtime.setAuth()
  const channel = client.channel(topic, { config: { private: isPrivate } }).on('broadcast', { event: 'read' }, (message) => {
    received.push(message as { payload?: Record<string, unknown> })
  })
  const status = await new Promise<string>((resolve) => {
    const timer = setTimeout(() => resolve('NO_ANSWER'), 15_000)
    channel.subscribe((state) => {
      if (state === 'SUBSCRIBED' || state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') { clearTimeout(timer); resolve(state) }
    })
  })
  return { received, status, channel, stop: () => client.removeChannel(channel) }
}

/** the person's read row of a chat written as `writeReadState` of the actions writes it: made when missing, then updated with their own session */
async function writeRead(user: SyntheticUser, chat: string, patch: Record<string, unknown>) {
  const made = await user.client.from('chat_reads').upsert({ chat_id: chat, user_id: user.id }, { onConflict: 'chat_id,user_id', ignoreDuplicates: true })
  expect(made.error, 'the read row is there').toBeNull()
  const changed = await user.client.from('chat_reads').update(patch).eq('chat_id', chat).eq('user_id', user.id).select('chat_id')
  expect(changed.error, 'the read row is written').toBeNull()
  expect(changed.data, 'one row changed').toHaveLength(1)
}

/** a later read time for each call, so each mark is a change */
const readAt = (step: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, step)).toISOString()

it('[SEC-1235-READ-SIGNAL-ALLOW] the person\'s second session gets the signal of a read and of a cleared mark, and its payload names no chat, person or time', async () => {
  const { chat } = await seed('read-signal')
  const second = (await run.signIn(visitor.email, visitor.password)).client
  const device = await joinReads(second, readsOf(visitor), true)
  try {
    expect(device.status, 'the person joins their own topic').toBe('SUBSCRIBED')

    await writeRead(visitor, chat, { last_read_at: readAt(1), marked_unread: false })
    expect(await waitFor(() => device.received.length === 1, 15_000), 'the first read of a chat arrives').toBe(true)
    await writeRead(visitor, chat, { marked_unread: true })
    await writeRead(visitor, chat, { last_read_at: readAt(1), marked_unread: false })
    expect(await waitFor(() => device.received.length === 2, 15_000), 'a cleared mark arrives with the read time unchanged').toBe(true)

    for (const message of device.received) {
      expect(Object.keys(message.payload ?? {}), 'the payload holds the id realtime.send adds and nothing else').toEqual(['id'])
      const text = JSON.stringify(message)
      expect(text, 'no chat').not.toContain(chat)
      expect(text, 'no person').not.toContain(visitor.id)
      expect(text, 'no time').not.toMatch(/\d{4}-\d{2}-\d{2}T/)
    }
  } finally {
    await device.stop()
  }
}, 90_000)

it('[SEC-1235-READ-SIGNAL-OTHER-DENY] the other side, a stranger and an anonymous client join no topic of the person, a public channel gets nothing and nobody sends there', async () => {
  const { chat } = await seed('read-signal-other')
  const second = (await run.signIn(visitor.email, visitor.password)).client
  const third = (await run.signIn(visitor.email, visitor.password)).client
  const device = await joinReads(second, readsOf(visitor), true)
  const anonymous = run.anonymousClient()
  const others = [
    ['the other side', await joinReads(owner.client, readsOf(visitor), true)],
    ['a stranger', await joinReads(stranger.client, readsOf(visitor), true)],
    ['an anonymous client', await joinReads(anonymous, readsOf(visitor), true)],
  ] as const
  const openStranger = await joinReads((await run.signIn(stranger.email, stranger.password)).client, readsOf(visitor), false)
  const openAnonymous = await joinReads(run.anonymousClient(), readsOf(visitor), false)
  const ownSender = await joinReads(third, readsOf(visitor), true)
  try {
    expect(device.status, 'the person\'s own session is listening').toBe('SUBSCRIBED')
    for (const [label, other] of others) expect(other.status, `${label} is refused the private topic`).toBe('CHANNEL_ERROR')

    // nobody sends there: the person's own session on the private channel, and a stranger on the public channel of the same name
    expect(ownSender.status).toBe('SUBSCRIBED')
    expect([openStranger.status, openAnonymous.status], 'the public channels are listening, so their silence means something').toEqual(['SUBSCRIBED', 'SUBSCRIBED'])
    await ownSender.channel.send({ type: 'broadcast', event: 'read', payload: { forged: true } })
    await openStranger.channel.send({ type: 'broadcast', event: 'read', payload: { forged: true } })
    await pause(3_000)
    expect(device.received, 'a forged signal reaches no device of the person').toEqual([])

    // a real read: the person's devices get it (so the silence of the others means something), nobody else does
    await writeRead(visitor, chat, { last_read_at: readAt(2), marked_unread: false })
    expect(await waitFor(() => device.received.length === 1, 15_000), 'the person\'s device gets the real signal').toBe(true)
    await pause(2_000)
    for (const [label, other] of others) expect(other.received, `${label} receives nothing`).toEqual([])
    for (const [label, open] of [['a stranger', openStranger], ['an anonymous client', openAnonymous]] as const) {
      expect(open.received.filter((message) => !message.payload?.forged), `${label} on a public channel of the same name gets no signal`).toEqual([])
    }
  } finally {
    for (const each of [device, ownSender, openStranger, openAnonymous, ...others.map(([, other]) => other)]) await each.stop()
  }
}, 150_000)

it('[1235-READ-SIGNAL-NONE] a mark "unread", an archive and a write of the same read time send nothing', async () => {
  const { chat } = await seed('read-signal-none')
  await writeRead(visitor, chat, { last_read_at: readAt(3), marked_unread: false })
  const second = (await run.signIn(visitor.email, visitor.password)).client
  const device = await joinReads(second, readsOf(visitor), true)
  try {
    expect(device.status).toBe('SUBSCRIBED')
    await writeRead(visitor, chat, { marked_unread: true })
    await writeRead(visitor, chat, { archived_at: readAt(3) })
    await writeRead(visitor, chat, { archived_at: null })
    await writeRead(visitor, chat, { last_read_at: readAt(3) })
    await pause(3_000)
    expect(device.received, 'no write above made the chat read').toEqual([])

    // the same channel does hear a read, so the silence above is the trigger's condition
    await writeRead(visitor, chat, { last_read_at: readAt(4), marked_unread: false })
    expect(await waitFor(() => device.received.length === 1, 15_000), 'a later read time arrives').toBe(true)
  } finally {
    await device.stop()
  }
}, 90_000)

/** a chat of `by` on a listing of the owner and the id of its first message, the card stored for it by the service role as the send does */
async function seedCard(tag: string, by: SyntheticUser = linker) {
  const { chat } = await seed(tag, { visitor: by })
  const message = await run.admin.from('chat_messages').select('id').eq('chat_id', chat).single()
  const messageId = (message.data as { id: string }).id
  const card = { message_id: messageId, title: `${run.RUN} a flat`, description: 'two rooms', image: 'data:image/webp;base64,UklGRg==' }
  const stored = await run.admin.from('chat_link_previews').insert(card)
  expect(stored.error, `${tag}: the service role stores the card`).toBeNull()
  return { chat, messageId, card }
}

/** what a session reads of the card of a message */
const cardOf = (client: SupabaseClient, messageId: string) => client.from('chat_link_previews').select('message_id, title, description, image').eq('message_id', messageId)

it('[SEC-1242-PREVIEW-SIDE-ALLOW] each side of a chat reads the stored card of its message', async () => {
  const { messageId, card } = await seedCard('card-side')
  for (const [label, user] of [['the visitor', linker], ['the owner', owner]] as const) {
    const read = await cardOf(user.client, messageId)
    expect(read.error, `${label} reads`).toBeNull()
    expect(read.data, `${label} gets the card`).toEqual([card])
  }
}, 60_000)

it('[SEC-1242-PREVIEW-OTHER-DENY] a stranger, an anonymous client and a blocked account read no card', async () => {
  const { messageId } = await seedCard('card-other')
  const byStranger = await cardOf(stranger.client, messageId)
  expect(byStranger.error, 'the stranger\'s read answered').toBeNull()
  expect(byStranger.data, 'a stranger reads nothing').toEqual([])
  const byAnonymous = await cardOf(run.anonymousClient(), messageId)
  expect(byAnonymous.error?.code, 'an anonymous client has no grant').toBe('42501')

  const person = await run.makeUser('chat-linker-blocked', { role: 'user' })
  const own = await seedCard('card-blocked', person)
  expect((await cardOf(person.client, own.messageId)).data, 'before the block the person reads the card').toHaveLength(1)
  const blocked = await run.admin.from('users').update({ status: 'blocked' }).eq('id', person.id)
  expect(blocked.error).toBeNull()
  expect((await cardOf(person.client, own.messageId)).data, 'a blocked account reads nothing').toEqual([])
}, 90_000)

it('[SEC-1242-PREVIEW-WRITE-DENY] no session writes a card, the service role only inserts, and a card out of bounds is refused', async () => {
  const { chat, messageId, card } = await seedCard('card-write')
  for (const [label, user] of [['the visitor', linker], ['the owner', owner], ['a stranger', stranger]] as const) {
    const made = await user.client.from('chat_link_previews').insert({ ...card, title: 'forged' })
    expect(made.error?.code, `${label} cannot insert`).toBe('42501')
    const changed = await user.client.from('chat_link_previews').update({ title: 'forged' }).eq('message_id', messageId)
    expect(changed.error?.code, `${label} cannot update`).toBe('42501')
    const removed = await user.client.from('chat_link_previews').delete().eq('message_id', messageId)
    expect(removed.error?.code, `${label} cannot delete`).toBe('42501')
  }
  expect((await run.admin.from('chat_link_previews').update({ title: 'changed' }).eq('message_id', messageId)).error?.code, 'the service role cannot update').toBe('42501')
  expect((await run.admin.from('chat_link_previews').delete().eq('message_id', messageId)).error?.code, 'the service role cannot delete').toBe('42501')
  expect((await run.admin.from('chat_link_previews').insert(card)).error?.code, 'one card for a message').toBe('23505')

  // the bounds are the database's: a message with no card yet takes none of these
  const second = await say(linker, chat, `${run.RUN} second`)
  expect(second.error, 'the second message').toBeNull()
  const bare = { message_id: (second.data as { id: string }).id }
  for (const [label, wrong] of [
    ['a title of 101 characters', { title: 'a'.repeat(101) }],
    ['an empty title', { title: '' }],
    ['a description of 141 characters', { title: 't', description: 'a'.repeat(141) }],
    ['a picture that is not WebP', { title: 't', image: 'data:image/png;base64,AAAA' }],
    ['a picture that is an address', { title: 't', image: 'https://a.example/p.webp' }],
    ['a picture over 400 000 bytes', { title: 't', image: `data:image/webp;base64,${'A'.repeat(400_000)}` }],
    ['a description without a title', { description: 'two rooms' }],
    ['a picture without a title', { image: card.image }],
  ] as const) {
    const refused = await run.admin.from('chat_link_previews').insert({ ...bare, ...wrong })
    expect(refused.error?.code, `${label} is refused`).toBe('23514')
  }
  const kept = await run.admin.from('chat_link_previews').select('message_id, title', { count: 'exact' }).in('message_id', [messageId, bare.message_id])
  expect(kept.data, 'only the first card is stored, unchanged').toEqual([{ message_id: messageId, title: card.title }])
  expect((await run.admin.from('chat_link_previews').insert(bare)).error, '"read, no card" is a row with no title').toBeNull()
}, 90_000)

it('[1242-PREVIEW-GOES-WITH-MESSAGE] the card is removed with the message it belongs to', async () => {
  const { chat, messageId } = await seedCard('card-gone')
  const there = await run.admin.from('chat_link_previews').select('message_id', { count: 'exact', head: true }).eq('message_id', messageId)
  expect(there.count, 'the card is there').toBe(1)
  expect((await run.admin.from('chats').delete().eq('id', chat)).error).toBeNull()
  const gone = await run.admin.from('chat_link_previews').select('message_id', { count: 'exact', head: true }).eq('message_id', messageId)
  expect(gone.count, 'the card went with its message').toBe(0)
}, 60_000)

/** a chat of the notice cases and the id of its first message */
async function seedNotice(tag: string) {
  const { chat } = await seed(tag, { visitor: noticed })
  const first = await run.admin.from('chat_messages').select('id, created_at').eq('chat_id', chat).single()
  expect(first.error, `${tag}: the first message`).toBeNull()
  const message = first.data as { id: string; created_at: string }
  return { chat, first: message.id, at: message.created_at }
}
/** the call of `notifyChatMessage`: the server's own role, the message id alone */
async function notice(messageId: string) {
  const result = await run.admin.rpc('chat_message_notice', { p_message: messageId })
  expect(result.error, 'the server calls the notice').toBeNull()
  return result.data as boolean
}
/** one person's bell entries of one chat, read back by the service role */
async function entries(user: SyntheticUser, chat: string) {
  const result = await run.admin.from('notifications').select('type, title, body, link, template_id, template_params, is_read').eq('user_id', user.id).eq('link', `/messages?chat=${chat}`)
  expect(result.error).toBeNull()
  return (result.data ?? []) as Record<string, unknown>[]
}
/** the person opens the chat: the two writes of `markChatRead`, with their own session */
async function openChat(user: SyntheticUser, chat: string) {
  const newest = await user.client.from('chat_messages').select('created_at').eq('chat_id', chat).order('created_at', { ascending: false }).limit(1).single()
  expect(newest.error).toBeNull()
  const made = await user.client.from('chat_reads').upsert({ chat_id: chat, user_id: user.id }, { onConflict: 'chat_id,user_id', ignoreDuplicates: true })
  expect(made.error).toBeNull()
  const read = await user.client.from('chat_reads').update({ last_read_at: (newest.data as { created_at: string }).created_at, marked_unread: false }).eq('chat_id', chat).eq('user_id', user.id).select('chat_id')
  expect(read.data, 'the chat is marked read').toHaveLength(1)
}
const sent = async (user: SyntheticUser, chat: string, body: string) => {
  const result = await say(user, chat, `${run.RUN} ${body}`)
  expect(result.error, body).toBeNull()
  return (result.data as { id: string }).id
}

it('[SEC-1237-NOTICE-ONCE-ALLOW] the first unread message gives the other side one entry; opening the chat marks it read and the next message gives a new one', async () => {
  const { chat, first, at } = await seedNotice('notice-once')
  expect(await notice(first)).toBe(true)
  expect(await entries(owner, chat)).toEqual([{
    type: 'new_message', title: `Mesazh i ri në bisedë: ${run.RUN} notice-once`, body: "Hapni bisedën për ta lexuar dhe për t'u përgjigjur.",
    link: `/messages?chat=${chat}`, template_id: 'chat_message', template_params: { listingName: `${run.RUN} notice-once` }, is_read: false,
  }])
  expect(await entries(noticed, chat), 'the sender gets none').toEqual([])
  const row = await run.admin.from('chat_reads').select('notified_at, last_read_at').eq('chat_id', chat).eq('user_id', owner.id).single()
  expect(row.data, 'the told message is recorded and nothing is read').toEqual({ notified_at: at, last_read_at: null })

  await openChat(owner, chat)
  expect((await entries(owner, chat)).map((entry) => entry.is_read), 'the entry is read').toEqual([true])
  expect(await notice(await sent(noticed, chat, 'after the read'))).toBe(true)
  expect((await entries(owner, chat)).map((entry) => entry.is_read).sort()).toEqual([false, true])
}, 90_000)

it('[SEC-1237-NOTICE-REPEAT-DENY] no second entry before the chat is opened, also for two calls at once, and none for a message already read', async () => {
  const { chat, first } = await seedNotice('notice-repeat')
  expect(await notice(first)).toBe(true)
  expect(await notice(await sent(noticed, chat, 'second'))).toBe(false)
  expect(await notice(first), 'the same message again').toBe(false)
  expect(await entries(owner, chat)).toHaveLength(1)

  const pair = await seedNotice('notice-pair')
  const next = await sent(noticed, pair.chat, 'second of the pair')
  const answers = await Promise.all([notice(pair.first), notice(next)])
  expect(answers.sort(), 'one of two calls at once writes').toEqual([false, true])
  expect(await entries(owner, pair.chat)).toHaveLength(1)

  const seen = await seedNotice('notice-seen')
  await openChat(owner, seen.chat)
  expect(await notice(seen.first), 'read before the notice').toBe(false)
  expect(await entries(owner, seen.chat)).toEqual([])
  expect(await notice(crypto.randomUUID()), 'no such message').toBe(false)
}, 90_000)

it('[SEC-1237-NOTICE-CALL-DENY] no session and no anonymous client runs the notice or writes the told time', async () => {
  const { chat, first } = await seedNotice('notice-call')
  for (const [label, client] of [['the sender', noticed.client], ['the other side', owner.client], ['a stranger', stranger.client], ['an anonymous client', run.anonymousClient()]] as const) {
    expect((await client.rpc('chat_message_notice', { p_message: first })).error?.code, `${label} may not execute it`).toBe('42501')
  }
  expect(await entries(owner, chat), 'none of them wrote an entry').toEqual([])
  const inserted = await owner.client.from('chat_reads').insert({ chat_id: chat, user_id: owner.id, notified_at: new Date().toISOString() })
  expect(inserted.error?.code, 'no insert of the told time').toBe('42501')
  expect((await owner.client.from('chat_reads').insert({ chat_id: chat, user_id: owner.id })).error, 'the person has their own read row').toBeNull()
  const changed = await owner.client.from('chat_reads').update({ notified_at: new Date().toISOString() }).eq('chat_id', chat).eq('user_id', owner.id)
  expect(changed.error?.code, 'no update of the told time').toBe('42501')
  expect(await notice(first), 'the server writes it').toBe(true)
}, 60_000)

it('[SEC-1237-NOTICE-OTHER-DENY] one side opening the chat leaves the other side\'s entry unread', async () => {
  const { chat, first } = await seedNotice('notice-other')
  expect(await notice(first)).toBe(true)
  expect(await notice(await sent(owner, chat, 'reply'))).toBe(true)
  await openChat(noticed, chat)
  expect((await entries(noticed, chat)).map((entry) => entry.is_read), 'their own entry is read').toEqual([true])
  expect((await entries(owner, chat)).map((entry) => entry.is_read), 'the other side\'s entry is not').toEqual([false])
}, 60_000)
