// @vitest-environment node
/**
 * Task 998: staff give or remove the "Verified" mark; each real change is recorded and the person is told once.
 *  - SEC-998-VERIFY-ALLOW: an administrator (on any account) and a moderator with the `users.verify` key (on a non-administrator account) change the mark.
 *  - SEC-998-VERIFY-DENY: a guest, a signed-in agent, a moderator without the key and a moderator on an administrator's account change nothing: no value, no log row, no notification.
 *  - SEC-998-VERIFY-LOGGED: one `user_change_log` row per real change, `changed_by` from the session; a failed log insert keeps the change and is logged with the ids.
 *  - SEC-998-VERIFY-ONCE: a repeat or a concurrent second call changes nothing: one change, one log row, one notification.
 *  - AC4: a verification writes one `agent_verified` notification with the fixed Albanian text and no link; a removal writes none; a failed or thrown notification keeps the change.
 * The permission helpers, requireViewer, createNotification and the action are the real ones; only the database is the in-memory one of adminResults.security.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'
import sqMessages from '../../../../../messages/sq.json'

let db = createFakeDb()
let currentUser: { id: string } | null = null
/** `<table>:insert` pairs whose insert answers this error instead of touching the in-memory table */
const failing = new Map<string, { message: string; code?: string }>()
/** tables whose `from()` throws, as a missing service-role environment does */
const throwing = new Set<string>()
const errorLogs: unknown[][] = []
const revalidated: unknown[][] = []

function adminFrom(table: string) {
  if (throwing.has(table)) throw new Error(`service role unavailable for ${table}`)
  const chain = db.from(table) as Record<string, (...a: unknown[]) => unknown>
  return {
    ...chain,
    insert: (values: unknown) => {
      const fault = failing.get(`${table}:insert`)
      return fault ? Promise.resolve({ data: null, error: fault }) : chain.insert(values)
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => db.client }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (t: string) => adminFrom(t), auth: { admin: {} } }) }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => currentUser }))
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => { revalidated.push(args) },
  revalidateTag: () => undefined,
  updateTag: () => undefined,
  unstable_cache: (fn: unknown) => fn,
}))
vi.mock('@/lib/auth/accountAccess', async (orig) => ({ ...(await orig<typeof import('@/lib/auth/accountAccess')>()), syncAccountAccess: async () => ({ ok: true }) }))
vi.mock('@/modules/listings/actions/applyListingTransition', () => ({ applyListingTransitionByStatus: async () => ({ ok: true }) }))

import { toggleUserVerified } from '../index'

type Row = Record<string, unknown>
const user = (id: string) => db.tables.users.find((u) => u.id === id) as Row
const changeLog = () => db.tables.user_change_log ?? []
const notifications = () => db.tables.notifications ?? []
const userUpdates = () => db.log.filter((e) => e.table === 'users' && e.op === 'update')

/** the key a moderator needs; `role_permissions` is the real table the real `hasPermission` reads */
const MODERATOR_KEY = { role: 'moderator', permission_key: 'users.verify', allowed: true }

function seed({ moderatorKey }: { moderatorKey: boolean }) {
  db = createFakeDb({
    users: [
      { id: 'adm', role: 'admin', user_type: 'private', name: 'Admin', status: 'active' },
      { id: 'adm2', role: 'admin', user_type: 'private', name: 'Second admin', status: 'active', is_verified: false },
      { id: 'mod', role: 'moderator', user_type: 'private', name: 'Moderator', status: 'active' },
      { id: 'agt', role: 'agent', user_type: 'agent', name: 'Signed-in agent', status: 'active', is_verified: false },
      { id: 'tgt', role: 'agent', user_type: 'agent', name: 'Target', status: 'active', is_verified: false },
      { id: 'ver', role: 'agent', user_type: 'agent', name: 'Verified', status: 'active', is_verified: true },
    ],
    role_permissions: moderatorKey ? [MODERATOR_KEY] : [],
    user_change_log: [],
    notifications: [],
  })
}

