/**
 * "Save to collection": one way to close at each width (owner, 2026-12-25), and the focus stays in the dialog
 * while a collection is created (WCAG 2.4.3; Task 923 R33). Below 640px the sheet has no X, so "Close" stays in the
 * footer and takes the focus. From 640px the header's X closes and the name field keeps the focus.
 */
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { SaveToCollectionButton } from '../SaveToCollectionButton'

vi.mock('@/modules/auth/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1' } }) }))

vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

vi.mock('@/modules/listings/actions/collectionActions', () => ({
  getCollectionsWithMembership: vi.fn(async () => ({ collections: [], memberIds: [] })),
  // Never settles: the dialog stays in its "creating" state.
  createCollection: vi.fn(() => new Promise(() => {})),
  addToCollection: vi.fn(),
  removeFromCollection: vi.fn(),
}))

async function openAndType() {
  renderApp(<SaveToCollectionButton listingId="listing-1" />)
  fireEvent.click(screen.getByRole('button', { name: 'Save to collection' }))
  const dialog = await screen.findByRole('dialog')
  const input = (await within(dialog).findByPlaceholderText('Collection name...')) as HTMLInputElement
  input.focus()
  fireEvent.change(input, { target: { value: 'Holiday flats' } })
  return { dialog, input }
}

describe('the collection dialog from 640px', () => {
  it('has the header X as its only "Close"', async () => {
    setViewport(1280)
    const { dialog } = await openAndType()

    const close = within(dialog).getAllByRole('button', { name: 'Close' })
    expect(close).toHaveLength(1)
    expect(close[0]!.textContent).toBe('')
  })

  it.each(['the Create button', 'Enter in the name field'])('keeps the focus in the name field while creating, after %s', async (by) => {
    setViewport(1280)
    const { dialog, input } = await openAndType()

    if (by === 'the Create button') {
      const create = within(dialog).getByRole('button', { name: 'Create' })
      create.focus()
      fireEvent.click(create)
    } else {
      fireEvent.keyDown(input, { key: 'Enter' })
    }

    expect(document.activeElement).toBe(input)
    // Read-only, not disabled: a disabled field cannot keep the focus.
    expect(input.readOnly).toBe(true)
    expect(input.disabled).toBe(false)
  })
})

describe('the collection dialog below 640px', () => {
  it('keeps "Close" in the footer, which takes the focus while creating', async () => {
    setViewport(390)
    const { dialog, input } = await openAndType()

    const close = within(dialog).getAllByRole('button', { name: 'Close' })
    expect(close).toHaveLength(1)
    expect(close[0]!.textContent).toBe('Close')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))

    expect(document.activeElement).toBe(close[0])
    expect(input.disabled).toBe(true)
  })
})
