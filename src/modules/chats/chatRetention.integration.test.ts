/**
 * Real-boundary controls for Task 1239 AC2 and AC3: `chats_expired_delete` is the one place a silent chat is deleted, and the database itself decides which.
 * The REAL database and REAL Supabase Auth of the approved development project, after the owner applied `supabase/migrations/*_task1239.sql`. The service role prepares the rows, sets the
 * times, reads the rows back and stands for the server (the daily job); messages, files and disputes are made through the real session of a person.
 * The function deletes every due chat of the project, so the file refuses to call it while a due chat is not a synthetic one.
 * Synthetic rows only (`zz_synth_<run>`); the clean-up of the run is verified, the chats of the run included.
 *  - SEC-1239-DELETE-ALLOW: a chat silent for six calendar months and a day goes with its messages, link cards, files, read states, finished disputes, staff events and bell entries of both
 *    kinds, also when its listing is deleted;
 *  - SEC-1239-KEEP-DENY: kept are a chat one day short, a silent one with an open or in_review dispute, and the bell entries of other chats;
 *  - SEC-1239-RACE-DENY: a silent chat that gets a message, or a dispute that is then finished, right before the call is kept; two calls at once delete each chat once;
 *  - SEC-1239-CALL-DENY: no session and no anonymous client runs the function.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/modules/chats/chatRetention.integration.test.ts
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { escapeLike } from '@/lib/postgrest/escape'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

let run: Run
let owner: SyntheticUser
let visitor: SyntheticUser
let staff: SyntheticUser

beforeAll(async () => {
  run = createRun()
  owner = await run.makeUser('ret-owner', { role: 'agent' })
  visitor = await run.makeUser('ret-visitor', { role: 'user' })
  staff = await run.makeUser('ret-staff', { role: 'moderator' })
}, 120_000)

afterAll(async () => {
  const removed = await run.admin.from('chats').delete().like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(removed.error, 'the chats of the run are removed').toBeNull()
  await run.admin.from('rate_limit_hits').delete().in('subject', [owner, visitor, staff].filter(Boolean).map((user) => user.id))
  const left = await run.admin.from('chats').select('id', { count: 'exact', head: true }).like('listing_title', `${escapeLike(run.RUN)}%`)
  expect(left.count, 'no chat of the run is left').toBe(0)
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

/** six calendar months before `from`, as Postgres counts them: the same day of the month, or the last day of a shorter month */
function sixMonthsBefore(from: Date): number {
  const date = new Date(from)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() - 6)
  date.setUTCDate(Math.min(day, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()))
  return date.getTime()
}
const DAY = 86_400_000
const DUE = () => new Date(sixMonthsBefore(new Date()) - DAY).toISOString()
const ONE_DAY_SHORT = () => new Date(sixMonthsBefore(new Date()) + DAY).toISOString()

interface Seeded { listing: string; chat: string; message: string }

/** an active listing of the owner and a chat of the visitor on it, made with the visitor's first message */
async function seed(tag: string): Promise<Seeded> {
  const listing = await run.makeListing(owner.id, 'active', tag)
  const made = await visitor.client.rpc('chat_start_text', { p_listing_id: listing.id, p_body: `${run.RUN} first of ${tag}` })
  expect(made.error, `${tag}: the first message`).toBeNull()
  const row = (made.data as { started_chat_id: string; started_message_id: string }[])[0]
  return { listing: listing.id, chat: row.started_chat_id, message: row.started_message_id }
}

/** sets the time of the chat's last activity, after everything else of the case (each message and each dispute step moves it) */
async function age(chat: string, at: string = DUE()) {
  expect((await run.admin.from('chats').update({ last_activity_at: at }).eq('id', chat)).error).toBeNull()
}

/** a dispute of the visitor, taken as far as `status` by a staff member who is no side of the chat */
async function dispute(chat: string, status: 'open' | 'in_review' | 'done') {
  const made = await visitor.client.rpc('chat_start_arbitration', { p_chat: chat, p_reason: 'money back' })
  expect(made.error).toBeNull()
  for (const step of status === 'done' ? ['in_review', 'done'] : status === 'in_review' ? ['in_review'] : []) {
    const moved = await run.admin.rpc('chat_arbitration_set', { p_arbitration: made.data, p_actor: staff.id, p_status: step, p_decision: step === 'done' ? 'closed' : null })
    expect(moved.error).toBeNull()
    expect(moved.data, `the dispute is ${step}`).toHaveLength(1)
  }
}

const link = (chat: string) => `/messages?chat=${chat}`

/** the bell entry a new message gives the owner, and the one an arbitration step gives a side */
async function bells(seeded: Seeded) {
  const told = await run.admin.rpc('chat_message_notice', { p_message: seeded.message })
  expect(told.data).toBe(true)
  const step = await run.admin.from('notifications').insert({ user_id: visitor.id, type: 'support_reply', title: `${run.RUN} dispute`, body: 'x', link: link(seeded.chat), template_id: 'chat_arbitration_done' })
  expect(step.error).toBeNull()
}

