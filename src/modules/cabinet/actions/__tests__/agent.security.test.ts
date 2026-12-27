// @vitest-environment node
/**
 * Task 994 (AC1, AC2): the one-way upgrade to an agent and the link to a listed company, called directly as the browser can call them
 * (the Server Action is a public POST endpoint, so the page's hidden button proves nothing).
 *  - SEC-994-UPGRADE-ALLOW: a signed-in person with role user and user_type private becomes an agent, once, with an optional listed company;
 *  - SEC-994-UPGRADE-DENY: an agent, a developer, a moderator, an administrator, a blocked account and a signed-out caller are refused and nothing is written;
 *  - SEC-994-LINK-DENY: another agent's Pending company, a hidden status, an unknown id and a non-agent are refused and nothing is written.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

let db = createFakeDb()
let currentUser: { id: string; email?: string } | null = null
/** runs just before the `users` update of the call under test (a row changed between the read and the write) */
let beforeUsersUpdate: (() => void) | null = null

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => currentUser }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain = db.from(table) as unknown as Record<string, (...args: unknown[]) => unknown>
      if (table === 'users' && beforeUsersUpdate) {
        const update = chain.update
        chain.update = (values: unknown) => { beforeUsersUpdate?.(); return update(values) }
      }
      return chain
    },
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { setCabinetCompany, upgradeToAgent } from '../agent'

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const C_ACTIVE = UUID(1)
const C_VERIFIED = UUID(2)
const C_PENDING_OWN = UUID(3)
const C_PENDING_OTHER = UUID(4)
const C_REJECTED = UUID(5)
const C_SUSPENDED = UUID(6)
const C_ARCHIVED = UUID(7)
const C_REJECTED_OWN = UUID(8)

const USER = { id: 'user-p', email: 'p@example.com' }

function seed(person: Record<string, unknown> = {}) {
  db = createFakeDb({
    users: [
      { id: 'user-p', role: 'user', user_type: 'private', status: 'active', suspended_until: null, deleted_at: null, company_id: null, ...person },
      { id: 'user-q', role: 'agent', user_type: 'agent', status: 'active', suspended_until: null, deleted_at: null, company_id: null },
    ],
    companies: [
      { id: C_ACTIVE, name: 'Active Co', status: 'active', created_by: 'user-q' },
      { id: C_VERIFIED, name: 'Verified Co', status: 'verified', created_by: null },
      { id: C_PENDING_OWN, name: 'Own Pending Co', status: 'pending', created_by: 'user-p' },
      { id: C_PENDING_OTHER, name: 'Other Pending Co', status: 'pending', created_by: 'user-q' },
      { id: C_REJECTED, name: 'Rejected Co', status: 'rejected', created_by: 'user-q' },
      { id: C_SUSPENDED, name: 'Suspended Co', status: 'suspended', created_by: 'user-q' },
      { id: C_ARCHIVED, name: 'Archived Co', status: 'archived', created_by: 'user-q' },
      { id: C_REJECTED_OWN, name: 'Own Rejected Co', status: 'rejected', created_by: 'user-p' },
    ],
    user_change_log: [],
  })
}

const writes = () => db.log.filter((l) => l.op !== 'select')
const userRow = () => db.tables.users.find((u) => u.id === 'user-p')!

