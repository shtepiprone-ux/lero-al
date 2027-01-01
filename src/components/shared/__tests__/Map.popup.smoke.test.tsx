/**
 * Map popup against the zoom control (Task 1258 Revision 1, owner 2026-12-27): on a narrow map the two 44px zoom buttons stand side by
 * side and the open popup went under them. jsdom has no layout, so a stand-in of Leaflet gives the sizes measured in the browser.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { Map } from '../Map'

const leaflet = vi.hoisted(() => ({
  mapWidth: 0,
  popupWidth: 0,
  zoom: { offsetLeft: 10, offsetTop: 10, offsetWidth: 92, offsetHeight: 49 },
  popup: { options: {} as Record<string, unknown> },
  popupTop: 0,
  open: vi.fn(),
  stop: vi.fn(),
  panBy: vi.fn(),
}))

vi.mock('leaflet', () => {
  const pane = () => {
    const element = document.createElement('div')
    element.style.position = 'absolute'
    return element
  }
  // The map stands 100px down the page, so the popup's place in the map is its top less the map's.
  const element = () => ({ offsetWidth: leaflet.popupWidth, getBoundingClientRect: () => ({ top: 100 + leaflet.popupTop }) })
  const popup = Object.assign(leaflet.popup, { getElement: element })
  const marker = { addTo: () => marker, bindPopup: () => marker, openPopup: leaflet.open, getPopup: () => popup }
  const map = {
    setView: () => map,
    getPane: pane,
    invalidateSize: () => {},
    getSize: () => ({ x: leaflet.mapWidth }),
    remove: () => {},
    stop: leaflet.stop,
    panBy: leaflet.panBy,
    getContainer: () => ({ getBoundingClientRect: () => ({ top: 100 }) }),
    zoomControl: { getContainer: () => leaflet.zoom },
  }
  return {
    Icon: { Default: Object.assign(function () {}, { mergeOptions: () => {} }) },
    map: () => map,
    tileLayer: () => ({ addTo: () => {} }),
    divIcon: () => ({}),
    marker: () => marker,
    point: (x: number, y: number) => ({ x, y }),
  }
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  leaflet.popup.options = {}
  leaflet.popupTop = 13
  leaflet.open.mockClear()
  leaflet.stop.mockClear()
  leaflet.panBy.mockClear()
})

async function openMap(mapWidth: number, popupWidth: number) {
  Object.assign(leaflet, { mapWidth, popupWidth })
  render(<Map lat={41.3} lng={19.8} title="Apartment in Tirana" />)
  await waitFor(() => expect(leaflet.open).toHaveBeenCalled())
}

describe('Map — the open popup stays clear of the zoom control', () => {
  // The first move is not animated: the map does not slide as the page opens, and it moves under Storybook's frozen clock too.
  it('a popup that reaches under the control is panned below it at once', async () => {
    await openMap(246, 205)
    expect(leaflet.popup.options.autoPanPaddingTopLeft).toEqual({ x: 5, y: 64 })
    expect(leaflet.stop).toHaveBeenCalled()
    expect(leaflet.panBy).toHaveBeenCalledWith([0, -51], { animate: false })
  })

  it('a popup beside the control is left where Leaflet put it', async () => {
    await openMap(550, 294)
    expect(leaflet.popup.options.autoPanPaddingTopLeft).toBeUndefined()
    expect(leaflet.panBy).not.toHaveBeenCalled()
  })
})
