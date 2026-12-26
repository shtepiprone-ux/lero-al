/**
 * Real-boundary controls for Task 1238 AC1 and AC2: the arbitration of a chat is stored and guarded by the database itself.
 * The REAL database and REAL Supabase Auth of the approved development project, after the owner applied `supabase/migrations/*_task1238.sql`. The service role prepares the rows,
 * reads them back and stands for the server (`chat_arbitration_set`); every start and read that is checked goes through the real session of a person or a real anonymous client.
 * Synthetic rows only (`zz_synth_<run>`); the clean-up of the run is verified, the chats of the run included (their disputes and events go with them).
 *  - SEC-1238-START-ALLOW: either side starts a dispute, also in a blocked chat and in one whose listing is closed or deleted; the reason is stored trimmed and the chat moves up;
 *  - SEC-1238-START-DENY: a stranger, an anonymous client and a blocked account start none and read none;
 *  - SEC-1238-REASON-OTHER-DENY: the other side reads the status and the decision and gets no reason, and neither side gets an id of a person;
 *  - SEC-1238-TABLE-DENY: no session and no anonymous client reads or writes the two tables or runs the step function;
 *  - SEC-1238-RATE-DENY: the 11th start of a day is refused;
 *  - SEC-1238-ONE-OPEN-DENY: of two starts at once one stays, and a second one while one is unfinished is refused;
 *  - SEC-1238-STATE-DENY: a step goes open, in_review, done; anything else changes nothing; each step leaves an event and moves the chat;
 *  - SEC-1238-OWN-CHAT-DENY: a staff member who is a side of the chat cannot move its dispute;
 *  - SEC-1238-LIST-READ: the select of `/admin/arbitration` resolves against the real schema.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/modules/chats/chatArbitration.integration.test.ts
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { escapeLike } from '@/lib/postgrest/escape'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

let run: Run
let owner: SyntheticUser
let visitor: SyntheticUser
let stranger: SyntheticUser
let blockable: SyntheticUser
let spammer: SyntheticUser
/** a moderator who is a side of a chat, and one who is not */
let staffSide: SyntheticUser
let staff: SyntheticUser

beforeAll(async () => {
  run = createRun()
  owner = await run.makeUser('arb-owner', { role: 'agent' })
  visitor = await run.makeUser('arb-visitor', { role: 'user' })
  stranger = await run.makeUser('arb-stranger', { role: 'user' })
  blockable = await run.makeUser('arb-blockable', { role: 'user' })
  spammer = await run.makeUser('arb-spammer', { role: 'user' })
  staffSide = await run.makeUser('arb-staff-side', { role: 'moderator' })
  staff = await run.makeUser('arb-staff', { role: 'moderator' })
}, 120_000)