/** the call of the daily job; the answer is the deleted chats */
async function expire(): Promise<{ chat_id: string; had_files: boolean }[]> {
  const due = await run.admin.from('chats').select('listing_title').lt('last_activity_at', new Date(sixMonthsBefore(new Date())).toISOString())
  expect(due.error).toBeNull()
  expect(due.data!.filter((row) => !(row.listing_title as string).startsWith('zz_synth_')), 'no due chat that is not synthetic: the call would delete it').toEqual([])
  const result = await run.admin.rpc('chats_expired_delete', { p_limit: 100 })
  expect(result.error).toBeNull()
  return result.data as { chat_id: string; had_files: boolean }[]
}

async function count(table: string, column: string, value: string): Promise<number> {
  const result = await run.admin.from(table).select('*', { count: 'exact', head: true }).eq(column, value)
  expect(result.error, table).toBeNull()
  return result.count!
}

const stored = (chat: string) => count('chats', 'id', chat)

it('[SEC-1239-DELETE-ALLOW] a chat silent six calendar months and a day goes with everything that belongs to it, also when its listing is deleted', async () => {
  const full = await seed('ret-full')
  const file = await visitor.client.rpc('chat_send_file', { p_chat_id: full.chat, p_r2_key: `chat/${full.chat}/${crypto.randomUUID()}`, p_filename: 'a.pdf', p_content_type: 'application/pdf', p_size: 10 })
  expect(file.error).toBeNull()
  expect((await run.admin.from('chat_link_previews').insert({ message_id: full.message, title: `${run.RUN} card` })).error).toBeNull()
  expect((await visitor.client.from('chat_reads').insert({ chat_id: full.chat, user_id: visitor.id })).error).toBeNull()
  await bells(full)
  await dispute(full.chat, 'done')
  await age(full.chat)

  const gone = await seed('ret-gone')
  expect((await run.admin.from('listings').delete().eq('id', gone.listing)).error).toBeNull()
  await age(gone.chat)

  expect(await count('notifications', 'link', link(full.chat)), 'both kinds of bell entry are there').toBeGreaterThanOrEqual(2)
  expect(await count('chat_staff_events', 'chat_id', full.chat)).toBeGreaterThan(0)

  const deleted = await expire()
  expect(deleted).toContainEqual({ chat_id: full.chat, had_files: true })
  expect(deleted).toContainEqual({ chat_id: gone.chat, had_files: false })
  expect([await stored(full.chat), await stored(gone.chat)]).toEqual([0, 0])
  for (const table of ['chat_messages', 'chat_files', 'chat_reads', 'chat_arbitrations', 'chat_staff_events']) expect(await count(table, 'chat_id', full.chat), table).toBe(0)
  expect(await count('chat_link_previews', 'message_id', full.message)).toBe(0)
  expect(await count('notifications', 'link', link(full.chat))).toBe(0)
}, 90_000)

it('[SEC-1239-KEEP-DENY] keeps a chat one day short, a silent one with an unfinished dispute, and the bell entries of other chats', async () => {
  const short = await seed('ret-short')
  await bells(short)
  await age(short.chat, ONE_DAY_SHORT())
  const open = await seed('ret-open')
  await dispute(open.chat, 'open')
  await age(open.chat)
  const review = await seed('ret-review')
  await dispute(review.chat, 'in_review')
  await age(review.chat)
  const due = await seed('ret-due')
  await age(due.chat)

  const deleted = (await expire()).map((row) => row.chat_id)
  expect(deleted, 'the run did delete the due chat').toContain(due.chat)
  for (const kept of [short, open, review]) {
    expect(deleted).not.toContain(kept.chat)
    expect(await stored(kept.chat)).toBe(1)
  }
  expect(await count('notifications', 'link', link(short.chat)), 'the entries of another chat stay').toBeGreaterThanOrEqual(2)
}, 90_000)

it('[SEC-1239-RACE-DENY] a message or a finished dispute right before the call keeps the chat; two calls at once delete each chat once', async () => {
  const written = await seed('ret-written')
  await age(written.chat)
  const sent = await visitor.client.rpc('chat_start_text', { p_listing_id: written.listing, p_body: `${run.RUN} again` })
  expect(sent.error).toBeNull()
  const disputed = await seed('ret-disputed')
  await age(disputed.chat)
  await dispute(disputed.chat, 'done')
  const due: string[] = []
  for (const tag of ['ret-a', 'ret-b', 'ret-c', 'ret-d']) {
    const one = await seed(tag)
    await age(one.chat)
    due.push(one.chat)
  }

  const [first, second] = await Promise.all([expire(), expire()])
  const deleted = [...first, ...second].map((row) => row.chat_id)
  expect(new Set(deleted).size, 'no chat is in both answers').toBe(deleted.length)
  for (const chat of due) expect(deleted.filter((id) => id === chat)).toHaveLength(1)
  expect(deleted).not.toContain(written.chat)
  expect(deleted).not.toContain(disputed.chat)
  expect([await stored(written.chat), await stored(disputed.chat)]).toEqual([1, 1])
}, 90_000)

it('[SEC-1239-CALL-DENY] no session and no anonymous client runs the function', async () => {
  const due = await seed('ret-call')
  await age(due.chat)
  for (const [label, client] of [['a side of the chat', visitor.client], ['a staff member', staff.client], ['an anonymous client', run.anonymousClient()]] as const) {
    const refused = await client.rpc('chats_expired_delete', { p_limit: 100 })
    expect(refused.error?.message, label).toBe('permission denied for function chats_expired_delete')
  }
  expect(await stored(due.chat)).toBe(1)
}, 60_000)
