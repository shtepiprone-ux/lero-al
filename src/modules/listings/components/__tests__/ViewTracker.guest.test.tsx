/**
 * The cached guest page (`src/app/[locale]/guest`) and the site's own page are two trees with a header each. After the page has recorded a view the browser holds `rv_listings`, so
 * `router.refresh()` would be answered from the other tree: the header is mounted anew and an open sign-in sheet closes by itself. On the cached page the tracker never refreshes.
 */
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const refresh = vi.fn()
const router = { refresh }
vi.mock('next/navigation', () => ({ useRouter: () => router }))

import { ViewTracker } from '../ViewTracker'

const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, recorded: true }), { status: 200 }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', fetchMock)
  refresh.mockClear()
  fetchMock.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ViewTracker after a view was recorded', () => {
  it('on the cached guest page: the view is sent once and the page is not refreshed', async () => {
    render(<ViewTracker slug="flat-mvhxxz46" guest />)
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/listings/flat-mvhxxz46/view', expect.objectContaining({ method: 'POST' }))
    expect(refresh).not.toHaveBeenCalled()
  })

  it('on the site\'s own page: the page is refreshed, as before', async () => {
    render(<ViewTracker slug="flat-mvhxxz46" />)
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
