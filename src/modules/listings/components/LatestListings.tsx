'use client'

import { useExchangeRate } from '@/hooks/useExchangeRate'
import { useAuth } from '@/modules/auth/context/AuthContext'
import type { CardListingData } from './ListingCard'
import { LatestListingsView } from './LatestListingsView'

interface LatestListingsProps {
  /** Task 1180: read on the server by the home page (`loadHomeListings`) */
  listings: CardListingData[]
  /** SSR-resolved Set of listing IDs the current user has favorited. Empty Set for guests. */
  favoriteIds?: ReadonlySet<string>
}

export function LatestListings({ listings, favoriteIds }: LatestListingsProps) {
  const { rates } = useExchangeRate()
  const { user } = useAuth()
  const displayCurrency = user?.preferred_currency ?? 'ALL'
  const favSet = favoriteIds ?? new Set<string>()

  return (
    <LatestListingsView
      listings={listings}
      loading={false}
      rates={rates}
      displayCurrency={displayCurrency}
      favoriteIds={favSet}
    />
  )
}
