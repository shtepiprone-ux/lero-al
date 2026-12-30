/**
 * MantineDrawer — the non-modal side panel and the full-screen phone form (Task 1236 R1-5). With `modal={false}` the drawer from 640px is a panel at the right
 * that leaves the page usable: no overlay, no `aria-modal`, no scroll lock, no close on a click outside. With `mobileFullScreen` the form below 640px fills the
 * screen. Either prop makes the first render already the right form. A drawer with neither prop is what it was.
 */
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import { MantineDrawer, useMantineDrawerPresentation } from '../MantineDrawer'
import { setViewport } from './viewportKit'
import messages from '../../../../../messages/en.json'

const inProvider = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
    <MantineProvider theme={theme} env="test">{node}</MantineProvider>
  </NextIntlClientProvider>
)
const onClose = vi.fn()
const escape = (target: Element | Window = window, init: KeyboardEventInit = {}) => fireEvent.keyDown(target, { key: 'Escape', ...init })

function Panel({ opened = true, children = 'body' }: { opened?: boolean; children?: React.ReactNode }) {
  return (
    <>
      <button type="button">opener</button>
      <input aria-label="page field" />
      <MantineDrawer opened={opened} onClose={onClose} modal={false} mobileFullScreen label="Chats" title={<div data-testid="panel-header"><button type="button">close</button></div>}>
        {children}
      </MantineDrawer>
    </>
  )
}
const dialog = () => screen.getByRole('dialog', { name: 'Chats' })

afterEach(() => {
  cleanup()
  onClose.mockReset()
  vi.unstubAllGlobals()
})

describe('[R-AC3] the non-modal panel from 640px', () => {
  it('is a named dialog with no aria-modal, no overlay and no scroll lock; its header is no heading', () => {
    setViewport(1280)
    render(inProvider(<Panel />))
    expect(dialog().getAttribute('aria-modal')).toBeNull()
    expect(dialog().getAttribute('aria-label')).toBe('Chats')
    expect(document.querySelector('.mantine-Drawer-overlay, .mantine-Modal-overlay')).toBeNull()
    expect(document.body.getAttribute('data-scroll-locked')).toBeNull()
    expect(dialog().contains(screen.getByTestId('panel-header'))).toBe(true)
    expect(screen.getByTestId('panel-header').closest('h1, h2, h3')).toBeNull()
  })

  it('leaves the page usable: a click outside it does not close it', () => {
    setViewport(1280)
    render(inProvider(<Panel />))
    const field = screen.getByRole('textbox', { name: 'page field' })
    fireEvent.mouseDown(field)
    fireEvent.click(field)
    expect(onClose).not.toHaveBeenCalled()
    expect(dialog()).toBeTruthy()
  })

  it('takes the focus when it opens and gives it back to the opener when it closes', () => {
    setViewport(1280)
    const view = render(inProvider(<Panel opened={false} />))
    const opener = screen.getByRole('button', { name: 'opener' })
    opener.focus()
    view.rerender(inProvider(<Panel />))
    expect(dialog().contains(document.activeElement)).toBe(true)
    view.rerender(inProvider(<Panel opened={false} />))
    expect(document.activeElement).toBe(opener)
  })

  it('Escape closes it from anywhere on the page', () => {
    setViewport(1280)
    render(inProvider(<Panel />))
    escape(screen.getByRole('textbox', { name: 'page field' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a menu', <div key="menu" role="menu"><input aria-label="inside" /></div>, {}],
    ['another dialog', <div key="dialog" role="dialog"><input aria-label="inside" /></div>, {}],
    ['a field that keeps the key', <input key="keep" aria-label="inside" data-mantine-stop-propagation="true" />, {}],
    ['a composition of an input method', <input key="ime" aria-label="inside" />, { isComposing: true }],
  ])('Escape taken by %s does not close it', (_who, layer, init) => {
    setViewport(1280)
    render(inProvider(<Panel>{layer}</Panel>))
    escape(screen.getByLabelText('inside'), init)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('[R-AC3] below 640px', () => {
  it('is the full screen from the first render, with no side panel before it', () => {
    setViewport(390)
    const seen: (string | null)[] = []
    function Probe() {
      seen.push(useMantineDrawerPresentation())
      return null
    }
    render(inProvider(<Panel><Probe /></Panel>))
    expect([...new Set(seen)]).toEqual(['sheet'])
    expect(dialog().getAttribute('aria-modal')).toBe('true')
    const content = dialog() as HTMLElement
    expect([content.style.height, content.style.maxHeight]).toEqual(['100dvh', '100dvh'])
  })

  it('closes on Escape, and not on the Escape of a layer above it', async () => {
    setViewport(390)
    render(inProvider(<Panel><div role="menu"><button type="button">inside</button></div></Panel>))
    await act(async () => {})
    escape(screen.getByRole('button', { name: 'inside' }))
    expect(onClose).not.toHaveBeenCalled()
    escape(screen.getByRole('button', { name: 'close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('[R-AC3] a drawer with neither prop is as before', () => {
  it('from 640px it is modal, with an overlay', () => {
    setViewport(1280)
    render(inProvider(<MantineDrawer opened onClose={onClose} label="Panel">body</MantineDrawer>))
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true')
    expect(document.querySelector('.mantine-Drawer-overlay')).not.toBeNull()
  })

  it('below 640px it is the bottom sheet, not the full screen', () => {
    setViewport(390)
    render(inProvider(<MantineDrawer opened onClose={onClose} label="Panel">body</MantineDrawer>))
    expect((screen.getByRole('dialog') as HTMLElement).style.height).not.toBe('100dvh')
  })
})
