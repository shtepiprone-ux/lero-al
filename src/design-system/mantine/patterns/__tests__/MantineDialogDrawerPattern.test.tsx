/**
 * MantineDialogDrawerPattern — the confirmation window: a centred modal from 640px (Task 1269 R3-1).
 */
import React from 'react'
import { describe, it, expect } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { MantineDialogDrawerPattern } from '../MantineDialogDrawerPattern'
import { renderApp, setViewport } from './viewportKit'

describe('MantineDialogDrawerPattern — the close button of the window from 640px', () => {
  // WCAG 2.2 SC 4.1.2: the close button is an icon, so its name says what it does
  it('is named', async () => {
    setViewport(1024)
    renderApp(<MantineDialogDrawerPattern triggerLabel="Remove" title="Remove the listing?" body="It leaves your favourites." confirmLabel="Yes" cancelLabel="No" />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await screen.findByRole('dialog')
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('mantine-Modal-close')
  })
})
