/**
 * useResponsiveDropdown at the 640px gate (Task 1256, the owner's "fix now", 2026-12-27).
 *
 * Each overlay used to subscribe to the media query on its own, so crossing the gate fired one React update per overlay.
 * A statistics table holds about thirty time tooltips, and React stopped the chain with "Maximum update depth exceeded".
 *
 * A browser runs every `change` listener as its own callback, so the dispatch below flushes after each one.
 */
import React from 'react'
import { flushSync } from 'react-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import { MantineProvider, type MantineTheme } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { belowMobileGateQuery } from '@/design-system/mantine/belowMobileGate'
import { MantineTooltip } from '../MantineTooltip'

const GATE = belowMobileGateQuery(theme as Pick<MantineTheme, 'other'>)
const OVERLAYS = 60

type ChangeListener = (event: { matches: boolean }) => void

let narrow = false
const gateListeners = new Set<ChangeListener>()

beforeEach(() => {
  narrow = false
  gateListeners.clear()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === GATE && narrow
    },
    media: query,
    addEventListener: (_type: string, listener: ChangeListener) => {
      if (query === GATE) gateListeners.add(listener)
    },
    removeEventListener: (_type: string, listener: ChangeListener) => {
      gateListeners.delete(listener)
    },
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderOverlays() {
  return render(
    <MantineProvider theme={theme}>
      {Array.from({ length: OVERLAYS }, (_, i) => (
        <MantineTooltip key={i} label={`date ${i}`}>
          <button type="button">time {i}</button>
        </MantineTooltip>
      ))}
    </MantineProvider>,
  )
}

function crossGate(toNarrow: boolean) {
  narrow = toNarrow
  // A browser event arrives outside `act`, and React flushes by itself.
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
  for (const listener of [...gateListeners]) flushSync(() => listener({ matches: toNarrow }))
}

/** The sheet form wraps its trigger in an inline-block span; the desktop form renders the trigger itself. */
function sheetForms() {
  return screen.getAllByRole('button').filter((button) => button.parentElement?.style.display === 'inline-block').length
}

describe('useResponsiveDropdown at the mobile gate', () => {
  it('keeps one change listener for every instance and drops it with the last one', () => {
    const { unmount } = renderOverlays()
    expect(gateListeners.size).toBe(1)
    unmount()
    expect(gateListeners.size).toBe(0)
  })

  it('moves sixty overlays to the sheet form and back without a React error', () => {
    renderOverlays()
    expect(sheetForms()).toBe(0)
    expect(() => crossGate(true)).not.toThrow()
    expect(sheetForms()).toBe(OVERLAYS)
    expect(() => crossGate(false)).not.toThrow()
    expect(sheetForms()).toBe(0)
  })
})
