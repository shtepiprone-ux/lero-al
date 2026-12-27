/**
 * Real-boundary control for the sign-up trigger `public.handle_new_user` (Task 962 AC2, hardening v8b part 2, owner decision O962-1): the trigger keeps the avatar address of the sign-up
 * metadata only when it lies on the project's Cloudinary or on Google's picture host, and still creates the profile row when it does not. Anyone can send `avatar_url` to Supabase Auth
 * directly (it is not a form field), and the header renders the stored address as an image source. REAL Supabase Auth and the REAL database of the approved development project, synthetic
 * users only, verified clean-up.
 *  - SEC-962-SIGNUP-AVATAR-DENY: a sign-up whose metadata carries an address of another host (or no https address) gets its profile row with `avatar_url` null;
 *  - SEC-962-SIGNUP-AVATAR-ALLOW: a `https://lh3.googleusercontent.com/` address and a Cloudinary address of the project are stored as sent.
 * Needs `supabase/sql_migrations/task962/v8b2.sql` applied by the owner: before it, the DENY case FAILS (the live trigger keeps every https address).
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/tests/integration/signUpTrigger.integration.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRun, type Run } from '@/tests/integration/fixtures'

let run: Run

beforeAll(() => {
  run = createRun()
})
afterAll(async () => {
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

const CLOUDINARY = 'https://res.cloudinary.com/die7okukn/image/upload/v1/zz-synth-signup.png'
const GOOGLE = 'https://lh3.googleusercontent.com/a/zz-synth-signup=s96-c'

/** the avatar address the profile row holds after the sign-up trigger ran */
async function avatarAfterSignUp(tag: string, avatar: unknown): Promise<{ name: string | null; avatar_url: string | null }> {
  const person = await run.makeUser(tag, { role: 'user', metadata: { avatar_url: avatar } })
  const row = await run.admin.from('users').select('name, avatar_url').eq('id', person.id).single()
  expect(row.error, `${tag}: the profile row exists (the sign-up was not refused)`).toBeNull()
  return row.data as { name: string | null; avatar_url: string | null }
}

describe('handle_new_user', () => {
  it('[SEC-962-SIGNUP-AVATAR-DENY] a foreign avatar address in the sign-up metadata is not stored, and the profile is still created', async () => {
    const foreign: [string, unknown][] = [
      ['another host', 'https://example.com/a.png'],
      ['a host that only starts like the Google host', 'https://lh3.googleusercontent.com.evil.example/a.png'],
      ['another Cloudinary cloud', 'https://res.cloudinary.com/another-cloud/image/upload/v1/a.png'],
      ['plain http', 'http://res.cloudinary.com/die7okukn/image/upload/v1/a.png'],
      ['a script address', 'javascript:alert(1)'],
    ]
    for (const [index, [label, address]] of foreign.entries()) {
      const tag = `signup-deny-${index}`
      const row = await avatarAfterSignUp(tag, address)
      expect(row.avatar_url, `${label}: no avatar address is stored`).toBeNull()
      expect(row.name, `${label}: the profile row still holds the sign-up name`).toBe(`${run.RUN} ${tag}`)
    }
  })

  it('[SEC-962-SIGNUP-AVATAR-ALLOW] a Google picture address and an address on the project Cloudinary are stored as sent, and a sign-up with no avatar stores none', async () => {
    expect((await avatarAfterSignUp('signup-allow-google', GOOGLE)).avatar_url, 'the Google picture address').toBe(GOOGLE)
    expect((await avatarAfterSignUp('signup-allow-cloudinary', CLOUDINARY)).avatar_url, 'the Cloudinary address of the project').toBe(CLOUDINARY)
    const none = await run.makeUser('signup-allow-none', { role: 'user' })
    const row = await run.admin.from('users').select('avatar_url').eq('id', none.id).single()
    expect(row.error).toBeNull()
    expect(row.data?.avatar_url, 'no metadata avatar: nothing stored').toBeNull()
  })
})

