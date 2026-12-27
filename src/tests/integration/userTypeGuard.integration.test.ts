/**
 * Real-boundary control for the `user_type` guard (Task 994 AC4): a session can no longer write `users.user_type`; the account type changes only through the server action
 * `upgradeToAgent` (service role) or through staff. REAL Supabase Auth and the REAL database of the approved development project, with the REAL session of a synthetic person.
 * Synthetic users only, verified clean-up.
 *  - SEC-994-USERTYPE-DENY: a session update that changes its own `user_type`, to each of the three values, is refused with 42501, and the stored type stays;
 *  - SEC-994-USERTYPE-ALLOW: a session update of its own `name` is saved (the guard narrows one column, not the row);
 *  - SEC-994-USERTYPE-SERVICE: the service role still writes `user_type` (the action `upgradeToAgent` and the admin panel rely on it).
 * Needs `supabase/migrations/20261219151139_task994.sql` applied by the owner: before it, the DENY case FAILS (the live guard does not name `user_type`).
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/tests/integration/userTypeGuard.integration.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

let run: Run
let person: SyntheticUser

beforeAll(async () => {
  run = createRun()
  person = await run.makeUser('usertype-person', { role: 'user' })
})
afterAll(async () => {
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

const storedType = async () => {
  const row = await run.admin.from('users').select('user_type').eq('id', person.id).single()
  expect(row.error, 'the profile row is readable by the service role').toBeNull()
  return row.data?.user_type as string
}

describe('guard_users_protected_columns: user_type', () => {
  it('[SEC-994-USERTYPE-DENY] a session cannot write its own user_type', async () => {
    // the service role stores the first type, so that each write of the session is a change; the guard accepts the same value over itself
    for (const [stored, value] of [['agent', 'private'], ['private', 'agent'], ['private', 'developer']]) {
      const set = await run.admin.from('users').update({ user_type: stored }).eq('id', person.id)
      expect(set.error, `the service role stores user_type ${stored}`).toBeNull()
      const refused = await person.client.from('users').update({ user_type: value }).eq('id', person.id).select('id')
      expect(refused.error?.code, `user_type ${stored} to ${value}: refused with 42501 by the guard (error message: ${refused.error?.message})`).toBe('42501')
      expect(await storedType(), `the stored type is still ${stored}`).toBe(stored)
    }
  })

  it('[SEC-994-USERTYPE-ALLOW] a session still saves its own name', async () => {
    const saved = await person.client.from('users').update({ name: `${run.RUN} renamed` }).eq('id', person.id).select('name')
    expect(saved.error, 'the update of a column outside the guard is accepted').toBeNull()
    expect(saved.data?.[0]?.name).toBe(`${run.RUN} renamed`)
  })

  it('[SEC-994-USERTYPE-SERVICE] the service role still writes user_type', async () => {
    const written = await run.admin.from('users').update({ user_type: 'agent' }).eq('id', person.id)
    expect(written.error, 'the service role is trusted by the guard').toBeNull()
    expect(await storedType()).toBe('agent')
  })
})