/** nothing was written: no update of a user, no log row, no notification, and the stored value is the one the test started with */
function expectUntouched(id: string, stored: boolean) {
  expect(user(id).is_verified).toBe(stored)
  expect(userUpdates()).toHaveLength(0)
  expect(changeLog()).toHaveLength(0)
  expect(notifications()).toHaveLength(0)
}

beforeEach(() => {
  seed({ moderatorKey: true })
  currentUser = { id: 'adm' }
  failing.clear()
  throwing.clear()
  errorLogs.length = 0
  revalidated.length = 0
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errorLogs.push(args) })
})

describe('SEC-998-VERIFY-ALLOW', () => {
  it('an administrator verifies an agent and an administrator, and removes the mark again', async () => {
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(user('tgt').is_verified).toBe(true)
    expect(await toggleUserVerified('adm2', true)).toEqual({})
    expect(user('adm2').is_verified).toBe(true)
    expect(await toggleUserVerified('ver', false)).toEqual({})
    expect(user('ver').is_verified).toBe(false)
  })

  it('a moderator with the key verifies and removes the mark on an agent', async () => {
    currentUser = { id: 'mod' }
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(user('tgt').is_verified).toBe(true)
    expect(await toggleUserVerified('ver', false)).toEqual({})
    expect(user('ver').is_verified).toBe(false)
  })
})

describe('SEC-998-VERIFY-DENY', () => {
  it('a guest changes nothing', async () => {
    currentUser = null
    await expect(toggleUserVerified('tgt', true)).rejects.toThrow()
    expectUntouched('tgt', false)
  })

  it('a signed-in agent changes nothing, not even their own account', async () => {
    currentUser = { id: 'agt' }
    await expect(toggleUserVerified('tgt', true)).rejects.toThrow()
    await expect(toggleUserVerified('agt', true)).rejects.toThrow()
    expectUntouched('tgt', false)
    expectUntouched('agt', false)
  })

  it('a moderator without the key changes nothing', async () => {
    seed({ moderatorKey: false })
    currentUser = { id: 'mod' }
    await expect(toggleUserVerified('tgt', true)).rejects.toThrow()
    expectUntouched('tgt', false)
  })

  it('a moderator with the key is refused on an administrator’s account', async () => {
    currentUser = { id: 'mod' }
    expect(await toggleUserVerified('adm2', true)).toEqual({ error: 'forbidden' })
    expectUntouched('adm2', false)
  })

  it.each([['the string "true"', 'true'], ['the number 1', 1], ['an object', { is_verified: true }], ['null', null]])('%s is not a boolean: validation, nothing written', async (_name, value) => {
    expect(await toggleUserVerified('tgt', value as unknown as boolean)).toEqual({ error: 'validation' })
    expectUntouched('tgt', false)
  })

  it('the action takes no text: a caller cannot choose the notification', () => {
    expect(toggleUserVerified.length).toBe(2)
  })
})

describe('SEC-998-VERIFY-LOGGED', () => {
  it('a verification writes one change-log row with the session’s user as the actor', async () => {
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(changeLog()).toHaveLength(1)
    expect(changeLog()[0]).toMatchObject({ user_id: 'tgt', changed_by: 'adm', field_name: 'is_verified', old_value: 'false', new_value: 'true' })
  })

  it('a removal writes the reverse row', async () => {
    expect(await toggleUserVerified('ver', false)).toEqual({})
    expect(changeLog()).toHaveLength(1)
    expect(changeLog()[0]).toMatchObject({ user_id: 'ver', changed_by: 'adm', field_name: 'is_verified', old_value: 'true', new_value: 'false' })
  })

  it('the actor is the moderator who made the change', async () => {
    currentUser = { id: 'mod' }
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(changeLog()[0]).toMatchObject({ user_id: 'tgt', changed_by: 'mod' })
  })

  it('a failing log insert keeps the change, answers {} and is logged with the ids', async () => {
    failing.set('user_change_log:insert', { message: 'permission denied for table user_change_log', code: '42501' })
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(user('tgt').is_verified).toBe(true)
    expect(changeLog()).toHaveLength(0)
    const logs = errorLogs.filter((a) => /user_change_log insert failed/.test(String(a[0])))
    expect(logs).toHaveLength(1)
    expect(logs[0][1]).toMatchObject({ userId: 'tgt', changedBy: 'adm', code: '42501' })
    expect(JSON.stringify(logs)).not.toContain('permission denied for table')
  })
})

