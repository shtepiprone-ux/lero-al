/**
 * The preview dialog of a recent listing offers one way to close at each width (owner, 2026-12-25):
 * from 640px the header's X; below it the sheet has no X, so the footer holds "Close".
 */
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { AdminDashboardRecentListings } from '../AdminDashboardRecentListings'
import type { RecentListingRow } from '@/modules/admin/dashboard/types'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin',
  useSearchParams: () => new URLSearchParams(),
}))

// Fixture data.
const LISTING: RecentListingRow = {
  id: 'l1',
  slug: 'modern-apartment',
  title: 'Modern apartment',
  status: 'active',
  isPremium: false,
  price: 85000,
  currency: 'EUR',
  createdAt: '2026-07-29T10:00:00.000Z',
  ownerName: 'Test Owner',
}

describe('the recent listing dialog: one way to close at each width', () => {
  it.each([
    [1280, 'header'],
    [390, 'footer'],
  ])('at %ipx the only "Close" is in the %s, and it closes the dialog', async (width) => {
    setViewport(width)
    renderApp(<AdminDashboardRecentListings listings={[LISTING]} locale="en" now="2026-07-30T00:00:00.000Z" emptyText="No listings" />)

    fireEvent.click(screen.getAllByText(LISTING.title)[0]!)
    const dialog = await screen.findByRole('dialog')

    const close = within(dialog).getAllByRole('button', { name: 'Close' })
    expect(close).toHaveLength(1)
    // The footer button carries its word as text; the header's X carries it as a label only.
    expect(close[0]!.textContent).toBe(width < 640 ? 'Close' : '')

    fireEvent.click(close[0]!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // Task 1238 R1-6: in the list of facts the badge starts at the same left edge as the other values
  it('[1238-BADGE-START] no box around the status badge pushes it to the end of its line', async () => {
    setViewport(1280)
    renderApp(<AdminDashboardRecentListings listings={[LISTING]} locale="en" now="2026-07-30T00:00:00.000Z" emptyText="No listings" />)

    fireEvent.click(screen.getAllByText(LISTING.title)[0]!)
    const dialog = await screen.findByRole('dialog')
    const badge = dialog.querySelector<HTMLElement>('.mantine-Paper-root .mantine-Badge-root')!
    const list = badge.closest<HTMLElement>('.mantine-Paper-root')!
    for (let box = badge.parentElement!; box !== list; box = box.parentElement!) {
      expect([box.style.justifyContent, box.style.getPropertyValue('--group-justify')]).not.toContain('flex-end')
    }
  })
})
