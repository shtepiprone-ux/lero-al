/**
 * Task 965 (AC1) — the cabinet hands the server's `now` to the tab that prints a relative time (the listings), so the server render and the browser's first
 * render of a row only seconds old print the same text. The tabs are doubles here: what is read is the prop the shell gives them. The saved searches print no date
 * since the owner removed it from their card (2026-12-28).
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../../messages/en.json'

let tab = 'listings'
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/sq/cabinet',
  useSearchParams: () => new URLSearchParams(`tab=${tab}`),
}))
vi.mock('@/hooks/usePresence', () => ({ usePresence: () => {} }))
vi.mock('@/modules/cabinet/components/ProfileTab', () => ({ ProfileTab: () => <div data-testid="profile-tab" /> }))
vi.mock('@/modules/cabinet/components/ListingsTab', () => ({ ListingsTab: (props: { now?: string }) => <div data-testid="listings-tab" data-now={props.now} /> }))
vi.mock('@/modules/cabinet/components/SavedSearchesTab', () => ({ SavedSearchesTab: () => <div data-testid="searches-tab" /> }))

import { CabinetShell } from '../CabinetShell'

const NOW = '2026-11-12T10:00:29.800Z'

function renderShell() {
  render(
    <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
      <MantineProvider theme={theme} env="test">
        <CabinetShell
          profile={null}
          listings={[]}
          savedSearches={[]}
          initialTab="profile"
          initialFilter="ALL"
          initialPremium={false}
          locale="sq"
          cities={[]}
          regions={[]}
          userId="user-1"
          now={NOW}
        />
      </MantineProvider>
    </NextIntlClientProvider>,
  )
}

beforeEach(() => {
  tab = 'listings'
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
})

afterEach(() => { vi.unstubAllGlobals() })

describe('CabinetShell — the server now', () => {
  it('the listings tab gets it', () => {
    renderShell()
    expect(screen.getByTestId('listings-tab')).toHaveAttribute('data-now', NOW)
  })
})

// The address names the tab, so it can name one that does not exist (owner, 2026-12-29: fix it now): the page then shows the first tab, never an empty one.
describe('CabinetShell — a tab the cabinet does not have', () => {
  it.each(['abc', 'saved-searches', ''])('?tab=%s shows the profile tab and selects it', (value) => {
    tab = value
    renderShell()
    expect(screen.getByTestId('profile-tab')).toBeInTheDocument()
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(messages.cabinet.profile_tab)
  })
})
