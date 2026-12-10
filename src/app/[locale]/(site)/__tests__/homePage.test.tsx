/**
 * Task 1180 Revision 1 (O1180-2, R1, AC8): `HomePage` reads the two card rails' lists on the server with the session client it builds and hands each list to its own
 * rail, next to the favourites. `HomePage()` is awaited and its element tree is rendered; `FeaturedListings`, `LatestListings`, `PopularLocations` and
 * `HeroSearchClient` are stubs that record the props they receive, and the data loaders and the session client are doubles. Every value is a synthetic placeholder.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'

const h = vi.hoisted(() => ({
  sessionClient: { name: 'session client of the request' },
  favoriteIds: new Set<string>(['placeholder-favourite-1']),
  featured: [{ id: 'placeholder-featured-1' }] as unknown[],
  latest: [{ id: 'placeholder-latest-1' }] as unknown[],
  featuredProps: [] as Array<{ listings: unknown; favoriteIds: unknown }>,
  latestProps: [] as Array<{ listings: unknown; favoriteIds: unknown }>,
}))

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
  getLocale: async () => 'en',
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => h.sessionClient) }))
vi.mock('@/modules/listings/lib/loadUserFavoriteListingIds', () => ({ loadUserFavoriteListingIds: vi.fn(async () => h.favoriteIds) }))
vi.mock('@/modules/listings/lib/homeListings', () => ({ loadHomeListings: vi.fn(async () => ({ featured: h.featured, latest: h.latest })) }))
vi.mock('@/modules/listings/components/FeaturedListings', () => ({
  FeaturedListings: (props: { listings: unknown; favoriteIds: unknown }) => { h.featuredProps.push(props); return null },
}))
vi.mock('@/modules/listings/components/LatestListings', () => ({
  LatestListings: (props: { listings: unknown; favoriteIds: unknown }) => { h.latestProps.push(props); return null },
}))
vi.mock('@/modules/locations/components/PopularLocations', () => ({ PopularLocations: () => null }))
vi.mock('@/components/shared/HeroSearchClient', () => ({ HeroSearchClient: () => null }))

import HomePage from '../page'
import { createClient } from '@/lib/supabase/server'
import { loadHomeListings } from '@/modules/listings/lib/homeListings'

async function renderHomePage() {
  const page = await HomePage()
  return render(
    <MantineProvider theme={theme}>
      <NextIntlClientProvider locale="en" messages={{}} timeZone="UTC">{page}</NextIntlClientProvider>
    </MantineProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  h.featuredProps.length = 0
  h.latestProps.length = 0
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
})

describe('HomePage — the two rails get the lists the server read (Task 1180 Revision 1)', () => {
  it('reads the home lists with the client the page built, once', async () => {
    await renderHomePage()
    expect(createClient).toHaveBeenCalledTimes(1)
    expect(loadHomeListings).toHaveBeenCalledTimes(1)
    expect(vi.mocked(loadHomeListings).mock.calls[0][0]).toBe(h.sessionClient)
  })

  it('hands `featured` to FeaturedListings and `latest` to LatestListings, each with the same favouriteIds', async () => {
    await renderHomePage()
    expect(h.featuredProps).toHaveLength(1)
    expect(h.latestProps).toHaveLength(1)
    expect(h.featuredProps[0].listings).toBe(h.featured)
    expect(h.latestProps[0].listings).toBe(h.latest)
    expect(h.featuredProps[0].listings).not.toBe(h.latest)
    expect(h.latestProps[0].listings).not.toBe(h.featured)
    expect(h.featuredProps[0].favoriteIds).toBe(h.favoriteIds)
    expect(h.latestProps[0].favoriteIds).toBe(h.favoriteIds)
  })
})