// Task 994 AC4: the trigger gives an agent sign-up `role = agent` (a constant, never the metadata's own value) and keeps the sign-up city only when it names a region, city or village.
// Needs `supabase/migrations/20261219151139_task994.sql` applied by the owner: before it, an agent sign-up holds `role = user` and the city is never stored.
/** the role, the type and the city the profile row holds after the sign-up trigger ran, for a sign-up that sent `metadata` (and no role option: the trigger decides the role) */
async function rowAfterSignUp(tag: string, metadata: Record<string, unknown>): Promise<{ role: string; user_type: string; location_id: number | null }> {
  const person = await run.makeUser(tag, { metadata })
  const row = await run.admin.from('users').select('role, user_type, location_id').eq('id', person.id).single()
  expect(row.error, `${tag}: the profile row exists (the sign-up was not refused)`).toBeNull()
  return row.data as { role: string; user_type: string; location_id: number | null }
}

describe('handle_new_user (Task 994)', () => {
  it('[SEC-994-SIGNUP-AGENT-ALLOW] an agent sign-up gets role agent and its city; a sign-up with no type gets a plain user', async () => {
    const city = await run.admin.from('locations').select('id').in('type', ['city', 'village', 'region']).limit(1).single()
    expect(city.error, 'a city of the list exists').toBeNull()
    const agent = await rowAfterSignUp('signup-agent', { user_type: 'agent', location_id: String(city.data!.id) })
    expect(agent, 'an agent sign-up').toEqual({ role: 'agent', user_type: 'agent', location_id: city.data!.id })
    const plain = await rowAfterSignUp('signup-plain', {})
    expect(plain, 'a sign-up with no type').toEqual({ role: 'user', user_type: 'private', location_id: null })
  })

  it('[SEC-994-SIGNUP-ROLE-DENY] no metadata key makes an administrator, a moderator or a developer', async () => {
    const tries: [string, Record<string, unknown>][] = [
      ['role admin', { role: 'admin' }],
      ['role moderator', { role: 'moderator', user_type: 'agent' }],
      ['user_type admin', { user_type: 'admin' }],
      ['user_type moderator', { user_type: 'moderator' }],
      ['user_type developer', { user_type: 'developer' }],
      ['an array', { user_type: ['agent'], role: ['admin'] }],
    ]
    for (const [index, [label, metadata]] of tries.entries()) {
      const row = await rowAfterSignUp(`signup-role-deny-${index}`, metadata)
      expect(['user', 'agent'], `${label}: the role is one of the two constants`).toContain(row.role)
      expect(row.role === 'agent', `${label}: an agent only when the metadata says exactly user_type agent`).toBe(metadata.user_type === 'agent')
      expect(row.user_type, `${label}: the type is private or agent, never another value`).toMatch(/^(private|agent)$/)
    }
  })

  it('[SEC-994-SIGNUP-CITY-DENY] a city that is not a number, or names no region, city or village, is not stored, and the profile is still created', async () => {
    const bad: [string, unknown][] = [
      ['text', 'tirana'],
      ['a negative number', '-1'],
      ['a number with a decimal point', '1.5'],
      ['ten digits', '1234567890'],
      ['an id no row has', '999999999'],
      ['a SQL fragment', "1' or '1'='1"],
    ]
    for (const [index, [label, location]] of bad.entries()) {
      const row = await rowAfterSignUp(`signup-city-deny-${index}`, { user_type: 'agent', location_id: location })
      expect(row.location_id, `${label}: no city is stored`).toBeNull()
      expect(row.role, `${label}: the sign-up still succeeds as an agent`).toBe('agent')
    }
    const country = await run.admin.from('locations').select('id').not('type', 'in', '("region","city","village")').limit(1).maybeSingle()
    if (country.data) {
      const row = await rowAfterSignUp('signup-city-deny-other-type', { user_type: 'agent', location_id: String(country.data.id) })
      expect(row.location_id, 'a row that is not a region, city or village: no city is stored').toBeNull()
    }
  })
})