describe('SEC-998-VERIFY-ONCE', () => {
  it('two sequential verifications of one account give one change, one log row and one notification', async () => {
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(user('tgt').is_verified).toBe(true)
    expect(changeLog()).toHaveLength(1)
    expect(notifications()).toHaveLength(1)
  })

  it('two concurrent verifications of one account give one change, one log row and one notification', async () => {
    const answers = await Promise.all([toggleUserVerified('tgt', true), toggleUserVerified('tgt', true)])
    expect(answers).toEqual([{}, {}])
    expect(user('tgt').is_verified).toBe(true)
    expect(changeLog()).toHaveLength(1)
    expect(notifications()).toHaveLength(1)
  })

  it('removing a mark that is not there changes nothing and writes nothing', async () => {
    expect(await toggleUserVerified('tgt', false)).toEqual({})
    expect(user('tgt').is_verified).toBe(false)
    expect(changeLog()).toHaveLength(0)
    expect(notifications()).toHaveLength(0)
  })

  it('the update matches the opposite stored value (the filter is what makes the second call a no-op)', async () => {
    await toggleUserVerified('tgt', true)
    const update = userUpdates()[0]
    expect(update.filters).toContainEqual(['is_verified', 'eq', false])
    expect(update.filters).toContainEqual(['id', 'eq', 'tgt'])
  })

  it('the action revalidates exactly the users page, never the deleted badges page', async () => {
    await toggleUserVerified('tgt', true)
    await toggleUserVerified('tgt', true)
    await toggleUserVerified('ver', false)
    expect(new Set(revalidated.map((a) => a[0]))).toEqual(new Set(['/[locale]/admin/users']))
  })
})

describe('Task 998 AC4: the person is told once, a removal tells nobody', () => {
  it('a verification writes one agent_verified notification with the fixed Albanian text and no link', async () => {
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(notifications()).toHaveLength(1)
    expect(notifications()[0]).toMatchObject({
      user_id: 'tgt',
      type: 'agent_verified',
      template_id: 'agent_verified',
      template_params: {},
      link: null,
      title: sqMessages.notifications.agent_verified_title,
      body: sqMessages.notifications.agent_verified_body,
    })
    expect(String(notifications()[0].title).length).toBeGreaterThan(5)
    expect(String(notifications()[0].body).length).toBeGreaterThan(5)
  })

  it('a removal writes no notification', async () => {
    expect(await toggleUserVerified('ver', false)).toEqual({})
    expect(notifications()).toHaveLength(0)
  })

  it('a failing notification insert keeps the change and the log row, answers {} and is logged with the ids', async () => {
    failing.set('notifications:insert', { message: 'permission denied for table notifications', code: '42501' })
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(user('tgt').is_verified).toBe(true)
    expect(changeLog()).toHaveLength(1)
    expect(notifications()).toHaveLength(0)
    expect(errorLogs.some((a) => /notification/i.test(String(a[0])) && JSON.stringify(a[1]).includes('"userId":"tgt"'))).toBe(true)
  })

  it('a notification that throws keeps the change and the log row and answers {}', async () => {
    throwing.add('notifications')
    expect(await toggleUserVerified('tgt', true)).toEqual({})
    expect(user('tgt').is_verified).toBe(true)
    expect(changeLog()).toHaveLength(1)
    expect(errorLogs.some((a) => /notification/i.test(String(a[0])) && JSON.stringify(a[1]).includes('"userId":"tgt"'))).toBe(true)
  })
})
