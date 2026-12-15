/**
 * Task 795 (AC5, owner O795-3): one report button per listing page. `ListingDetailView` rendered its own `ListingReportDialog` in the page body AND passed `canReport` on to
 * `ListingContact`, which renders it again in the `reportTrigger` slot of the contact card, so a signed-in non-owner saw two. The body block is gone: the contact card's button
 * (`MantineListingContactPattern`'s `reportTrigger` row) is the page's only one. `ListingReportDialog` is replaced by a marker, so the count is the count of its renders.
 */
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider, createTranslator } from 'next-intl'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import messages from '../../../../../messages/en.json'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { ListingDetailViewBody, type ListingDetailViewBodyProps } from '../ListingDetailView'
import { ListingContact } from '../ListingContact'

vi.mock('@/modules/listings/components/ListingReportDialog', () => ({
  ListingReportDialog: ({ listingId }: { listingId: string }) => <span data-testid="report-marker" data-listing-id={listingId} />,
}))
vi.mock('@/modules/auth/context/AuthContext', () => ({
  useAuth: () => ({ user: null, status: 'unauthenticated', loading: false, signOut: () => {}, refreshUser: () => {} }),
}))
vi.mock('@/lib/auth/authSheet', () => ({ openAuthSheet: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/modules/listings/actions/contactGateway', () => ({ revealListingContact: vi.fn() }))
vi.mock('@/modules/listings/actions/contactEvents', () => ({ trackListingContactEvent: vi.fn() }))
vi.mock('@/modules/listings/actions/favoriteActions', () => ({ addFavorite: vi.fn(), removeFavorite: vi.fn() }))
vi.mock('@/modules/listings/actions/collectionActions', () => ({
  getCollectionsWithMembership: vi.fn(async () => ({ collections: [], memberIds: [] })),
  createCollection: vi.fn(),
  addToCollection: vi.fn(),
  removeFromCollection: vi.fn(),
}))
vi.mock('@/components/auth/CaptchaWidget', () => ({ CaptchaWidget: () => <div data-testid="human-check-double" /> }))
vi.mock('@/modules/listings/components/ListingInquiryDialog', () => ({ ListingInquiryDialog: ({ trigger }: { trigger: React.ReactNode }) => <>{trigger}</> }))

// The contact slot is empty here: every `next/dynamic` import (the contact card, the gallery island, the map) renders nothing, so the page body alone is under test.
vi.mock('next/dynamic', () => ({ default: () => function DynamicStub() { return null } }))
vi.mock('@/components/shared/MapWrapper', () => ({ MapWrapper: () => null }))
vi.mock('@/modules/listings/components/GalleryIsland', () => ({ GalleryIsland: () => null }))
vi.mock('@/modules/listings/components/GalleryStaticFrame', () => ({ GalleryStaticFrame: () => null }))
vi.mock('@/modules/listings/components/ViewTracker', () => ({ ViewTracker: () => null }))
vi.mock('@/modules/listings/components/RecentlyViewedTracker', () => ({ RecentlyViewedTracker: () => null }))
vi.mock('@/modules/listings/components/ListingBackButton', () => ({ ListingBackButton: () => null }))
vi.mock('@/modules/listings/components/ListingsPageFrame', () => ({
  ListingsPageFrame: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}))

beforeAll(() => {
  class IntersectionObserverStub { observe() {} unobserve() {} disconnect() {} }
  // @ts-expect-error -- test-only global stub, jsdom has no IntersectionObserver
  global.IntersectionObserver = IntersectionObserverStub
})
afterEach(cleanup)

const t = createTranslator({ locale: 'en', messages, namespace: 'listing' }) as unknown as ListingDetailViewBodyProps['t']
const tNav = createTranslator({ locale: 'en', messages, namespace: 'nav' }) as unknown as ListingDetailViewBodyProps['tNav']
const tc = createTranslator({ locale: 'en', messages, namespace: 'common' }) as unknown as ListingDetailViewBodyProps['tc']

const LISTING = {
  id: 'listing-1', public_id: 100234, user_id: 'owner-1', location_id: 1, slug: 'shitet-apartament-2-1-tirane', title: 'Apartment 2+1 in Tirana', description: 'A bright apartment.',
  price: 125000, price_old: null, currency: 'EUR', listing_type: 'sale', property_type: 'apartment', market_type: null, condition: null, wall_type: null, heating: null,
  rooms: 3, bedrooms: 2, bathrooms: 1, toilets: 1, area_gross: 85, area_net: 78, floor: 4, total_floors: 8, multi_storey_building: false, land_legal_status: null, land_zoning: null,
  land_development_potential: null, offer_type: null, purchase_conditions: [], year_built: 2022, address: 'Rruga Myslym Shyri', lat: null, lng: null, views_count: 1, is_premium: false,
  premium_until: null, status: 'active', expires_at: '2026-12-31T00:00:00.000Z', created_at: '2026-05-01T00:00:00.000Z', updated_at: '2026-05-01T00:00:00.000Z', search_vector: null,
  location: { id: 1, name_al: 'Tirane', slug: 'tirane', type: 'city' },
} as unknown as ListingDetailViewBodyProps['listing']

const OWNER = {
  id: 'owner-1', name: 'Elira Hoxha', avatar_url: null, user_type: 'private', is_verified: true, company_name: null, deleted_at: null, has_phone: true, has_whatsapp: true,
} as unknown as ListingDetailViewBodyProps['owner']

function renderBody(props: Partial<ListingDetailViewBodyProps> = {}) {
  const merged: ListingDetailViewBodyProps = {
    listing: LISTING, owner: OWNER, sortedImages: [], coverImage: undefined, galleryPreload: null, isNew: false, isPriceReduced: false, features: [], detailAttrs: [],
    displayPrice: 125000, displayCurrencyCode: 'EUR', displayPriceOld: null, originalPriceStr: null, pricePerSqm: null, formattedPrice: '€125,000', relativeTimeStr: '2 days ago',
    listingUrl: 'https://lero.al/en/listings/shitet-apartament-2-1-tirane', locale: 'en', isGuest: false, canReport: true, isInitiallyFavorited: false, listingId: 'listing-1',
    isStaffPreview: false, previewBanner: null, t, tNav, tc, similarListingsSlot: null, recentlyViewedSlot: null,
    ...props,
  }
  return render(
    <MantineProvider theme={theme} env="test">
      <NextIntlClientProvider locale="en" messages={messages as never} timeZone="UTC">
        <ListingDetailViewBody {...merged} />
      </NextIntlClientProvider>
    </MantineProvider>,
  )
}

function renderContact(props: { canReport: boolean; listingId?: string }) {
  setViewport(1024)
  return render(
    <MantineProvider theme={theme} env="test">
      <NextIntlClientProvider locale="en" messages={messages as never} timeZone="UTC">
        <ListingContact
          owner={{ id: 'owner-1', name: 'Ana Hoxha', has_phone: true, has_whatsapp: true, avatar_url: null, user_type: 'user', is_verified: false } as never}
          listingTitle="Flat in Tirana" price={125000} currency="EUR" listingStatus="active"
          inquiryListingId="listing-1" contactListingId="listing-1" {...props}
        />
      </NextIntlClientProvider>
    </MantineProvider>,
  )
}

describe('one report button per listing page', () => {
  it('[AC5] ListingDetailView (canReport true, the contact slot empty) renders no report button of its own', () => {
    setViewport(1024)
    renderBody({ canReport: true, listingId: 'listing-1' })
    expect(screen.queryAllByTestId('report-marker')).toHaveLength(0)
  })

  it('[AC5] ListingContact with canReport and a listingId renders exactly one report button', () => {
    renderContact({ canReport: true, listingId: 'listing-1' })
    const markers = screen.getAllByTestId('report-marker')
    expect(markers).toHaveLength(1)
    expect(markers[0]!.getAttribute('data-listing-id')).toBe('listing-1')
  })

  it('[AC5] ListingContact with canReport false renders none', () => {
    renderContact({ canReport: false, listingId: 'listing-1' })
    expect(screen.queryAllByTestId('report-marker')).toHaveLength(0)
  })

  it('[AC5] ListingContact with canReport but no listingId (a guest) renders none', () => {
    renderContact({ canReport: true })
    expect(screen.queryAllByTestId('report-marker')).toHaveLength(0)
  })

  it('[AC5] empty input: a run that finds no marker in the ListingContact case fails (the lookup throws)', () => {
    renderContact({ canReport: false, listingId: 'listing-1' })
    expect(() => screen.getAllByTestId('report-marker')).toThrow()
  })
})
