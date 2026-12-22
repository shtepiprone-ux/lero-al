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
