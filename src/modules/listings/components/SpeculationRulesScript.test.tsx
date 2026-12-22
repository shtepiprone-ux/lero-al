// @vitest-environment jsdom
/**
 * The speculation rules of the similar-listings block reach the browser on both ways to a listing page.
 *  - A click on a card (a client render): React creates a `<script>` it renders on the client without ever running it and logs an error, so the rules are added through the DOM.
 *  - A page load (hydration): the server's script is taken over without a mismatch, and one script with the same rules is left.
 * `SimilarListings` is the real one; the database, the language layer and the card grid are doubles.
 */
import { act } from 'react'
import { createRoot, hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rows = [{ id: 'a', slug: 'flat-1' }, { id: 'b', slug: 'flat-2' }, { id: 'c', slug: 'flat-3' }]
const chain: unknown = new Proxy({}, { get: (_t, prop) => (prop === 'limit' ? () => Promise.resolve({ data: rows, error: null }) : () => chain) })
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: () => chain }) }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => null }))
vi.mock('@/lib/getExchangeRateServer', () => ({ getExchangeRates: async () => ({}) }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key, getLocale: async () => 'sq' }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('./SimilarListingsView', () => ({ SimilarListingsView: () => null }))

import { SimilarListings } from './SimilarListings'

const PROPS = {
  currentId: 'current', propertyType: 'apartment', listingType: 'sale', locationId: null, condition: null, heating: null, wallType: null, marketType: null, offerType: null,
  purchaseConditions: null, rooms: null, areaGross: null, floor: null, yearBuilt: null,
}
const RULES = { prerender: [{ source: 'list', urls: ['/sq/listings/flat-1', '/sq/listings/flat-2'], eagerness: 'conservative' }] }
const scripts = () => [...document.querySelectorAll('script[type="speculationrules"]')]

let container: HTMLElement
let root: Root | undefined
let logged: unknown[][]

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { logged.push(args) })
  container = document.body.appendChild(document.createElement('div'))
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  container.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the speculation rules of SimilarListings', () => {
  it('after a click on a card: one script outside the React tree, no error, and none left when the page is gone', async () => {
    const block = await SimilarListings(PROPS)
    root = createRoot(container)
    await act(async () => root?.render(block))
    expect(logged).toEqual([])
    expect(scripts()).toHaveLength(1)
    expect(scripts()[0].parentElement).toBe(document.body)
    expect(JSON.parse(scripts()[0].textContent ?? '')).toEqual(RULES)

    await act(async () => root?.unmount())
    root = undefined
    expect(scripts()).toEqual([])
  })

  it('after a page load: the server script is in the HTML, hydration logs nothing and one script with the same rules is left', async () => {
    const block = await SimilarListings(PROPS)
    container.innerHTML = renderToString(block)
    expect(scripts()).toHaveLength(1)
    expect(JSON.parse(scripts()[0].textContent ?? '')).toEqual(RULES)

    await act(async () => { root = hydrateRoot(container, block) })
    expect(logged).toEqual([])
    expect(scripts()).toHaveLength(1)
    expect(scripts()[0].parentElement).toBe(document.body)
    expect(JSON.parse(scripts()[0].textContent ?? '')).toEqual(RULES)
  })
})
