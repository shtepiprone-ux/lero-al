/**
 * Real-boundary controls for Task 949 (owner decisions O949-1 to O949-5, 2026-12-18): a company has a status of its own and outlives the person who created it.
 * The REAL database and REAL Supabase Auth of the approved development project, after the owner applied `supabase/migrations/*_task949.sql`. The service role only
 * PREPARES the rows and reads them back; every read and write that is checked goes through the real session of a person or through a real anonymous client.
 * Synthetic rows only (`zz_synth_<run>` names); the clean-up of the run is verified.
 *  - SEC-949-READ-ALLOW: anon and a stranger read the Active and Verified companies; the creator also reads their own Pending one;
 *  - SEC-949-READ-DENY: anon and a stranger read no Pending, Rejected, Suspended or Archived company; the creator reads none of their own Rejected, Suspended or Archived ones;
 *  - SEC-949-STATUS-WRITE-DENY: a signed-in creator can neither change the status of their company nor insert a company;
 *  - T949-STATUS: the status holds the six values, and a new row with no status is Active.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npx vitest run --config vitest.integration.config.ts src/modules/companies/companyStatus.integration.test.ts
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { escapeLike } from '@/lib/postgrest/escape'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

const STATUSES = ['pending', 'active', 'verified', 'rejected', 'suspended', 'archived'] as const
type Status = (typeof STATUSES)[number]
/** the statuses the public reads (O949-3) */
const LISTED: readonly Status[] = ['active', 'verified']
/** the statuses a creator's own session reads: the listed ones and their own Pending one */
const OF_CREATOR: readonly Status[] = ['pending', 'rejected', 'suspended', 'archived']

let run: Run
let creator: SyntheticUser
let stranger: SyntheticUser
/** the seeded companies by status: the id and the name */
const seeded = new Map<Status, { id: string; name: string }>()

beforeAll(async () => {
  run = createRun()
  creator = await run.makeUser('company-creator', { role: 'agent' })
  stranger = await run.makeUser('company-stranger', { role: 'user' })
  // one company per status: the four that are not listed belong to the creator, the Active and the Verified one to nobody
  for (const status of STATUSES) {
    const name = `${run.RUN} ${status}`
    const inserted = await run.admin.from('companies').insert({ name, status, created_by: OF_CREATOR.includes(status) ? creator.id : null }).select('id').single()
    expect(inserted.error, `${status}: the synthetic company was inserted`).toBeNull()
    seeded.set(status, { id: (inserted.data as { id: string }).id, name })
  }
})

afterAll(async () => {
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

/** the statuses of the run's companies a session reads, through the Data API with that session, sorted */
async function readBy(client: { from: Run['admin']['from'] }, label: string): Promise<string[]> {
  const { data, error } = await client.from('companies').select('id, name, status').like('name', `${escapeLike(run.RUN)}%`)
  expect(error, `${label}: the read answered`).toBeNull()
  const byId = new Map([...seeded.entries()].map(([status, row]) => [row.id, status]))
  return ((data ?? []) as { id: string; status: string }[]).map((row) => {
    expect(byId.get(row.id), `${label}: a row the test did not seed came back`).toBe(row.status)
    return row.status
  }).sort()
}

it('[SEC-949-READ-ALLOW] anon and a stranger read the Active and Verified companies, and the creator also reads their own Pending one', async () => {
  // empty input: the service role counts the seeded rows first, so an empty read below cannot pass for "nothing was seeded"
  const all = await run.admin.from('companies').select('id', { count: 'exact', head: true }).like('name', `${escapeLike(run.RUN)}%`)
  expect(all.error, 'the seeded rows are countable').toBeNull()
  expect(all.count, 'all six seeded companies exist').toBe(6)

  expect(await readBy(run.anonymousClient(), 'anon'), 'anon reads exactly the Active and Verified companies').toEqual([...LISTED].sort())
  expect(await readBy(stranger.client, 'a stranger'), 'a stranger reads exactly the Active and Verified companies').toEqual([...LISTED].sort())
  expect(await readBy(creator.client, 'the creator'), 'the creator reads the listed ones and their own Pending one').toEqual([...LISTED, 'pending'].sort())

  const pending = seeded.get('pending')!
  const own = await creator.client.from('companies').select('id').eq('id', pending.id).maybeSingle()
  expect(own.error, 'the creator reads their Pending company by its id').toBeNull()
  expect(own.data, 'the creator gets the row').toEqual({ id: pending.id })
})

it('[SEC-949-READ-DENY] anon and a stranger read no Pending, Rejected, Suspended or Archived company, and the creator reads none of their own Rejected, Suspended or Archived ones', async () => {
  for (const [label, client] of [['anon', run.anonymousClient()], ['a stranger', stranger.client]] as const) {
    for (const status of OF_CREATOR) {
      const row = await client.from('companies').select('id').eq('id', seeded.get(status)!.id).maybeSingle()
      expect(row.error, `${label}: the read by id of the ${status} company answered`).toBeNull()
      expect(row.data, `${label}: the ${status} company is not readable`).toBeNull()
    }
  }
  for (const status of ['rejected', 'suspended', 'archived'] as const) {
    const row = await creator.client.from('companies').select('id').eq('id', seeded.get(status)!.id).maybeSingle()
    expect(row.error, `the creator: the read by id of their ${status} company answered`).toBeNull()
    expect(row.data, `the creator: their own ${status} company is not readable`).toBeNull()
  }
})

it('[SEC-949-STATUS-WRITE-DENY] a signed-in creator cannot change the status of their company and cannot insert a company', async () => {
  const pending = seeded.get('pending')!
  const update = await creator.client.from('companies').update({ status: 'active' }).eq('id', pending.id)
  expect(update.error?.code, 'the update of the status is refused by the grant').toBe('42501')

  const name = `${run.RUN} self-made`
  const insert = await creator.client.from('companies').insert({ name, status: 'active', created_by: creator.id })
  expect(insert.error?.code, 'the insert is refused by the grant').toBe('42501')

  const after = await run.admin.from('companies').select('status').eq('id', pending.id).single()
  expect(after.error, 'the service role reads the row').toBeNull()
  expect(after.data, 'the status is unchanged').toEqual({ status: 'pending' })
  const made = await run.admin.from('companies').select('id', { count: 'exact', head: true }).eq('name', name)
  expect(made.error, 'the service role counts the refused insert').toBeNull()
  expect(made.count, 'no company was inserted').toBe(0)
})

it('[T949-STATUS] a new company is Active, and the status holds only the six values', async () => {
  const name = `${run.RUN} default`
  const inserted = await run.admin.from('companies').insert({ name }).select('status').single()
  expect(inserted.error, 'an insert with no status answered').toBeNull()
  expect(inserted.data, 'a row with no status is Active').toEqual({ status: 'active' })

  const refused = await run.admin.from('companies').insert({ name: `${run.RUN} open`, status: 'open' })
  expect(refused.error?.code, 'a status outside the six values breaks the check constraint').toBe('23514')
})
