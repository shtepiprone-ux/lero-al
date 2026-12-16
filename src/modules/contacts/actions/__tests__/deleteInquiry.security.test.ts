// @vitest-environment node
/**
 * Task 1048 (AC1): `deleteInquiry` deletes a conversation of the Support or Sales page with every reply and every file under its folder of the mail bucket. Only an administrator may.
 *  - SEC-1048-DELETE-DENY: an anonymous visitor, a plain user, an agent, a moderator (with and without `inquiries.manage`), a blocked administrator and a lookup that fails get `forbidden`:
 *    no storage call, no database write, no log line, nothing revalidated;
 *  - SEC-1048-DELETE-ALLOW: an active administrator deletes the folder, then the row (its replies cascade in the database), then the folder once more, and both pages are revalidated after
 *    the row step; the answer is `{}`;
 *  - an id that is not a lower-case UUID string is `validation` before any call; a failed first folder is `delete_failed` and the row stays; a failed row is `delete_failed`; a failed second
 *    folder is `{}` with one error line; no row is `not_found`; only the named row goes; the log line holds the two ids and no content.
 * The real action runs on the in-memory database. The doubles are the storage client, `revalidatePath` and the mail senders. Every value is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

let db = createFakeDb()
let currentUser: { id: string } | null = null

const events: string[] = []
const folderCalls: { id: string; rowPresent: boolean }[] = []
let folderFailsOnCall: number[] = []
const revalidated: [string, string | undefined][] = []

vi.mock('next/headers', () => ({ headers: async () => ({ get: () => null }) }))
vi.mock('next/cache', () => ({
  revalidatePath: (path: string, type?: string) => { events.push('revalidate'); revalidated.push([path, type]) },
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => { if (currentUser && currentUser.id === 'boom') throw new Error('auth down'); return currentUser } }))
vi.mock('@/modules/notifications/lib/emails/contactInquiry', () => ({ sendContactInquiryReply: async () => ({ ok: true }) }))
vi.mock('@/modules/notifications/lib/emails/send', () => ({ getSentMessageId: async () => null }))
vi.mock('@/lib/media/r2', () => ({
  deleteMailFolder: async (id: string) => {
    events.push('folder')
    folderCalls.push({ id, rowPresent: db.tables.contact_inquiries.some((r) => r.id === id) })
    if (folderFailsOnCall.includes(folderCalls.length)) throw new Error(`R2 down for ${id} mail/${id}/file`)
  },
}))

import { checkStaff } from '@/lib/auth/staff'
import { deleteInquiry } from '../index'

const ID = '3f1c2a54-9d0e-4c43-8d7a-0e5b1a6c7d21'
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'

let info: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  db = createFakeDb({
    users: [
      { id: 'adm', role: 'admin', status: 'active' },
      { id: 'adm-blocked', role: 'admin', status: 'blocked', suspended_until: null },
      { id: 'mod', role: 'moderator', status: 'active' },
      { id: 'usr', role: 'user', status: 'active' },
      { id: 'agt', role: 'agent', status: 'active' },
    ],
    contact_inquiries: [
      { id: ID, email: 'ana@example.com', name: 'Ana Hoxha', message: 'Private text of the conversation', topic: 'sales', target_mailbox: 'sales@lero.al', status: 'new', reply_count: 1 },
      { id: OTHER, email: 'beni@example.com', name: 'Beni', message: 'Another conversation', topic: 'sales', target_mailbox: 'sales@lero.al', status: 'new', reply_count: 0 },
    ],
    contact_inquiry_replies: [{ id: 'rep-1', inquiry_id: ID, body: 'a reply' }],
    // a moderator's key is a row of the role, not of the account: the seed holds the key of the status and the reply tools, and the delete still needs an administrator
    role_permissions: [{ role: 'moderator', permission_key: 'inquiries.manage', allowed: true }],
  })
  currentUser = null
  events.length = 0
  folderCalls.length = 0
  folderFailsOnCall = []
  revalidated.length = 0
  info = vi.spyOn(console, 'info').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
  // the same spy is returned in every test: its calls are cleared here, so a test sees only its own lines
  info.mockClear()
  error.mockClear()
})

const writes = () => db.log.filter((l) => l.table !== 'users' && l.op !== 'select')

describe('[SEC-1048-DELETE-DENY] only an active administrator deletes', () => {
  it.each([
    ['an anonymous visitor', null],
    ['a plain user', { id: 'usr' }],
    ['an agent', { id: 'agt' }],
    ['a blocked administrator', { id: 'adm-blocked' }],
    ['a user with no profile row', { id: 'ghost' }],
    ['a session lookup that fails', { id: 'boom' }],
  ])('%s gets forbidden: no storage call, no write, no log, nothing revalidated', async (_label, user) => {
    currentUser = user
    expect(await deleteInquiry(ID)).toEqual({ error: 'forbidden' })
    expect(events).toEqual([])
    expect(writes()).toEqual([])
    expect(db.tables.contact_inquiries).toHaveLength(2)
    expect(db.tables.contact_inquiry_replies).toHaveLength(1)
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  // the one moderator of the seed; each case first proves its own state by the guard of the permission itself, then the delete is refused all the same
  it.each([
    ['a moderator without the key', false],
    ['a moderator with inquiries.manage', true],
  ])('%s gets forbidden: no storage call, no write, no log, nothing revalidated', async (_label, withKey) => {
    if (!withKey) db.tables.role_permissions = []
    currentUser = { id: 'mod' }
    expect((await checkStaff({ permission: 'inquiries.manage' })).ok).toBe(withKey)
    expect(await deleteInquiry(ID)).toEqual({ error: 'forbidden' })
    expect(events).toEqual([])
    expect(writes()).toEqual([])
    expect(db.tables.contact_inquiries).toHaveLength(2)
    expect(db.tables.contact_inquiry_replies).toHaveLength(1)
    expect(info).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('the role is checked before the id: a moderator who sends a bad id is forbidden, not told about the id', async () => {
    currentUser = { id: 'mod' }
    expect(await deleteInquiry('')).toEqual({ error: 'forbidden' })
    expect(await deleteInquiry(undefined as never)).toEqual({ error: 'forbidden' })
  })
})

describe('[SEC-1048-DELETE-ALLOW] an active administrator deletes the conversation', () => {
  beforeEach(() => { currentUser = { id: 'adm' } })

  it('empties the folder, deletes the row, empties the folder once more, then revalidates both pages; the answer is {}', async () => {
    expect(await deleteInquiry(ID)).toEqual({})
    expect(events).toEqual(['folder', 'folder', 'revalidate', 'revalidate'])
    expect(folderCalls).toEqual([{ id: ID, rowPresent: true }, { id: ID, rowPresent: false }])
    expect(revalidated).toEqual([['/[locale]/admin/inquiries/support', 'page'], ['/[locale]/admin/inquiries/sales', 'page']])
    expect(db.tables.contact_inquiries.map((r) => r.id)).toEqual([OTHER])
  })

  it('deletes only the named row: a second conversation stays', async () => {
    await deleteInquiry(ID)
    const deletes = db.log.filter((l) => l.op === 'delete')
    expect(deletes).toHaveLength(1)
    expect(deletes[0]).toMatchObject({ table: 'contact_inquiries', filters: [['id', 'eq', ID]], affected: 1 })
    expect(db.tables.contact_inquiries.find((r) => r.id === OTHER)).toMatchObject({ name: 'Beni' })
    expect(folderCalls.every((c) => c.id === ID)).toBe(true)
  })

  it('writes one log line with the two ids and no content', async () => {
    await deleteInquiry(ID)
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith('[contact-inquiry] conversation deleted', { inquiryId: ID, actorId: 'adm' })
    expect(error).not.toHaveBeenCalled()
  })

  it.each([
    ['an empty id', ''],
    ['an upper-case id', ID.toUpperCase()],
    ['text that is not a UUID', 'q1'],
    ['an id with a path', `${ID}/../${OTHER}`],
    ['an id with spaces around it', ` ${ID} `],
    ['a number', 5],
    ['an object', { id: ID }],
    ['an array of the id', [ID]],
    ['null', null],
    ['nothing', undefined],
  ])('%s is validation: no storage call, no write, nothing revalidated', async (_label, id) => {
    expect(await deleteInquiry(id as never)).toEqual({ error: 'validation' })
    expect(events).toEqual([])
    expect(writes()).toEqual([])
    expect(db.tables.contact_inquiries).toHaveLength(2)
    expect(info).not.toHaveBeenCalled()
  })

  it('a failed first folder is delete_failed, the row and its replies stay, nothing is revalidated, and a second try finishes', async () => {
    folderFailsOnCall = [1]
    expect(await deleteInquiry(ID)).toEqual({ error: 'delete_failed' })
    expect(events).toEqual(['folder'])
    expect(writes()).toEqual([])
    expect(db.tables.contact_inquiries).toHaveLength(2)
    expect(info).not.toHaveBeenCalled()
    expect(await deleteInquiry(ID)).toEqual({})
    expect(db.tables.contact_inquiries.map((r) => r.id)).toEqual([OTHER])
  })

  it('a failed row is delete_failed: the second folder is not emptied and nothing is revalidated', async () => {
    const from = db.client.from
    db.client.from = ((table: string) => {
      const chain = from(table) as Record<string, (...a: unknown[]) => unknown>
      if (table !== 'contact_inquiries') return chain
      const real = chain.delete
      chain.delete = () => { real(); return { eq: () => ({ select: async () => ({ data: null, error: { message: 'row failed for ana@example.com', code: '23503' } }) }) } }
      return chain
    }) as typeof db.client.from
    expect(await deleteInquiry(ID)).toEqual({ error: 'delete_failed' })
    expect(events).toEqual(['folder'])
    expect(db.tables.contact_inquiries).toHaveLength(2)
    expect(info).not.toHaveBeenCalled()
  })

  it('a failed second folder is {}: the row is gone, both pages are revalidated, and one error line holds a step and no content', async () => {
    folderFailsOnCall = [2]
    expect(await deleteInquiry(ID)).toEqual({})
    expect(events).toEqual(['folder', 'folder', 'revalidate', 'revalidate'])
    expect(db.tables.contact_inquiries.map((r) => r.id)).toEqual([OTHER])
    expect(info).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledTimes(1)
    const logged = JSON.stringify(error.mock.calls)
    expect(logged).not.toContain(ID)
    expect(logged).not.toContain('mail/')
    expect(logged).not.toContain('ana@example.com')
    expect(logged).not.toContain('Private text')
  })

  it('no row is not_found: both pages are still revalidated and nothing is logged as deleted', async () => {
    db.tables.contact_inquiries = db.tables.contact_inquiries.filter((r) => r.id !== ID)
    expect(await deleteInquiry(ID)).toEqual({ error: 'not_found' })
    expect(events).toEqual(['folder', 'folder', 'revalidate', 'revalidate'])
    expect(info).not.toHaveBeenCalled()
    expect(db.tables.contact_inquiries.map((r) => r.id)).toEqual([OTHER])
  })

  it('a failed first folder never puts a key, an id or an address into the log', async () => {
    folderFailsOnCall = [1]
    await deleteInquiry(ID)
    const logged = JSON.stringify(error.mock.calls)
    expect(logged).not.toContain(ID)
    expect(logged).not.toContain('mail/')
    expect(logged).not.toContain('ana@example.com')
  })
})
