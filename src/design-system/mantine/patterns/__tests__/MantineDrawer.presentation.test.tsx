/**
 * MantineDrawer — `useMantineDrawerPresentation` (Task 923 R48).
 * A child of the drawer reads the presentation its owner chose: `'sheet'` while the 640px gate matches (the bottom sheet), `'side'` otherwise (the side
 * drawer), and `null` outside any `MantineDrawer`. The value is the owner's own `isMobile`; the test stands in each viewport through `matchMedia`, as the
 * browser does, because jsdom has no layout.
 */
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'
import { MantineDrawer, useMantineDrawerPresentation } from '../MantineDrawer'
import messages from '../../../../../messages/en.json'

function stubViewport(matches: boolean) {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
}

function Probe() {
  return <span data-testid="presentation">{String(useMantineDrawerPresentation())}</span>
}

function renderInProvider(node: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
      <MantineProvider theme={theme} env="test">{node}</MantineProvider>
    </NextIntlClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('MantineDrawer — useMantineDrawerPresentation', () => {
  it('a child of the drawer reads "sheet" while the 640px gate matches', () => {
    stubViewport(true)
    renderInProvider(<MantineDrawer opened onClose={() => {}} label="Panel"><Probe /></MantineDrawer>)
    expect(screen.getByTestId('presentation').textContent).toBe('sheet')
    expect(document.querySelector('.mantine-Drawer-content')).not.toBeNull()
  })

  it('a child of the drawer reads "side" when the 640px gate does not match', () => {
    stubViewport(false)
    renderInProvider(<MantineDrawer opened onClose={() => {}} label="Panel"><Probe /></MantineDrawer>)
    expect(screen.getByTestId('presentation').textContent).toBe('side')
    expect(document.querySelector('.mantine-Drawer-content')).not.toBeNull()
  })

  it('a component outside any MantineDrawer reads null', () => {
    stubViewport(true)
    renderInProvider(<Probe />)
    expect(screen.getByTestId('presentation').textContent).toBe('null')
  })

  it('the footer of the drawer reads the same presentation as its body', () => {
    stubViewport(true)
    renderInProvider(
      <MantineDrawer opened onClose={() => {}} label="Panel" footer={<span data-testid="footer-presentation"><Probe /></span>}>
        <Probe />
      </MantineDrawer>,
    )
    const reads = screen.getAllByTestId('presentation').map((el) => el.textContent)
    expect(reads).toEqual(['sheet', 'sheet'])
  })
})

// A side panel is a dialog, and a dialog has a name (APG, dialog): its visible title, or `label` (Task 1269 R2-1)
describe('MantineDrawer — the panel has a name', () => {
  it.each([['below 640px', true], ['from 640px', false]] as const)('a panel with no visible title is named by `label`, which it does not show (%s)', async (_where, sheet) => {
    stubViewport(sheet)
    renderInProvider(<MantineDrawer opened onClose={() => {}} label="Filters">body</MantineDrawer>)
    expect(await screen.findByRole('dialog', { name: 'Filters' })).toBeInTheDocument()
    expect(screen.getByText('Filters')).toHaveClass('mantine-VisuallyHidden-root')
  })

  // WCAG 2.2 SC 4.1.2: the close button is an icon, so its name says what it does (Task 1269 R3-1)
  it('the close button of the panel from 640px is named', async () => {
    stubViewport(false)
    renderInProvider(<MantineDrawer opened onClose={() => {}} label="Filters">body</MantineDrawer>)
    await screen.findByRole('dialog')
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('mantine-Drawer-close')
  })

  it('the hidden name draws no line under the header', async () => {
    stubViewport(false)
    renderInProvider(<MantineDrawer opened onClose={() => {}} label="Filters">body</MantineDrawer>)
    await screen.findByRole('dialog')
    expect((document.querySelector('.mantine-Drawer-header') as HTMLElement).style.borderBottom).toBe('')
  })

  // Held by `npm run typecheck`: with `modal={false}` or `mobileFullScreen` the title is a plain header that names nothing, so those forms take `label`
  it('the type asks for a name', () => {
    // @ts-expect-error -- neither a title nor a name
    const nameless = <MantineDrawer opened onClose={() => {}}>body</MantineDrawer>
    // @ts-expect-error -- a non-modal panel with a plain header and no name
    const nonModal = <MantineDrawer opened onClose={() => {}} modal={false} title="Chats">body</MantineDrawer>
    // @ts-expect-error -- the full-screen phone form with a plain header and no name
    const fullScreen = <MantineDrawer opened onClose={() => {}} mobileFullScreen title="Chats">body</MantineDrawer>
    expect([nameless, nonModal, fullScreen]).toHaveLength(3)
  })

  it('a full-screen-on-phones panel hands its name on to the side panel it is from 640px', async () => {
    stubViewport(false)
    renderInProvider(<MantineDrawer opened onClose={() => {}} mobileFullScreen label="Chats">body</MantineDrawer>)
    expect(await screen.findByRole('dialog', { name: 'Chats' })).toBeInTheDocument()
  })
})

// The filters drawer's title is a row with a count badge, both `div` elements. A `p` may not hold them (Task 1245, owner, 2026-12-23).
describe('MantineDrawer — the bottom sheet title', () => {
  it('[SHEET-TITLE] a title made of block elements is not put in a paragraph', () => {
    stubViewport(true)
    renderInProvider(<MantineDrawer opened onClose={() => {}} title={<div data-testid="title-row">Filters</div>}>body</MantineDrawer>)
    expect(screen.getByTestId('title-row').closest('p')).toBeNull()
  })
})
