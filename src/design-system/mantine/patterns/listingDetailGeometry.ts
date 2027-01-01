/**
 * The geometry of the listing page, read by the detail pattern and the gallery pattern and by the page's loading shell
 * (`ListingDetailLoading`), so the shell cannot drift from the page it stands for (Task 1004; Next.js streaming guide: "Design
 * skeleton fallbacks that **match the dimensions** of the content they represent."). Same no-imports / no-`'use client'`
 * contract as `typography.ts`: a server file may import it.
 */

/**
 * The Grid columns of the detail pattern. Task 886 R20 (owner O83-1 return): 7/5 from the sidebar breakpoint so the contact
 * card is wide enough for its CTAs, widening to the 8/4 split only from xl (1280px).
 */
export function listingDetailColumns(sidebarFrom: 'md' | 'lg') {
  return {
    left: {
      span: sidebarFrom === 'lg' ? { base: 12, lg: 7, xl: 8 } : { base: 12, md: 7, xl: 8 },
      pr: sidebarFrom === 'lg' ? { base: 0, lg: 'lg' } : { base: 0, md: 'lg' },
      mb: sidebarFrom === 'lg' ? { base: 'lg', lg: 0 } : { base: 'lg', md: 0 },
    },
    right: {
      span: sidebarFrom === 'lg' ? { base: 12, lg: 5, xl: 4 } : { base: 12, md: 5, xl: 4 },
    },
  }
}

// The frame height of `GalleryStaticFrame` (`globals.css` `--listing-gallery-h-*`), per theme breakpoint (sm 640px, md 768px).
export const LISTING_GALLERY_FRAME_HEIGHT = {
  base: 'var(--listing-gallery-h-mobile)',
  sm: 'var(--listing-gallery-h-tablet)',
  md: 'var(--listing-gallery-h-desktop)',
}

/** The page's two-column grid draws no space of its own: the columns carry it (Task 609), in the page, its loading state and the Stories */
export const LISTING_DETAIL_GRID = { gap: 0 }

// The `SimpleGrid` column sets of the detail pattern's key-features card and additional-details card.
export const LISTING_FEATURE_COLS = { base: 2, sm: 3, md: 4 }
export const LISTING_AMENITY_COLS = { base: 2, sm: 3 }