beforeEach(() => {
  seed()
  currentUser = USER
  beforeUsersUpdate = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('upgradeToAgent', () => {
  it('[SEC-994-UPGRADE-ALLOW] a private person becomes an agent at once, with the listed company, and two change-log rows say so', async () => {
    expect(await upgradeToAgent({ companyId: C_ACTIVE })).toEqual({})
    expect(userRow()).toMatchObject({ role: 'agent', user_type: 'agent', company_id: C_ACTIVE })
    const log = db.tables.user_change_log
    expect(log).toHaveLength(2)
    expect(log).toEqual(expect.arrayContaining([
      expect.objectContaining({ user_id: 'user-p', changed_by: 'user-p', field_name: 'role', old_value: 'user', new_value: 'agent' }),
      expect.objectContaining({ user_id: 'user-p', changed_by: 'user-p', field_name: 'user_type', old_value: 'private', new_value: 'agent' }),
    ]))
  })

  it('the company is optional: without one the person is an agent with no company', async () => {
    expect(await upgradeToAgent({})).toEqual({})
    expect(userRow()).toMatchObject({ role: 'agent', user_type: 'agent', company_id: null })
    expect(await (async () => { seed(); return upgradeToAgent({ companyId: null }) })()).toEqual({})
    expect(userRow()).toMatchObject({ role: 'agent', company_id: null })
  })

  it('a Verified company is accepted as well', async () => {
    expect(await upgradeToAgent({ companyId: C_VERIFIED })).toEqual({})
    expect(userRow().company_id).toBe(C_VERIFIED)
  })

  it.each([
    ['another agent\'s Pending company', C_PENDING_OTHER],
    ['the person\'s own Pending company', C_PENDING_OWN],
    ['a Rejected company', C_REJECTED],
    ['a Suspended company', C_SUSPENDED],
    ['an Archived company', C_ARCHIVED],
    ['an unknown id', UUID(99)],
    ['a text that is no id', 'not-a-uuid'],
    ['an empty text', ''],
    ['a number', 12],
    ['an object', { id: C_ACTIVE }],
  ])('refuses %s and writes nothing', async (_label, companyId) => {
    expect(await upgradeToAgent({ companyId } as never)).toEqual({ error: 'invalid_company' })
    expect(writes()).toEqual([])
    expect(userRow()).toMatchObject({ role: 'user', user_type: 'private', company_id: null })
  })

  it('writes only role, user_type and company_id of the caller\'s own row, whatever extra fields the browser sends', async () => {
    const hostile = { companyId: C_ACTIVE, role: 'admin', user_type: 'developer', id: 'user-q', status: 'active', is_verified: true, company_name: 'X', userId: 'user-q' }
    expect(await upgradeToAgent(hostile as never)).toEqual({})
    const update = db.log.find((l) => l.table === 'users' && l.op === 'update')!
    expect(update.values).toEqual({ role: 'agent', user_type: 'agent', company_id: C_ACTIVE })
    expect(update.filters).toEqual(expect.arrayContaining([['id', 'eq', 'user-p'], ['role', 'eq', 'user'], ['user_type', 'eq', 'private']]))
    expect(db.tables.users.find((u) => u.id === 'user-q')).toMatchObject({ role: 'agent', company_id: null })
  })

  it.each([
    ['an agent', { role: 'agent', user_type: 'agent' }],
    ['a developer', { role: 'user', user_type: 'developer' }],
    ['a moderator', { role: 'moderator', user_type: 'private' }],
    ['an administrator', { role: 'admin', user_type: 'private' }],
    ['a blocked account', { status: 'blocked' }],
    ['a deleted account', { deleted_at: '2026-12-01T00:00:00Z' }],
  ])('[SEC-994-UPGRADE-DENY] %s is refused and nothing is written', async (_label, person) => {
    seed(person)
    const answer = await upgradeToAgent({ companyId: C_ACTIVE })
    expect(answer.error).toBeTruthy()
    expect(writes()).toEqual([])
  })

  it('[SEC-994-UPGRADE-DENY] a signed-out caller is refused and nothing is read or written', async () => {
    currentUser = null
    expect(await upgradeToAgent({ companyId: C_ACTIVE })).toEqual({ error: 'unauthenticated' })
    expect(db.log).toEqual([])
  })

  it('a second call answers already_agent and writes nothing more', async () => {
    expect(await upgradeToAgent({})).toEqual({})
    const before = db.log.length
    expect(await upgradeToAgent({ companyId: C_ACTIVE })).toEqual({ error: 'already_agent' })
    expect(db.log.slice(before).filter((l) => l.op !== 'select')).toEqual([])
    expect(db.tables.user_change_log).toHaveLength(2)
  })

  it('a row that changed between the read and the write is not upgraded again: the update filters on role and user_type and answers already_agent', async () => {
    beforeUsersUpdate = () => { Object.assign(userRow(), { role: 'agent', user_type: 'agent' }) }
    expect(await upgradeToAgent({ companyId: C_ACTIVE })).toEqual({ error: 'already_agent' })
    expect(userRow().company_id).toBeNull()
    expect(db.tables.user_change_log).toEqual([])
  })

  it('a database error on the update answers save_failed and writes no change-log row', async () => {
    const failing = db.from
    db.from = ((table: string) => {
      const chain = failing(table) as unknown as Record<string, (...args: unknown[]) => unknown>
      if (table === 'users') {
        const update = chain.update
        chain.update = () => { update({}); return { eq: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: null, error: { message: 'boom', code: 'XX000' } }) }) }) }) } }
      }
      return chain
    }) as typeof db.from
    expect(await upgradeToAgent({})).toEqual({ error: 'save_failed' })
    expect(db.tables.user_change_log).toEqual([])
  })
})

