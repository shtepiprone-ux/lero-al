/**
 * Real-boundary control for the owner correction of 2026-10-17 ("a guest has no access to the owner's contact card"): the REAL trackListingContactEvent and the REAL
 * requireViewer run against REAL Supabase Auth and the REAL database of the approved development project. The doubles are the cookie-bound client factory (outside a
 * Next request it returns the client holding the REAL session of the chosen person, or an anonymous one) and the request headers. Synthetic rows only, verified clean-up.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

const acting = vi.hoisted(() => ({ client: null as unknown }))
const TEST_IP = vi.hoisted(() => `203.0.113.${1 + Math.floor(Math.random() * 253)}`)       // documentation range (TEST-NET-3): never a real visitor
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => acting.client }))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': TEST_IP }) }))

import { trackListingContactEvent } from './contactEvents'

describe('contact actions against real Auth and database', () => {
  let run: Run
  let owner: SyntheticUser
  let listingId: string

  beforeAll(async () => {
    run = createRun()
    owner = await run.makeUser('listing-owner')
    listingId = (await run.makeListing(owner.id, 'active', 'contact-target')).id
  })
  afterAll(async () => {
    const result = await run.cleanup()
    expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
  })

  const tap = () => trackListingContactEvent({ listingId, channel: 'whatsapp', source: 'listing_detail_contact_card' })
  const eventRows = () => run.admin.from('listing_contact_events').select('id, actor_user_id').eq('listing_id', listingId)

  it('[SEC-CS-INT-DENY] on the real database a guest and a blocked account create no contact event', async () => {
    // a guest: no session at all
    acting.client = run.anonymousClient()
    expect(await tap()).toEqual({ ok: false, reason: 'unauthenticated' })

    // a blocked account whose access token is still valid (it signed in BEFORE it was blocked): refused by the profile status alone
    const blocked = await run.makeUser('blocked-viewer')
    const live = await blocked.client.auth.getUser()
    expect(live.error).toBeNull()                                    // precondition: the session itself is valid, so the refusal below is the status check
    expect((await run.admin.from('users').update({ status: 'blocked', block_reason: 'integration run' }).eq('id', blocked.id)).error).toBeNull()
    acting.client = blocked.client
    expect(await tap()).toEqual({ ok: false, reason: 'unauthenticated' })

    // an inactive account is refused the same way
    const inactive = await run.makeUser('inactive-viewer')
    expect((await run.admin.from('users').update({ status: 'inactive' }).eq('id', inactive.id)).error).toBeNull()
    acting.client = inactive.client
    expect(await tap()).toEqual({ ok: false, reason: 'unauthenticated' })

    const rows = await eventRows()
    expect(rows.error).toBeNull()
    expect(rows.data, 'no contact event row').toEqual([])
  })

  it('[SEC-CS-INT-ALLOW] on the real database a signed-in active person creates exactly one contact event', async () => {
    const viewer = await run.makeUser('active-viewer')
    acting.client = viewer.client

    expect(await tap()).toEqual({ ok: true })

    const rows = await eventRows()
    expect(rows.error).toBeNull()
    expect(rows.data).toEqual([{ id: expect.anything(), actor_user_id: viewer.id }])
  })
})
