// @vitest-environment node
/**
 * Task 980 AC2 (threat T3): the listing page reads the listing owner's profile through `rpc('listing_owner_profile', { p_listing_id })` with the reader's session, and passes the
 * row to the contact card as `owner`. The REAL listing page runs over an in-memory database with doubles for the identity, the settings, the exchange rates, the translations and
 * the views that render the page; the session client records every table it reads and every `rpc` call.
 *  - a signed-in reader: `rpc` is called once with `listing_owner_profile` and the listing's own id, and the row it answers is the card's `owner`;
 *  - no row, or an error: the placeholder owner (`listingPage.tsx`, "ownerRaw ?? {...}"), as before;
 *  - a guest: no `rpc` call and no session client at all;
 *  - the session never reads `public_user_profiles` itself.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: string },
  /** what `rpc(...).maybeSingle()` answers */
  rpcAnswer: { data: null, error: null } as { data: unknown; error: { message: string; code?: string } | null },
  rpcCalls: [] as [string, unknown][],
  sessionClients: 0,
}))

let sessionDb = createFakeDb()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    state.sessionClients += 1
    return {
      from: (t: string) => sessionDb.from(t),
      rpc: (name: string, args: unknown) => {
        state.rpcCalls.push([name, args])
        return { maybeSingle: async () => state.rpcAnswer }
      },
    }
  },
}))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => state.user }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => state.viewer }))
vi.mock('@/modules/admin/lib/settings', () => ({
  getArchivedNoindexDays: async () => 30,
  getSetting: async (_key: string, fallback: string) => fallback,
}))
vi.mock('@/lib/getExchangeRateServer', () => ({ getExchangeRates: async () => null }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
vi.mock('next-intl/server', () => ({ getTranslations: async ({ namespace }: { namespace: string }) => (key: string) => `${namespace}.${key}` }))
vi.mock('@/modules/listings/components/ListingDetailView', () => ({ ListingDetailView: () => null }))
vi.mock('@/modules/listings/components/ListingAccessRestrictedView', () => ({ ListingAccessRestrictedView: () => null }))

import ListingPage from '../page'

const OWNER_ID = 'owner-1'
const READER_ID = 'reader-1'
const LISTING_ID = 'listing-980'
const OWNER_ROW = {
  id: OWNER_ID, name: 'Task 980 Owner', avatar_url: null, user_type: 'agent', is_verified: true, company_name: 'Task 980 Agency', deleted_at: null, has_phone: true, has_whatsapp: false,
}
const PLACEHOLDER = { id: '', name: null, has_phone: false, has_whatsapp: false, avatar_url: null, user_type: 'private', is_verified: false, company_name: null, deleted_at: null }

const listing = (): Row => ({
  id: LISTING_ID, slug: 'slug-980', status: 'active', user_id: OWNER_ID, title: 'Flat 980', price: 1000, currency: 'EUR', description: 'A flat', expires_at: new Date(Date.now() + 864e5).toISOString(),
  updated_at: new Date().toISOString(), created_at: new Date().toISOString(), area_gross: null, listing_type: 'sale', property_type: 'apartment', images: [],
})

const params = { params: Promise.resolve({ locale: 'en', slug: 'slug-980' }) }
type PageElement = { props: { owner: unknown; listing: { id: string } } }
const render = async () => (await ListingPage(params)) as unknown as PageElement

function actAs(who: 'guest' | 'reader') {
  if (who === 'guest') { state.user = null; state.viewer = { ok: false, reason: 'unauthenticated' }; return }
  state.user = { id: READER_ID }
  state.viewer = { ok: true, userId: READER_ID, role: 'user' }
}

beforeEach(() => {
  sessionDb = createFakeDb({ listings: [listing()], users: [{ id: READER_ID, name: 'Reader', preferred_currency: 'EUR' }] })
  state.rpcAnswer = { data: OWNER_ROW, error: null }
  state.rpcCalls = []
  state.sessionClients = 0
  actAs('guest')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('listingOwnerProfile', () => {
  it('[SEC-X-SRV-LISTING-OWNER-PROFILE] a signed-in reader gets the owner through the function, called once with the listing id', async () => {
    actAs('reader')
    const element = await render()
    expect(state.rpcCalls, 'one call, to the function, with the listing\'s own id').toEqual([['listing_owner_profile', { p_listing_id: LISTING_ID }]])
    expect(element.props.listing.id).toBe(LISTING_ID)
    expect(element.props.owner, 'the row of the function reaches the contact card').toEqual(OWNER_ROW)
  })

  it('[SEC-X-SRV-LISTING-OWNER-PROFILE] no row gives the placeholder owner', async () => {
    actAs('reader')
    state.rpcAnswer = { data: null, error: null }
    expect((await render()).props.owner).toEqual(PLACEHOLDER)
  })

  it('[SEC-X-SRV-LISTING-OWNER-PROFILE] an error gives the placeholder owner, never the error', async () => {
    actAs('reader')
    state.rpcAnswer = { data: null, error: { message: 'permission denied for function listing_owner_profile', code: '42501' } }
    expect((await render()).props.owner).toEqual(PLACEHOLDER)
  })

  it('[SEC-X-SRV-LISTING-OWNER-PROFILE] a guest makes no call of the function', async () => {
    actAs('guest')
    const element = await render()
    expect(state.rpcCalls, 'no rpc call').toEqual([])
    expect(element.props.owner, 'a guest gets the placeholder owner').toEqual(PLACEHOLDER)
  })

  it('[SEC-X-SRV-LISTING-OWNER-PROFILE] the session never reads the view public_user_profiles itself', async () => {
    actAs('reader')
    await render()
    expect(sessionDb.log.filter((entry) => entry.table === 'public_user_profiles'), 'no read of the view').toEqual([])
  })
})