describe('setCabinetCompany', () => {
  beforeEach(() => { seed({ role: 'agent', user_type: 'agent' }) })

  it.each([
    ['an Active company', C_ACTIVE],
    ['a Verified company', C_VERIFIED],
    ['the agent\'s own Pending company', C_PENDING_OWN],
  ])('links %s to the agent', async (_label, companyId) => {
    expect(await setCabinetCompany({ companyId })).toEqual({})
    expect(userRow().company_id).toBe(companyId)
    const update = db.log.find((l) => l.table === 'users' && l.op === 'update')!
    expect(update.values).toEqual({ company_id: companyId })
    expect(update.filters).toEqual(expect.arrayContaining([['id', 'eq', 'user-p']]))
  })

  it('null clears the company', async () => {
    Object.assign(userRow(), { company_id: C_ACTIVE })
    expect(await setCabinetCompany({ companyId: null })).toEqual({})
    expect(userRow().company_id).toBeNull()
  })

  it.each([
    ['another agent\'s Pending company', C_PENDING_OTHER],
    ['a Rejected company of another agent', C_REJECTED],
    ['the agent\'s own Rejected company', C_REJECTED_OWN],
    ['a Suspended company', C_SUSPENDED],
    ['an Archived company', C_ARCHIVED],
    ['an unknown id', UUID(99)],
    ['a text that is no id', 'x'],
    ['a number', 7],
  ])('[SEC-994-LINK-DENY] refuses %s and writes nothing', async (_label, companyId) => {
    expect(await setCabinetCompany({ companyId } as never)).toEqual({ error: 'invalid_company' })
    expect(writes()).toEqual([])
    expect(userRow().company_id).toBeNull()
  })

  it.each([
    ['a private person', { role: 'user', user_type: 'private' }],
    ['a developer', { role: 'user', user_type: 'developer' }],
    ['a moderator', { role: 'moderator', user_type: 'private' }],
    ['an administrator', { role: 'admin', user_type: 'private' }],
    ['a blocked agent', { status: 'blocked' }],
  ])('[SEC-994-LINK-DENY] %s is refused and nothing is written', async (_label, person) => {
    seed({ role: 'agent', user_type: 'agent', ...person })
    expect((await setCabinetCompany({ companyId: C_ACTIVE })).error).toBeTruthy()
    expect(writes()).toEqual([])
  })

  it('[SEC-994-LINK-DENY] a signed-out caller is refused and nothing is read or written', async () => {
    currentUser = null
    expect(await setCabinetCompany({ companyId: C_ACTIVE })).toEqual({ error: 'unauthenticated' })
    expect(db.log).toEqual([])
  })

  it('writes only company_id, whatever extra fields the browser sends', async () => {
    expect(await setCabinetCompany({ companyId: C_ACTIVE, role: 'admin', id: 'user-q' } as never)).toEqual({})
    const update = db.log.find((l) => l.table === 'users' && l.op === 'update')!
    expect(Object.keys(update.values as object)).toEqual(['company_id'])
    expect(db.tables.users.find((u) => u.id === 'user-q')?.company_id).toBeNull()
  })
})
