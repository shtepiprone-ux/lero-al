/**
 * ListingPreviewDialogView (Task 1238 R1-6): in the list of facts, the visibility badge starts at the same left edge as the other values.
 */
import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../messages/en.json'
import type { AdminListing } from '../AdminListingsTable'
import { ListingPreviewDialogView } from '../ListingPreviewDialogView'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin/listings',
  useSearchParams: () => new URLSearchParams(),
}))

// Fixture data.
const LISTING: AdminListing = {
  id: 'lst-1',
  public_id: 1001,
  title: 'Sunny apartment in the centre',
  status: 'active',
  is_premium: false,
  listing_type: 'sale',
  property_type: 'apartment',
  price: 95000,
  currency: 'EUR',
  slug: 'sunny-apartment-1001',
  created_at: '2026-09-20T09:00:00Z',
  expires_at: null,
  owner: { name: 'Arben Krasniqi' },
}

const noop = () => {}

describe('the facts of a listing preview', () => {
  it('[1238-BADGE-START] no box around the visibility badge pushes it to the end of its line', async () => {
    setViewport(1280)
    renderApp(
      <ListingPreviewDialogView
        listing={LISTING}
        typeLabel="Sale · Apartment"
        statusOptions={[{ code: 'active', label: 'Active', labelKey: 'active' }]}
        onStatusChange={noop}
        showDeleteConfirm={false}
        deleting={false}
        onShowDeleteConfirm={noop}
        onDelete={noop}
        onPremium={noop}
        onClose={noop}
      />,
    )
    // the badge of the field that carries the visibility label: the label and its value share one box of the list
    const field = (await screen.findByText(messages.admin.listings.visibility_label)).parentElement!
    const badge = field.querySelector<HTMLElement>('.mantine-Badge-root')!
    const list = badge.closest<HTMLElement>('.mantine-Paper-root')!
    for (let box = badge.parentElement!; box !== list; box = box.parentElement!) {
      expect([box.style.justifyContent, box.style.getPropertyValue('--group-justify')]).not.toContain('flex-end')
    }
  })
})
