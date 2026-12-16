// @vitest-environment node
/**
 * Security (Task 923 Revision 7, findings S3 / S6; Task 926): company records. Creating, renaming and deleting are for staff with `companies.manage` only
 * (an administrator, or a moderator whose key is on); nobody else, signed in or not, reaches the database. For staff the name is checked and the duplicate lookup
 * asks for ONE name with wildcards escaped.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

let db = createFakeDb()
let currentUser: { id: string } | null = null
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.client }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => currentUser }))
// `vitest.config.ts` replaces `next/cache` with a stub, so a test that counts the calls mocks it (Task 1000)
const revalidatePathCalls: unknown[][] = []
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => { revalidatePathCalls.push(args) } }))
const likePatterns: string[] = []

import { createCompanyAction, deleteCompanyAction, updateCompanyAction } from '../actions'

beforeEach(() => {
  db = createFakeDb({
    companies: [{ id: 'c1', name: 'Nova Real Estate' }],
    // active accounts, and the key a moderator needs (Task 923 R44, R71 (k), R75): `checkStaff()` reads the actor's own row and the key at each check
    users: [{ id: 'adm', role: 'admin', status: 'active' }, { id: 'mod', role: 'moderator', status: 'active' }, { id: 'usr', role: 'user', status: 'active' }, { id: 'agt', role: 'agent', status: 'active' }],
    role_permissions: [{ role: 'moderator', permission_key: 'companies.manage', allowed: true }],
  })
  currentUser = null
  likePatterns.length = 0
  revalidatePathCalls.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // the fake has no ilike: a case-insensitive exact-ish lookup that records the pattern it was given
  const real = db.client.from
  db.client.from = ((t: string) => {
    const chain = real(t) as Record<string, unknown>
    if (t === 'companies') {
      let pattern: string | null = null
      chain.ilike = (_c: string, p: string) => { pattern = p; likePatterns.push(p); return chain }
      const run = chain.limit as (n: number) => unknown
      chain.limit = (n: number) => {
        if (pattern === null) return run(n)
        const wanted = pattern.replace(/\\([%_\\])/g, '$1').toLowerCase()
        const rows = db.tables.companies.filter((c) => /[%_]/.test(pattern!.replace(/\\[%_\\]/g, '')) ? false : String(c.name).toLowerCase() === wanted)
        return Promise.resolve({ data: rows, error: null })
      }
    }
    return chain
  }) as never
})

describe('createCompanyAction (staff)', () => {
  beforeEach(() => { currentUser = { id: 'adm' } })

  it('creates a new company and returns only its id', async () => {
    const res = await createCompanyAction('  Alba Homes  ')
    expect(res).toEqual({ id: expect.any(String) })
    expect(db.tables.companies.at(-1)?.name).toBe('Alba Homes')
    // Task 1000 AC2: the number under the heading follows the new row, so the companies page asks for one new render
    expect(revalidatePathCalls).toEqual([['/[locale]/admin/companies', 'page']])
  })

  it('an existing name (any case, any spacing around) returns that company as a duplicate and asks for no new render', async () => {
    for (const name of ['Nova Real Estate', 'nova real estate', '  NOVA REAL ESTATE  ']) {
      const res = await createCompanyAction(name)
      expect(res).toEqual({ id: 'c1', duplicate: true })
    }
    expect(db.tables.companies).toHaveLength(1)
    expect(revalidatePathCalls).toEqual([])
  })

  it('wildcards in the name are escaped before they reach the lookup, so "%" does not match every company', async () => {
    const res = await createCompanyAction('%%')
    expect(res.duplicate).toBeUndefined()
    expect(likePatterns[0]).toBe('\\%\\%')
    const underscore = await createCompanyAction('N_va Real Estate')
    expect(underscore.duplicate).toBeUndefined()
  })

  it.each([[''], [' '], ['a'], [undefined], [null], [5], [{}], [['Nova']]])('refuses the name %j', async (name) => {
    expect(await createCompanyAction(name as never)).toEqual({ error: 'company_name_too_short' })
    expect(db.tables.companies).toHaveLength(1)
    expect(revalidatePathCalls).toEqual([])
  })

  it('refuses a name over 120 characters and accepts exactly 120', async () => {
    expect(await createCompanyAction('x'.repeat(121))).toEqual({ error: 'company_name_too_long' })
    expect(revalidatePathCalls).toEqual([])
    expect((await createCompanyAction('y'.repeat(120))).id).toBeDefined()
  })

  it('a race (unique violation) returns the company that won', async () => {
    const real = db.client.from
    let inserted = false
    db.client.from = ((t: string) => {
      const c = real(t) as Record<string, unknown>
      if (t === 'companies' && !inserted) {
        c.insert = () => { inserted = true; db.tables.companies.push({ id: 'winner', name: 'Race Co' }); return { select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'dup' } }) }) } }
      }
      return c
    }) as never
    const res = await createCompanyAction('Race Co')
    expect(res).toEqual({ id: 'winner', duplicate: true })
    expect(revalidatePathCalls).toEqual([])
  })

  it('another database error is "save_failed"', async () => {
    const real = db.client.from
    db.client.from = ((t: string) => {
      const c = real(t) as Record<string, unknown>
      if (t === 'companies') c.insert = () => ({ select: () => ({ single: async () => ({ data: null, error: { code: 'XX', message: 'boom' } }) }) })
      return c
    }) as never
    expect(await createCompanyAction('Brand New Co')).toEqual({ error: 'save_failed' })
    expect(revalidatePathCalls).toEqual([])
  })
})

// Task 926: creating a company is a staff action. The cases call the action directly, not through a form (Authorization Regression Testing).
const companyInserts = () => db.log.filter((l) => l.table === 'companies' && l.op === 'insert')

describe('[SEC-926-CREATE-DENY] createCompanyAction refuses everyone without companies.manage and inserts nothing', () => {
  it('an anonymous caller is "unauthorized"', async () => {
    currentUser = null
    expect(await createCompanyAction('Alba Homes')).toEqual({ error: 'unauthorized' })
    expect(companyInserts()).toEqual([])
    expect(db.tables.companies).toHaveLength(1)
    expect(revalidatePathCalls).toEqual([])
  })

  it.each([['a signed-in agent', 'agt'], ['an ordinary user', 'usr']])('%s is "forbidden"', async (_l, id) => {
    currentUser = { id }
    expect(await createCompanyAction('Alba Homes')).toEqual({ error: 'forbidden' })
    expect(companyInserts()).toEqual([])
    expect(db.tables.companies).toHaveLength(1)
    expect(revalidatePathCalls).toEqual([])
  })

  it('a session whose profile row is missing is "unauthorized" (a zombie session is a guest)', async () => {
    currentUser = { id: 'ghost' }
    expect(await createCompanyAction('Alba Homes')).toEqual({ error: 'unauthorized' })
    expect(companyInserts()).toEqual([])
    expect(db.tables.companies).toHaveLength(1)
    expect(revalidatePathCalls).toEqual([])
  })

  it('a moderator whose companies.manage key is off is "forbidden"', async () => {
    db.tables.role_permissions = [{ role: 'moderator', permission_key: 'companies.manage', allowed: false }]
    currentUser = { id: 'mod' }
    expect(await createCompanyAction('Alba Homes')).toEqual({ error: 'forbidden' })
    expect(companyInserts()).toEqual([])
    expect(db.tables.companies).toHaveLength(1)
    expect(revalidatePathCalls).toEqual([])
  })

  it('a refused caller learns nothing about an existing company: a duplicate name gets the same refusal, not the company id', async () => {
    currentUser = { id: 'usr' }
    expect(await createCompanyAction('Nova Real Estate')).toEqual({ error: 'forbidden' })
    currentUser = null
    expect(await createCompanyAction('nova real estate')).toEqual({ error: 'unauthorized' })
    expect(db.log.filter((l) => l.table === 'companies')).toEqual([])
    expect(revalidatePathCalls).toEqual([])
  })
})

describe('[SEC-926-CREATE-ALLOW] createCompanyAction inserts for staff with companies.manage', () => {
  it.each([['an administrator', 'adm'], ['a moderator with companies.manage', 'mod']])('%s creates the row, with no logoGrant key', async (_l, id) => {
    currentUser = { id }
    const res = await createCompanyAction('  Alba Homes  ')
    expect(res.id).toBeDefined()
    expect(res).not.toHaveProperty('logoGrant')
    expect(companyInserts()).toHaveLength(1)
    expect(db.tables.companies.at(-1)?.name).toBe('Alba Homes')
    expect(revalidatePathCalls).toEqual([['/[locale]/admin/companies', 'page']])
  })
})

describe('rename and delete: staff only', () => {
  const calls: [string, () => Promise<{ error?: string }>][] = [
    ['updateCompanyAction', () => updateCompanyAction('c1', 'Renamed Co')],
    ['deleteCompanyAction', () => deleteCompanyAction('c1')],
  ]

  it.each(calls)('%s is refused for an anonymous caller', async (_n, call) => {
    expect(await call()).toEqual({ error: 'unauthorized' })
    expect(db.tables.companies).toEqual([{ id: 'c1', name: 'Nova Real Estate' }])
    expect(revalidatePathCalls).toEqual([])
  })

  // a session whose profile row is missing is a guest for `requireViewer()` (a "zombie" session), so it gets the guest's answer
  describe.each([['a plain user', 'usr', 'forbidden'], ['an agent', 'agt', 'forbidden'], ['a person with no profile', 'ghost', 'unauthorized']])('%s', (_l, id, error) => {
    beforeEach(() => { currentUser = { id } })
    it.each(calls)('%s is refused and nothing changes', async (_n, call) => {
      expect(await call()).toEqual({ error })
      expect(db.tables.companies).toEqual([{ id: 'c1', name: 'Nova Real Estate' }])
      expect(revalidatePathCalls).toEqual([])
    })
  })

  describe.each([['an admin', 'adm'], ['a moderator', 'mod']])('%s', (_l, id) => {
    beforeEach(() => { currentUser = { id } })

    it('renames, trimmed', async () => {
      expect(await updateCompanyAction('c1', '  Renamed Co ')).toEqual({})
      expect(db.tables.companies[0].name).toBe('Renamed Co')
    })

    it.each([[''], ['a'], ['x'.repeat(121)]])('refuses the name %j', async (name) => {
      expect((await updateCompanyAction('c1', name)).error).toMatch(/company_name_too_/)
      expect(db.tables.companies[0].name).toBe('Nova Real Estate')
    })

    it('deletes only the named company', async () => {
      db.tables.companies.push({ id: 'c2', name: 'Other' })
      expect(await deleteCompanyAction('c1')).toEqual({})
      expect(db.tables.companies.map((c) => c.id)).toEqual(['c2'])
      // Task 1000 AC2: the number under the heading follows the delete
      expect(revalidatePathCalls).toEqual([['/[locale]/admin/companies', 'page']])
    })

    it('a failed delete is "delete_failed" and asks for no new render', async () => {
      const real = db.client.from
      db.client.from = ((t: string) => {
        const c = real(t) as Record<string, unknown>
        if (t === 'companies') c.delete = () => ({ eq: async () => ({ data: null, error: { code: 'XX', message: 'boom' } }) })
        return c
      }) as never
      expect(await deleteCompanyAction('c1')).toEqual({ error: 'delete_failed' })
      expect(revalidatePathCalls).toEqual([])
    })
  })
})
