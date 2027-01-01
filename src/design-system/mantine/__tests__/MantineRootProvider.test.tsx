/**
 * MantineRootProvider — the pop-up messages stand above the translations, so the document hands the provider the word of their close button (Task 1269 R3-1).
 */
import React, { useState } from 'react'
import { rem } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/lib/toast'
import { MantineRootProvider } from '../MantineRootProvider'
import { setViewport } from '../patterns/__tests__/viewportKit'
import messages from '../../../../messages/en.json'

beforeEach(() => { setViewport(1024) })
afterEach(() => {
  act(() => notifications.clean())
  vi.unstubAllGlobals()
})

describe('MantineRootProvider — a pop-up message', () => {
  it('has a close button named by `closeLabel`, at the size the theme gives it', async () => {
    render(<MantineRootProvider closeLabel="Mbyll"><main>page</main></MantineRootProvider>)
    act(() => { toast.success('Saved') })
    const close = await screen.findByRole('button', { name: 'Mbyll' })
    expect(close).toHaveClass('mantine-Notification-closeButton')
    // the name is added to the theme's `closeButtonProps`, not put in their place: the button stays 24px
    expect(close.style.getPropertyValue('--cb-size')).toBe(rem(24))
  })

  // WCAG 2.2 SC 4.1.3 (Task 1269, owner 2026-12-30): a window of `components/ui/dialog` hides what stands beside it from assistive technology, all but
  // what carries `aria-live`; a message raised while it is open (a refused form) must still be there.
  it('stays readable to assistive technology while a window of `components/ui/dialog` is open', async () => {
    function Page() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open</button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent><DialogTitle>Form</DialogTitle></DialogContent>
          </Dialog>
        </>
      )
    }
    render(
      <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
        <MantineRootProvider closeLabel="Mbyll"><Page /></MantineRootProvider>
      </NextIntlClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await screen.findByRole('dialog', { name: 'Form' })
    // the window has hidden the page beside it: without this the next lines would prove nothing
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open' })).toBeNull())
    act(() => { toast.error('Name required') })
    expect(await screen.findByRole('alert')).toHaveTextContent('Name required')
    expect(screen.getByRole('button', { name: 'Mbyll' })).toBeInTheDocument()
  })
})