afterAll(async () => {
  const removed = await run.admin.from('chats').delete().like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(removed.error, 'the chats of the run are removed').toBeNull()
  const ids = [owner, visitor, stranger, blockable, spammer, staffSide, staff].filter(Boolean).map((user) => user.id)
  await run.admin.from('rate_limit_hits').delete().in('subject', ids)
  const left = await run.admin.from('chats').select('id', { count: 'exact', head: true }).like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(left.count, 'no chat of the run is left').toBe(0)
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

/** an active listing of the owner and a chat of the visitor on it, made with the visitor's first message */
async function seed(tag: string, user: SyntheticUser = visitor) {
  const listing = await run.makeListing(owner.id, 'active', tag)
  const made = await user.client.rpc('chat_start_text', { p_listing_id: listing.id, p_body: `${run.RUN} first of ${tag}` })
  expect(made.error, `${tag}: the first message`).toBeNull()
  const chat = (made.data as { started_chat_id: string }[])[0].started_chat_id
  return { listing, chat }
}

const start = (client: SupabaseClient, chat: string, reason = 'money back') => client.rpc('chat_start_arbitration', { p_chat: chat, p_reason: reason })
const read = (client: SupabaseClient, chat: string) => client.rpc('chat_arbitration', { p_chat: chat })
const step = (id: string, actor: string, status: string, decision: string | null = null) => run.admin.rpc('chat_arbitration_set', { p_arbitration: id, p_actor: actor, p_status: status, p_decision: decision })

async function stored(chat: string) {
  const result = await run.admin.from('chat_arbitrations').select('id, status, reason, decision, started_by, handled_by').eq('chat_id', chat).order('created_at')
  expect(result.error).toBeNull()
  return result.data!
}
/** sets the chat's activity far back, so a later move of it is seen */
async function age(chat: string) {
  expect((await run.admin.from('chats').update({ last_activity_at: '2020-01-01T00:00:00Z' }).eq('id', chat)).error).toBeNull()
}
async function activity(chat: string) {
  const result = await run.admin.from('chats').select('last_activity_at').eq('id', chat).single()
  expect(result.error).toBeNull()
  return Date.parse(result.data!.last_activity_at as string)
}
const MOVED = Date.parse('2021-01-01T00:00:00Z')

it('[SEC-1238-START-ALLOW] either side starts a dispute, also in a blocked chat and in one whose listing is closed or deleted', async () => {
  const plain = await seed('arb-plain')
  await age(plain.chat)
  const made = await start(owner.client, plain.chat, '  the owner\'s reason  ')
  expect(made.error).toBeNull()
  expect(await stored(plain.chat)).toEqual([expect.objectContaining({ id: made.data, status: 'open', reason: 'the owner\'s reason', started_by: owner.id, decision: null })])
  expect(await activity(plain.chat), 'the chat moved up').toBeGreaterThan(MOVED)

  const blocked = await seed('arb-blocked')
  expect((await run.admin.from('chats').update({ blocked_by: owner.id, blocked_at: new Date().toISOString() }).eq('id', blocked.chat)).error).toBeNull()
  expect((await start(visitor.client, blocked.chat)).error, 'a blocked chat').toBeNull()

  const closed = await seed('arb-closed')
  expect((await run.admin.from('listings').update({ status: 'sold' }).eq('id', closed.listing.id)).error).toBeNull()
  expect((await start(visitor.client, closed.chat)).error, 'a closed listing').toBeNull()

  const gone = await seed('arb-gone')
  expect((await run.admin.from('listings').delete().eq('id', gone.listing.id)).error).toBeNull()
  expect((await start(visitor.client, gone.chat)).error, 'a deleted listing').toBeNull()
}, 60_000)

it('[SEC-1238-START-DENY] a stranger, an anonymous client and a blocked account start none and read none', async () => {
  const own = await seed('arb-deny', blockable)
  expect((await start(blockable.client, own.chat)).error, 'before the block the person starts one').toBeNull()
  expect((await run.admin.from('chat_arbitrations').update({ status: 'done', decision: 'x' }).eq('chat_id', own.chat)).error).toBeNull()
  expect((await run.admin.from('users').update({ status: 'blocked' }).eq('id', blockable.id)).error).toBeNull()
  try {
    expect((await start(blockable.client, own.chat)).error?.message, 'a blocked account').toBe('chat_not_found')
    expect((await read(blockable.client, own.chat)).data, 'a blocked account reads none').toEqual([])
  } finally {
    expect((await run.admin.from('users').update({ status: 'active' }).eq('id', blockable.id)).error).toBeNull()
  }
  expect((await start(stranger.client, own.chat)).error?.message, 'a stranger').toBe('chat_not_found')
  expect((await read(stranger.client, own.chat)).data).toEqual([])
  expect((await start(run.anonymousClient(), own.chat)).error?.code, 'an anonymous client').toBe('42501')
  expect((await read(run.anonymousClient(), own.chat)).error?.code).toBe('42501')
  expect(await stored(own.chat), 'nothing was added').toHaveLength(1)
}, 60_000)

it('[SEC-1238-REASON-OTHER-DENY] the other side reads the status and the decision, never the reason, and no side gets an id of a person', async () => {
  const own = await seed('arb-reason')
  expect((await start(visitor.client, own.chat, 'a secret reason')).error).toBeNull()
  const mine = (await read(visitor.client, own.chat)).data as Record<string, unknown>[]
  const theirs = (await read(owner.client, own.chat)).data as Record<string, unknown>[]
  expect(mine).toEqual([expect.objectContaining({ status: 'open', mine: true, reason: 'a secret reason', decision: null })])
  expect(theirs).toEqual([expect.objectContaining({ status: 'open', mine: false, reason: null })])
  for (const row of [...mine, ...theirs]) expect(Object.keys(row).sort()).toEqual(['created_at', 'decided_at', 'decision', 'id', 'mine', 'reason', 'status'])
  expect(JSON.stringify(theirs)).not.toContain('secret')
}, 60_000)

it('[SEC-1238-TABLE-DENY] no session and no anonymous client reads or writes the two tables or runs the step function', async () => {
  const own = await seed('arb-tables')
  const id = (await start(visitor.client, own.chat)).data as string
  const before = await stored(own.chat)
  expect(before, 'there is a row to be denied').toHaveLength(1)
  for (const [label, client] of [['the visitor', visitor.client], ['the owner', owner.client], ['anonymous', run.anonymousClient()]] as const) {
    for (const table of ['chat_arbitrations', 'chat_staff_events'] as const) {
      expect((await client.from(table).select('*').eq('chat_id', own.chat)).error?.code, `${label} reads ${table}`).toBe('42501')
      expect((await client.from(table).delete().eq('chat_id', own.chat)).error?.code, `${label} deletes of ${table}`).toBe('42501')
    }
    expect((await client.from('chat_arbitrations').insert({ chat_id: own.chat, reason: 'x' })).error?.code, `${label} inserts`).toBe('42501')
    expect((await client.from('chat_arbitrations').update({ status: 'done', decision: 'mine' }).eq('id', id)).error?.code, `${label} updates`).toBe('42501')
    expect((await client.from('chat_staff_events').insert({ chat_id: own.chat, action: 'read' })).error?.code, `${label} inserts an event`).toBe('42501')
    expect((await client.rpc('chat_arbitration_set', { p_arbitration: id, p_actor: staff.id, p_status: 'in_review', p_decision: null })).error?.code, `${label} runs the step`).toBe('42501')
  }
  expect(await stored(own.chat)).toEqual(before)
}, 60_000)

it('[SEC-1238-RATE-DENY] the 11th start of a day is refused', async () => {
  const own = await seed('arb-rate', spammer)
  for (let n = 1; n <= 10; n += 1) {
    expect((await start(spammer.client, own.chat)).error, `start ${n}`).toBeNull()
    expect((await run.admin.from('chat_arbitrations').update({ status: 'done', decision: 'closed' }).eq('chat_id', own.chat).neq('status', 'done')).error).toBeNull()
  }
  expect((await start(spammer.client, own.chat)).error?.message).toBe('chat_rate_limited')
  expect(await stored(own.chat)).toHaveLength(10)
}, 120_000)

it('[SEC-1238-ONE-OPEN-DENY] of two starts at once one stays, and another is refused while one is unfinished', async () => {
  const own = await seed('arb-parallel')
  const both = await Promise.all([start(visitor.client, own.chat, 'one'), start(owner.client, own.chat, 'two')])
  expect(both.map((result) => result.error?.code ?? 'ok').sort()).toEqual(['23505', 'ok'])
  expect(await stored(own.chat)).toHaveLength(1)
  expect((await start(visitor.client, own.chat)).error?.code, 'while open').toBe('23505')
  const id = (await stored(own.chat))[0].id as string
  expect((await step(id, staff.id, 'in_review')).error).toBeNull()
  expect((await start(owner.client, own.chat)).error?.code, 'while in review').toBe('23505')
  expect((await step(id, staff.id, 'done', 'closed')).error).toBeNull()
  expect((await start(owner.client, own.chat)).error, 'after it is finished').toBeNull()
  expect(await stored(own.chat)).toHaveLength(2)
}, 60_000)

it('[SEC-1238-STATE-DENY] a step goes open, in_review, done, and anything else changes nothing; each step leaves an event and moves the chat', async () => {
  const own = await seed('arb-state')
  const id = (await start(visitor.client, own.chat)).data as string
  const events = async () => (await run.admin.from('chat_staff_events').select('action, actor_id').eq('chat_id', own.chat).order('created_at')).data

  expect((await step(id, staff.id, 'done', 'too early')).data, 'open cannot be finished').toEqual([])
  expect((await step(id, staff.id, 'open')).data, 'there is no step back').toEqual([])
  expect((await stored(own.chat))[0]).toMatchObject({ status: 'open', decision: null, handled_by: null })

  await age(own.chat)
  const review = await step(id, staff.id, 'in_review', 'ignored')
  expect(review.data).toEqual([expect.objectContaining({ chat_id: own.chat, owner_id: owner.id, visitor_id: visitor.id })])
  expect(await activity(own.chat)).toBeGreaterThan(MOVED)
  expect((await step(id, staff.id, 'in_review')).data, 'taken once').toEqual([])
  expect((await step(id, staff.id, 'done')).error?.code, 'no finish without a decision').toBe('23514')
  expect((await step(id, staff.id, 'done', '   ')).error?.code, 'nor with a blank one').toBe('23514')
  expect((await stored(own.chat))[0]).toMatchObject({ status: 'in_review', decision: null, handled_by: staff.id })

  await age(own.chat)
  expect((await step(id, staff.id, 'done', '  refunded  ')).data).toHaveLength(1)
  expect(await activity(own.chat)).toBeGreaterThan(MOVED)
  expect((await step(id, staff.id, 'done', 'changed')).data, 'a finished one stays').toEqual([])
  expect((await step(id, staff.id, 'in_review')).data).toEqual([])
  expect((await stored(own.chat))[0]).toMatchObject({ status: 'done', decision: 'refunded' })
  expect(await events()).toEqual([{ action: 'in_review', actor_id: staff.id }, { action: 'done', actor_id: staff.id }])
}, 60_000)

it('[SEC-1238-LIST-READ] the read of /admin/arbitration resolves each chat and the names of both sides', async () => {
  const own = await seed('arb-list')
  expect((await start(visitor.client, own.chat)).error).toBeNull()
  // the select is taken from the page itself, so this checks the text the page sends
  const select = /\.select\(\s*'([^']+)'/.exec(readFileSync('src/app/[locale]/admin/arbitration/page.tsx', 'utf8'))?.[1]
  expect(select, 'the page holds its select as one literal').toBeDefined()
  const list = await run.admin.from('chat_arbitrations').select(select!).eq('chat_id', own.chat)
  expect(list.error).toBeNull()
  expect(list.data).toEqual([
    expect.objectContaining({
      status: 'open',
      started_by: visitor.id,
      chat: expect.objectContaining({ owner_id: owner.id, visitor_id: visitor.id, owner: { name: `${run.RUN} arb-owner` }, visitor: { name: `${run.RUN} arb-visitor` } }),
    }),
  ])
}, 60_000)

it('[SEC-1238-OWN-CHAT-DENY] a staff member who is a side of the chat cannot move its dispute, nor can the owner be passed as the actor', async () => {
  const own = await seed('arb-own', staffSide)
  const id = (await start(owner.client, own.chat)).data as string
  for (const actor of [staffSide.id, owner.id]) expect((await step(id, actor, 'in_review')).error?.message).toBe('arbitration_own_chat')
  expect((await stored(own.chat))[0]).toMatchObject({ status: 'open', handled_by: null })
  expect((await run.admin.from('chat_staff_events').select('id').eq('chat_id', own.chat)).data).toEqual([])
  expect((await step(id, staff.id, 'in_review')).data, 'another staff member can').toHaveLength(1)
}, 60_000)
