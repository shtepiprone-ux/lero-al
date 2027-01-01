/**
 * The bottom sheet under a finger (owner, 2026-12-29):
 * - the handle promises that a swipe down closes the sheet, so it does; a short, upward or interrupted drag does not;
 * - the on-screen keyboard shrinks only the visual viewport, so the sheet stands above it and its body scrolls.
 */
import React from 'react'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResponsiveBottomSheet } from '../responsiveBottomSheet'
import { renderApp, setViewport } from './viewportKit'

const onClose = vi.fn()
const LAYOUT_HEIGHT = 844

beforeEach(() => {
  setViewport(390)
  vi.stubGlobal('innerHeight', LAYOUT_HEIGHT)
  onClose.mockReset()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function openSheet(props: Partial<React.ComponentProps<typeof ResponsiveBottomSheet>> = {}) {
  return renderApp(
    <ResponsiveBottomSheet opened onClose={onClose} title="Filters" {...props}>
      <input aria-label="City" />
    </ResponsiveBottomSheet>,
  )
}
const inner = () => document.querySelector('.mantine-Drawer-inner') as HTMLElement
const content = () => screen.getByRole('dialog', { hidden: true })

/** One pointer event at a chosen moment: the speed of the gesture is read from the time stamps. */
function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', target: Element | Document, y: number, at: number) {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: 100, clientY: y })
  Object.defineProperty(event, 'timeStamp', { value: at })
  act(() => { target.dispatchEvent(event) })
}
/** Drags from the title through the given [y offset, time] points, without lifting the finger. */
function drag(points: [number, number][], from: Element = screen.getByText('Filters')) {
  pointer('pointerdown', from, 400, 0)
  for (const [y, at] of points) pointer('pointermove', document, 400 + y, at)
}

describe('swipe down on the header', () => {
  it('the sheet follows the finger and closes after a long drag', () => {
    openSheet()
    drag([[60, 400], [130, 1000]])
    expect(inner().style.translate).toBe('0 130px')
    expect(onClose).not.toHaveBeenCalled()
    pointer('pointerup', document, 530, 1200)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a quick short flick closes it', () => {
    openSheet()
    drag([[20, 20], [60, 60]])
    pointer('pointerup', document, 460, 65)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a short slow drag', [[30, 300], [60, 900]]],
    ['a drag up', [[-60, 60], [-200, 120]]],
    ['a drag the finger takes back up', [[100, 500], [40, 560]]],
  ] as [string, [number, number][]][])('%s leaves it open, back in its place', (_name, points) => {
    openSheet()
    drag(points)
    const [y, at] = points[points.length - 1]
    pointer('pointerup', document, 400 + y, at + 5)
    expect(onClose).not.toHaveBeenCalled()
    expect(inner().style.translate).toBe('')
  })

  it('a drag the browser interrupts does not close it', () => {
    openSheet()
    drag([[60, 400], [200, 1000]])
    pointer('pointercancel', document, 600, 1010)
    expect(onClose).not.toHaveBeenCalled()
    expect(inner().style.translate).toBe('')
  })

  it('a drag that starts in the body scrolls the body, it does not move the sheet', () => {
    openSheet()
    drag([[60, 400], [200, 1000]], screen.getByLabelText('City'))
    pointer('pointerup', document, 600, 1010)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a sheet covered by another dialog does not react', () => {
    openSheet({ covered: true })
    drag([[60, 400], [200, 1000]])
    pointer('pointerup', document, 600, 1010)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('the browser leaves the gesture on the header to the sheet', () => {
    openSheet()
    expect((screen.getByText('Filters').closest('header') as HTMLElement).style.touchAction).toBe('none')
  })
})

describe('the on-screen keyboard', () => {
  function stubVisualViewport() {
    const viewport = Object.assign(new EventTarget(), { height: LAYOUT_HEIGHT, offsetTop: 0, scale: 1 })
    vi.stubGlobal('visualViewport', viewport)
    return (next: Partial<{ height: number; offsetTop: number; scale: number }>) => act(() => {
      Object.assign(viewport, next)
      viewport.dispatchEvent(new Event('resize'))
    })
  }

  it('the sheet stands above it, inside the visible part, and goes back when it closes', () => {
    const resize = stubVisualViewport()
    openSheet()
    expect(content().style.maxHeight).toBe('90dvh')
    resize({ height: 500 })
    expect(inner().style.paddingBottom).toBe('344px')
    expect(content().style.maxHeight).toBe('450px')
    resize({ height: 500, offsetTop: 100 })
    expect(inner().style.paddingBottom).toBe('244px')
    resize({ height: LAYOUT_HEIGHT, offsetTop: 0 })
    expect(content().style.maxHeight).toBe('90dvh')
    expect(inner().style.paddingBottom).toBe('0px')
  })

  it('the field being typed in is brought back into view', () => {
    const resize = stubVisualViewport()
    openSheet()
    const field = screen.getByLabelText('City')
    field.scrollIntoView = vi.fn()
    fireEvent.focus(field)
    act(() => field.focus())
    resize({ height: 500 })
    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  })

  it('the keyboard is seen on a zoomed page too: Safari on iOS zooms in on a field with small text', () => {
    const resize = stubVisualViewport()
    openSheet()
    resize({ height: 440, scale: 1.14, offsetTop: 50 })
    expect(content().style.maxHeight).toBe('396px')
    expect(inner().style.paddingBottom).toBe('354px')
  })

  it('a pinch zoom is no keyboard', () => {
    const resize = stubVisualViewport()
    openSheet()
    resize({ height: 422, scale: 2 })
    expect(content().style.maxHeight).toBe('90dvh')
    expect(inner().style.paddingBottom).toBe('0px')
  })
})
