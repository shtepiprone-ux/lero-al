/**
 * Guard smoke — createListing server action (Task 442 / Epic RS Slice 3).
 *
 * Covers registry row "Create listing":
 *   Happy: valid payload → { slug }, status:'pending' inserted.
 *   Failures: validation_failed (schema), unauthenticated, insert error + console.error.
 *
 * Key invariant: inserted row MUST have status:'pending' — never 'active'.
 * A listing inserted as 'active' bypasses moderation.
 *
 * ## Harness reuse
 * Same Vitest + jsdom harness as Slice 2 (Task 441). 'use server' is ignored as a
 * string literal. All DB calls mocked at the module boundary (createClient seam).
 * No Next.js server needed.
 *
 * ## Stubbing seams
 * - @/lib/auth/server  getUser        — auth gate
 * - @/lib/auth/blockCheck getBlockedError — block gate
 * - @/lib/supabase/server createClient — DB: from('listings').insert().select().single()
 * - @/modules/listings/validations    — listingSchema.safeParse (controls valid/invalid branch)
 *
 * Planted-violation proof (see session log for transcript):
 *   Change `status: 'pending'` → `status: 'active'` in the insert call →
 *   expect(mockListingsInsert).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }))
 *   FAILS. Revert → PASS.
 *
 * Command: npx vitest run src/modules/listings/actions/__tests__/createListing.smoke.test.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Module mocks ──────────────────────────────────────────────────────────────

const mockGetUser = vi.fn()
vi.mock('@/lib/auth/server', () => ({
  getUser: (...args: unknown[]) => mockGetUser(...args),
}))

const mockGetBlockedError = vi.fn()
vi.mock('@/lib/auth/blockCheck', () => ({
  getBlockedError: (...args: unknown[]) => mockGetBlockedError(...args),
}))

const mockSafeParse = vi.fn()
vi.mock('@/modules/listings/validations', () => ({
  listingSchema: { safeParse: (...args: unknown[]) => mockSafeParse(...args) },
}))

// DB chain: from('listings').insert({...}).select('id,slug').single()
const mockListingsSingle     = vi.fn()
const mockListingsSelectAfterInsert = vi.fn().mockReturnValue({ single: mockListingsSingle })
const mockListingsInsert     = vi.fn().mockReturnValue({ select: mockListingsSelectAfterInsert })
const mockListingImagesInsert = vi.fn().mockResolvedValue({ error: null })

// The catalogues the action reads before any write (Task 923 R100, R104 (a)): from('property_types' | 'currencies').select(col).eq('is_active', true)
const mockFrom = vi.fn((table: string) => {
  if (table === 'listings')      return { insert: mockListingsInsert }
  if (table === 'listing_images') return { insert: mockListingImagesInsert }
  if (table === 'property_types') return { select: () => ({ eq: () => Promise.resolve({ data: [{ slug: 'apartment' }], error: null }) }) }
  if (table === 'currencies')     return { select: () => ({ eq: () => Promise.resolve({ data: [{ code: 'ALL' }, { code: 'EUR' }], error: null }) }) }
  return {}
})

const mockCreateClient = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: (...args: unknown[]) => mockCreateClient(...args),
}))

// ── Fixtures ──────────────────────────────────────────────────────────────────

const USER_ID  = 'user-create-1'
const PARSED_DATA = {
  title: 'Test apartment Tirana', listing_type: 'sale', property_type: 'apartment',
  price: 95000, currency: 'EUR',
}
// Task 1278: the request carries the id the form made
const PAYLOAD = { ...PARSED_DATA, id: '55555555-5555-4555-8555-555555555555' }

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ id: USER_ID })
  mockGetBlockedError.mockResolvedValue(null)
  mockSafeParse.mockReturnValue({ success: true, data: PARSED_DATA })
  mockListingsSingle.mockResolvedValue({ data: { id: 'listing-new-1', slug: 'test-apartment-tirana-abc123' }, error: null })
  mockCreateClient.mockResolvedValue({ from: mockFrom })
})

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('createListing — smoke tests (Task 442)', () => {
  it('happy path: valid payload → { slug }, status:pending inserted, user_id pinned', async () => {
    const { createListing } = await import('../createListing')
    const result = await createListing({ ...PAYLOAD, images: [] } as unknown as Parameters<typeof createListing>[0])

    expect(result).toEqual({ slug: 'test-apartment-tirana-abc123' })

    // Critical invariant: status MUST be 'pending' — never 'active' (bypasses moderation).
    expect(mockListingsInsert).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', user_id: USER_ID }),
    )
  })

  it('price_old is server-owned: payload price_old 123456 → inserted price_old null (Task 917)', async () => {
    mockSafeParse.mockReturnValue({ success: true, data: { ...PARSED_DATA, price_old: 123456 } })

    const { createListing } = await import('../createListing')
    await createListing({ ...PAYLOAD, price_old: 123456, images: [] } as unknown as Parameters<typeof createListing>[0])

    expect(mockListingsInsert).toHaveBeenCalledWith(expect.objectContaining({ price_old: null }))
  })

  it('validation_failed: schema rejects payload → { error: "validation_failed" }', async () => {
    mockSafeParse.mockReturnValue({ success: false, error: { issues: [] } })

    const { createListing } = await import('../createListing')
    const result = await createListing({ title: '', id: PAYLOAD.id, images: [] } as unknown as Parameters<typeof createListing>[0])

    expect(result).toEqual({ error: 'validation_failed' })
    // DB must NOT be touched on validation failure
    expect(mockListingsInsert).not.toHaveBeenCalled()
  })

  it('unauthenticated: no session → { error: "unauthenticated" }', async () => {
    mockGetUser.mockResolvedValue(null)

    const { createListing } = await import('../createListing')
    const result = await createListing({ ...PAYLOAD, images: [] } as unknown as Parameters<typeof createListing>[0])

    expect(result).toEqual({ error: 'unauthenticated' })
    expect(mockListingsInsert).not.toHaveBeenCalled()
  })

  it('insert error: DB fails → { error: "insert_failed" } + console.error logged (Guard 4)', async () => {
    const dbError = { message: 'constraint violation on listings' }
    mockListingsSingle.mockResolvedValue({ data: null, error: dbError })
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { createListing } = await import('../createListing')
    const result = await createListing({ ...PAYLOAD, images: [] } as unknown as Parameters<typeof createListing>[0])

    // Guard 4: DB failure must surface a typed error — never a silent black hole.
    expect(result).toEqual({ error: 'insert_failed' })
    expect(consoleSpy).toHaveBeenCalledWith(
      'Failed to create listing',
      expect.objectContaining({ error: dbError, userId: USER_ID }),
    )
    consoleSpy.mockRestore()
  })
})
