/**
 * ChatLinkPreview: the card of the first web address of a message is asked for as soon as the chat shows the message, by the message id only. Nothing is shown until there is a card: no
 * placeholder that goes again and moves the thread (owner, 2026-12-23, Task 1245); no card and every failure leave the link in the text alone. What was read is kept while the tab is open.
 */
import React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { ChatLinkPreview } from '../ChatLinkPreview'

const fetched = vi.fn()

beforeEach(() => {
  setViewport(1280)
  fetched.mockReset()
  vi.stubGlobal('fetch', fetched)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** each test has a message of its own: what was read stays for the whole tab, and this file is one */
let messages = 0
const mount = (id = `m${++messages}`) => ({ id, ...renderApp(<ChatLinkPreview messageId={id} url="https://www.example.com/flat" />) })
/** neither a card nor a placeholder of one */
const shown = () => [screen.queryByRole('link'), document.querySelector('.mantine-Skeleton-root')]
const NOTHING = [null, null]
const card = { title: 'A flat', description: 'Near the lake', image: null }
/** the request and what follows it are done */
const settle = () => act(async () => {})

describe('ChatLinkPreview', () => {
  it('asks once, as soon as the message is shown, and names no address to the server', async () => {
    fetched.mockResolvedValue(Response.json({ preview: card }))
    const { id } = mount()
    expect(shown()).toEqual(NOTHING)
    expect(await screen.findByText('A flat')).toBeTruthy()
    expect(fetched.mock.calls.map(([address]) => address)).toEqual([`/api/chats/link-preview/${id}`])
    const link = screen.getByRole('link')
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['https://www.example.com/flat', '_blank', 'noopener noreferrer nofollow'])
    expect(link.textContent).toBe('A flatNear the lakeexample.com')
  })

  it.each([
    ['no card', () => Promise.resolve(Response.json({ preview: null }))],
    ['a refusal', () => Promise.resolve(Response.json({ error: 'rate_limited' }, { status: 429 }))],
    ['a failed request', () => Promise.reject(new Error('offline'))],
  ])('%s leaves no card, and nothing stood there meanwhile', async (_name, answer) => {
    fetched.mockImplementation(answer)
    mount()
    expect(shown()).toEqual(NOTHING)
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(1))
    await settle()
    expect(shown()).toEqual(NOTHING)
  })

  it('[PREVIEW-ONCE] a card read before in this tab is there at once and is not asked again', async () => {
    fetched.mockResolvedValue(Response.json({ preview: card }))
    const first = mount()
    expect(await screen.findByText('A flat')).toBeTruthy()
    first.unmount()
    mount(first.id)
    expect(screen.getByText('A flat')).toBeTruthy()
    await settle()
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['"no card" is kept', () => Response.json({ preview: null }), 1],
    ['a refusal is asked again', () => Response.json({ error: 'rate_limited' }, { status: 429 }), 2],
  ])('[PREVIEW-ONCE] %s when the chat is opened again', async (_name, answer, requests) => {
    fetched.mockImplementation(() => Promise.resolve(answer()))
    const first = mount()
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(1))
    await settle()
    first.unmount()
    mount(first.id)
    await settle()
    expect(fetched).toHaveBeenCalledTimes(requests)
    expect(shown()).toEqual(NOTHING)
  })
})

/** Revision 1, R1-2: the card is stored by the send, so a message just sent may have none yet; the browser asks again every 2 seconds while the answer is `pending` */
describe('ChatLinkPreview while the card is not stored yet', () => {
  const pending = () => Response.json({ preview: null, pending: true })
  const answers = (...list: (() => Response)[]) => fetched.mockImplementation(() => Promise.resolve((list.length > 1 ? list.shift()! : list[0])()))
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('asks again every 2 seconds, shows nothing meanwhile, and stops with the card', async () => {
    answers(pending, pending, () => Response.json({ preview: { title: 'A flat', description: null, image: null } }))
    mount()
    await wait(0)
    expect([fetched.mock.calls.length, ...shown()]).toEqual([1, null, null])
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
    await wait(2000)
    expect(screen.queryByRole('link')).toBeNull()
    await wait(60_000)
    expect(fetched).toHaveBeenCalledTimes(2)
  })

  it('asks nothing more once the message is gone from the page', async () => {
    answers(pending)
    const view = mount()
    await wait(0)
    view.unmount()
    await wait(60_000)
    expect(fetched).toHaveBeenCalledTimes(1)
  })
})
