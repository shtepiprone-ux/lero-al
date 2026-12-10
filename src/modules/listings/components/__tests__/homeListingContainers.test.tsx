/**
 * Task 1180 AC5: the home page's two rails render the listings the page gives them and read nothing themselves. `FeaturedListings` and `LatestListings` mount under a
 * REAL `NextIntlClientProvider` and `MantineProvider` with the REAL Views and `ListingCard`; the browser Supabase client is a double that throws and counts its calls, so a
 * container that still fetched on mount would be seen. The exchange rate and the session are doubles (unchanged by the task). Every value is a synthetic placeholder.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { ReactNode } from 'react'
import { theme } from '@/design-system/mantine/theme'
import type { CardListingData } from '../ListingCard'

const h = vi.hoisted(() => ({ browserClientCalls: 0 }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => { h.browserClientCalls++; throw new Error('the home rails must not read the database from the browser') },
}))
vi.mock('@/hooks/useExchangeRate', () => ({ useExchangeRate: () => ({ rates: null, rate: null, loading: false }) }))
vi.mock('@/modules/auth/context/AuthContext', () => ({
  useAuth: () => ({ user: null, status: 'anonymous' as const, loading: false, signOut: () => {}, refreshUser: () => {} }),
}))

import { FeaturedListings } from '../FeaturedListings'
import { LatestListings } from '../LatestListings'

beforeAll(() => {
  class IntersectionObserverStub { observe() {} unobserve() {} disconnect() {} }
  // @ts-expect-error -- test-only global stub, jsdom has no IntersectionObserver
  global.IntersectionObserver = IntersectionObserverStub
  // MantineListingCardTrack watches its rail's size; jsdom has no ResizeObserver
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
})

beforeEach(() => { h.browserClientCalls = 0 })

const messages = JSON.parse(readFileSync(join(process.cwd(), 'messages', 'en.json'), 'utf-8'))
const wrap = (node: ReactNode) => render(
  <MantineProvider theme={theme}>
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">{node}</NextIntlClientProvider>
  </MantineProvider>,
)

const card = (id: string, title: string): CardListingData => ({
  id, public_id: Number(id.slice(-1)), slug: `placeholder-${id}`, title, price: 100000, currency: 'EUR', listing_type: 'sale', property_type: 'apartment',
  is_premium: true, status: 'active', created_at: '2026-01-01T00:00:00.000Z', images: [], location: null,
} as CardListingData)
const listings = [card('l1', 'Placeholder flat one'), card('l2', 'Placeholder flat two')]

describe('the home rails render what they are given (Task 1180 AC5)', () => {
  it('FeaturedListings renders both cards, no skeleton, and never builds the browser client', () => {
    const { container } = wrap(<FeaturedListings listings={listings} favoriteIds={new Set()} />)
    expect(screen.getByText('Placeholder flat one')).toBeInTheDocument()
    expect(screen.getByText('Placeholder flat two')).toBeInTheDocument()
    expect(container.querySelector('.mantine-Skeleton-root')).toBeNull()
    expect(h.browserClientCalls).toBe(0)
  })

  it('LatestListings renders both cards, no skeleton, and never builds the browser client', () => {
    const { container } = wrap(<LatestListings listings={listings} favoriteIds={new Set()} />)
    expect(screen.getByText('Placeholder flat one')).toBeInTheDocument()
    expect(screen.getByText('Placeholder flat two')).toBeInTheDocument()
    expect(container.querySelector('.mantine-Skeleton-root')).toBeNull()
    expect(h.browserClientCalls).toBe(0)
  })
})
