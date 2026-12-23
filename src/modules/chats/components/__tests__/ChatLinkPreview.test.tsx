/**
 * ChatLinkPreview: the card of the first web address of a message is asked for once the message is on screen, by the message id only; no card and every failure leave nothing behind.
 */
import React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { ChatLinkPreview } from '../ChatLinkPreview'

let show: () => void
const fetched = vi.fn()

beforeEach(() => {
  setViewport(1280)
  fetched.mockReset()
  vi.stubGlobal('fetch', fetched)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(notify: (entries: { isIntersecting: boolean }[]) => void) { show = () => notify([{ isIntersecting: true }]) }
    observe() {}
    disconnect() {}
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const mount = () => renderApp(<ChatLinkPreview messageId="m1" url="https://www.example.com/flat" />)

describe('ChatLinkPreview', () => {
  it('asks once, when the message comes on screen, and names no address to the server', async () => {
    fetched.mockResolvedValue(Response.json({ preview: { title: 'A flat', description: 'Near the lake', image: null } }))
    mount()
    expect(fetched).not.toHaveBeenCalled()
    act(() => show())
    expect(await screen.findByText('A flat')).toBeTruthy()
    act(() => show())
    expect(fetched.mock.calls.map(([address]) => address)).toEqual(['/api/chats/link-preview/m1'])
    const link = screen.getByRole('link')
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['https://www.example.com/flat', '_blank', 'noopener noreferrer nofollow'])
    expect(link.textContent).toBe('A flatNear the lakeexample.com')
  })

  it.each([
    ['no card', () => Promise.resolve(Response.json({ preview: null }))],
    ['a refusal', () => Promise.resolve(Response.json({ error: 'rate_limited' }, { status: 429 }))],
    ['a failed request', () => Promise.reject(new Error('offline'))],
  ])('%s leaves no card', async (_name, answer) => {
    fetched.mockImplementation(answer)
    mount()
    expect(screen.getByRole('link')).toBeTruthy()
    act(() => show())
    await waitFor(() => expect(screen.queryByRole('link')).toBeNull())
  })
})

/** Revision 1, R1-2: the card is stored by the send, so a message just sent may have none yet; the browser asks again every 2 seconds while the answer is `pending` */
describe('ChatLinkPreview while the card is not stored yet', () => {
  const pending = () => Response.json({ preview: null, pending: true })
  const answers = (...list: (() => Response)[]) => fetched.mockImplementation(() => Promise.resolve((list.length > 1 ? list.shift()! : list[0])()))
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('asks again every 2 seconds, keeps the place of the card meanwhile, and stops with the card', async () => {
    answers(pending, pending, () => Response.json({ preview: { title: 'A flat', description: null, image: null } }))
    mount()
    act(() => show())
    await wait(0)
    expect([fetched.mock.calls.length, screen.getByRole('link').getAttribute('aria-busy')]).toEqual([1, 'true'])
    await wait(1999)
    expect(fetched).toHaveBeenCalledTimes(1)
    await wait(1)
    expect(fetched).toHaveBeenCalledTimes(2)
    await wait(2000)
    expect(screen.getByText('A flat')).toBeTruthy()
    await wait(60_000)
    expect(fetched).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['no card', () => Response.json({ preview: null })],
    ['a refusal', () => Response.json({ error: 'read_failed' }, { status: 500 })],
  ])('pending, then %s: the card goes and nothing more is asked', async (_name, last) => {
    answers(pending, last)
    mount()
    act(() => show())
    await wait(2000)
    expect(screen.queryByRole('link')).toBeNull()
    await wait(60_000)
    expect(fetched).toHaveBeenCalledTimes(2)
  })

  it('asks nothing more once the message is gone from the page', async () => {
    answers(pending)
    const view = mount()
    act(() => show())
    await wait(0)
    view.unmount()
    await wait(60_000)
    expect(fetched).toHaveBeenCalledTimes(1)
  })
})
