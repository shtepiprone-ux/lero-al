/**
 * Task 1255 AC3: the CI fixture of the photo gallery (`ClickShieldModalFixture`) shows no dialog at first, its button opens the gallery and the
 * gallery's close button closes it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { ClickShieldModalFixture } from '@/components/ci/ClickShieldModalFixture'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../messages/en.json'

afterEach(() => vi.unstubAllGlobals())

describe('ClickShieldModalFixture', () => {
  it('opens the photo gallery with its button and closes it with the close button', async () => {
    setViewport(1024)
    renderApp(<ClickShieldModalFixture />)
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: messages.listing.all_photos }))
    expect(await screen.findByRole('dialog', { name: messages.listing.all_photos })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: messages.common.close }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
