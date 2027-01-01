/**
 * Task 1272 (owner, 2026-12-31): the places that write a number beside a word hand the message that number, so one reads as one. `countForms.test.ts` holds the
 * texts; this file holds the calls: a call that hands no number renders the key, and a word of its own beside the number stays in the plural.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { ActiveFilterChips } from '@/modules/listings/components/ActiveFilterChips'
import { ListingGallery } from '@/modules/listings/components/ListingGallery'
import { ListingsTab } from '@/modules/cabinet/components/ListingsTab'

const address = vi.hoisted(() => ({ search: '' }))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(address.search),
  usePathname: () => '/en/listings',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('@/hooks/usePropertyTypes', () => ({ usePropertyTypes: () => ({ propertyTypes: [] }) }))
vi.mock('@/modules/listings/actions/deleteListing', () => ({ deleteListingAction: vi.fn() }))
vi.mock('@/modules/cabinet/hooks/useCabinetListingsRealtime', () => ({ useCabinetListingsRealtime: () => {} }))

/** the text of every element, its parts joined as a reader sees them */
const written = (text: string) => (_: string, element: Element | null) =>
  element?.textContent?.replace(/\s+/g, ' ').trim() === text && ![...element.children].some((child) => child.textContent?.replace(/\s+/g, ' ').trim() === text)

beforeEach(() => {
  setViewport(1280)
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => { cleanup(); address.search = '' })

describe('the number reaches the message', () => {
  it('the filter chips: one room, five or more, one and five floors of the building', () => {
    address.search = 'rooms=1,5&floors_total_min=1&floors_total_max=5'
    renderApp(<ActiveFilterChips locations={[]} />)

    for (const chip of ['1 room', '5+ rooms', '≥ 1 building floor', '≤ 5 building floors']) expect(screen.getByText(written(chip)), chip).toBeTruthy()
  })

  it('the gallery of a listing with one photo', () => {
    renderApp(<ListingGallery images={[{ url: 'https://example.com/photo-1.jpg', is_cover: true, order: 0 }]} title="Flat" />)

    expect(screen.getAllByText(written('1 photo')).length).toBeGreaterThan(0)
  })

  it("the cabinet's list: a listing seen once", () => {
    const listing = {
      id: 'l1', slug: 'flat', title: 'Flat', status: 'active', listing_type: 'sale', property_type: 'apartment', price: 100, currency: 'EUR', views_count: 1,
      expires_at: '2099-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z', images: [], is_premium: false,
    }
    renderApp(<ListingsTab listings={[listing] as never} locale="en" initialFilter="ALL" initialPremium={false} userId="u1" now="2026-01-02T00:00:00.000Z" />)

    expect(screen.getByText(written('1 view'))).toBeTruthy()
  })
})
