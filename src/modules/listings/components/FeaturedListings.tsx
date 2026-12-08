'use client'

import { useLocale } from 'next-intl'
import { useExchangeRate } from '@/hooks/useExchangeRate'
import { useAuth } from '@/modules/auth/context/AuthContext'
import type { CardListingData } from './ListingCard'
import { FeaturedListingsView } from './FeaturedListingsView'

interface FeaturedListingsProps {
  /** Task 1180: read on the server by the home page (`loadHomeListings`) */
  listings: CardListingData[]
  /** SSR-resolved Set of listing IDs the current user has favorited. Empty Set for guests. */
  favoriteIds?: ReadonlySet<string>
}

export function FeaturedListings({ listings, favoriteIds }: FeaturedListingsProps) {
  const locale = useLocale()
  const { rates } = useExchangeRate()
  const { user } = useAuth()
  const displayCurrency = user?.preferred_currency ?? 'ALL'
  const favSet = favoriteIds ?? new Set<string>()

  return (
    <FeaturedListingsView
      listings={listings}
      loading={false}
      rates={rates}
      displayCurrency={displayCurrency}
      favoriteIds={favSet}
      locale={locale}
    />
  )
}
