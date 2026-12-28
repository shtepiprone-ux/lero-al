/**
 * SEC-1258-MAP-TITLE-DENY (Task 1258 Revision 2, Review 2 F1): a listing title is a person's text, and Leaflet writes a popup that is a string as HTML. The real `leaflet` runs here,
 * not a stand-in, because Leaflet itself writes the HTML. jsdom loads no Leaflet stylesheet, so the `style` below gives the panes the position the component waits for before it opens
 * the popup.
 */
import React from 'react'
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { Map } from '../Map'

const TITLE = '<img src=x onerror=alert(1)> <b>Tirana</b>'

const leafletPanes = document.createElement('style')
leafletPanes.textContent = '.leaflet-pane { position: absolute }'

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  document.head.appendChild(leafletPanes)
})

afterAll(() => {
  leafletPanes.remove()
  vi.unstubAllGlobals()
})

describe('SEC-1258-MAP-TITLE-DENY — the map popup never reads the title as HTML', () => {
  it('a title with markup is the popup text letter for letter and makes no element', async () => {
    const { container } = render(<Map lat={41.3} lng={19.8} title={TITLE} />)
    // No popup is a failure: `waitFor` throws when none appears.
    const content = await waitFor(() => {
      const node = container.querySelector('.leaflet-popup-content')
      expect(node, 'the popup opened').not.toBeNull()
      return node!
    })
    expect(content.textContent).toBe(TITLE)
    expect(content.querySelector('img')).toBeNull()
    expect(content.querySelector('b')).toBeNull()
  })
})
