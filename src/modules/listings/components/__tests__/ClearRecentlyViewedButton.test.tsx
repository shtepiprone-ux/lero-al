/**
 * Task 795 (AC2): the clear-history flow of `main` on Mantine. The trigger opens the canonical delete confirmation (`MantineDeleteConfirmModal`); Cancel closes it without a call;
 * Confirm calls `clearRecentlyViewed` once, then the success toast, the closed dialog and `router.refresh()`; a rejection shows the error toast, keeps the dialog open and does not
 * refresh; both buttons are disabled while the action is pending. The real component tree renders in `MantineProvider` with the project theme; next-intl (keys as text), the toast
 * adapter, the router and the server action are doubles.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast }))
const router = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
const actions = vi.hoisted(() => ({ clearRecentlyViewed: vi.fn() }))
vi.mock('@/modules/listings/actions/recentlyViewedActions', () => actions)

import { ClearRecentlyViewedButton } from '../ClearRecentlyViewedButton'

beforeEach(() => {
  setViewport(1024)
  Element.prototype.scrollIntoView = vi.fn()
  vi.clearAllMocks()
  actions.clearRecentlyViewed.mockResolvedValue(undefined)
})
afterEach(cleanup)

function renderButton() {
  return render(<MantineProvider theme={theme} env="test"><ClearRecentlyViewedButton /></MantineProvider>)
}
const trigger = () => screen.getByRole('button', { name: /recently_viewed_clear$/ })
const dialog = () => screen.queryByRole('dialog')
const inDialog = () => within(screen.getByRole('dialog'))
const cancel = () => inDialog().getByRole('button', { name: 'cancel' })
const confirm = () => inDialog().getByRole('button', { name: /recently_viewed_clear_confirm/ })

async function openConfirm() {
  await act(async () => { fireEvent.click(trigger()) })
}

describe('ClearRecentlyViewedButton', () => {
  it('[AC2] empty input: nothing is open before the click, so the lookup of the confirm throws', () => {
    renderButton()
    expect(() => screen.getByRole('dialog')).toThrow()
    expect(actions.clearRecentlyViewed).not.toHaveBeenCalled()
  })

  it('[AC2] the trigger opens the confirm with its title and message', async () => {
    renderButton()
    await openConfirm()
    expect(inDialog().getByText('recently_viewed_clear_title')).toBeTruthy()
    expect(inDialog().getByText('recently_viewed_clear_body')).toBeTruthy()
    expect(cancel()).toBeEnabled()
    expect(confirm()).toBeEnabled()
    expect(actions.clearRecentlyViewed).not.toHaveBeenCalled()
  })

  it('[AC2] Cancel closes the confirm without a call', async () => {
    renderButton()
    await openConfirm()
    await act(async () => { fireEvent.click(cancel()) })
    await waitFor(() => expect(dialog()).toBeNull())
    expect(actions.clearRecentlyViewed).not.toHaveBeenCalled()
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it('[AC2] Confirm calls clearRecentlyViewed once, then the success toast, the closed dialog and router.refresh()', async () => {
    renderButton()
    await openConfirm()
    await act(async () => { fireEvent.click(confirm()) })
    expect(actions.clearRecentlyViewed).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith('recently_viewed_cleared')
    expect(router.refresh).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('[AC2] a rejection shows the error toast, keeps the confirm open and does not refresh', async () => {
    actions.clearRecentlyViewed.mockRejectedValue(new Error('boom'))
    renderButton()
    await openConfirm()
    await act(async () => { fireEvent.click(confirm()) })
    expect(toast.error).toHaveBeenCalledWith('recently_viewed_clear_error')
    expect(toast.success).not.toHaveBeenCalled()
    expect(router.refresh).not.toHaveBeenCalled()
    expect(dialog()).not.toBeNull()
    // the buttons are usable again after the failure
    expect(cancel()).toBeEnabled()
    expect(confirm()).toBeEnabled()
  })

  it('[AC2] both buttons are disabled while the action is pending', async () => {
    let finish: () => void = () => {}
    actions.clearRecentlyViewed.mockReturnValue(new Promise<void>(resolve => { finish = resolve }))
    renderButton()
    await openConfirm()
    await act(async () => { fireEvent.click(confirm()) })
    expect(cancel()).toBeDisabled()
    expect(confirm()).toBeDisabled()
    expect(confirm().getAttribute('data-loading'), 'the primary shows its loader').not.toBeNull()
    await act(async () => { finish() })
    await waitFor(() => expect(dialog()).toBeNull())
  })
})
