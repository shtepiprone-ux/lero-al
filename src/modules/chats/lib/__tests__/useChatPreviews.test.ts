/**
 * The pictures of a chat's photos and PDFs are read once per tab (Task 1245 R1-11, R1-12, the owner: nothing is loaded again each time the chat is opened) and held in memory only:
 * nothing is written to the browser's disk cache or storage.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useChatPreviews } from '../useChatPreviews'

const answered = (status = 200) => ({ ok: status === 200, status, blob: async () => new Blob([new Uint8Array([1])]) })
const fetchMock = vi.fn()
let made = 0
beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => answered())
  vi.stubGlobal('fetch', fetchMock)
  URL.createObjectURL = vi.fn(() => `blob:preview-${(made += 1)}`)
})
const guardedFetch = global.fetch
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.stubGlobal('fetch', guardedFetch)
})

describe('useChatPreviews', () => {
  it('[FILE-THUMB] each picture is read once: a chat opened again has it at once and asks nothing', async () => {
    const first = renderHook(() => useChatPreviews(['once-a', 'once-b']))
    await waitFor(() => expect(Object.keys(first.result.current)).toHaveLength(2))
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/chats/files/once-a?preview=1', '/api/chats/files/once-b?preview=1'])
    first.unmount()
    const again = renderHook(() => useChatPreviews(['once-a', 'once-b']))
    expect(again.result.current['once-a']).toMatch(/^blob:/)
    expect(again.result.current['once-b']).toMatch(/^blob:/)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('[FILE-THUMB] two places asking for one picture at once share the request', async () => {
    const one = renderHook(() => useChatPreviews(['shared']))
    const two = renderHook(() => useChatPreviews(['shared']))
    await waitFor(() => expect(one.result.current.shared).toMatch(/^blob:/))
    await waitFor(() => expect(two.result.current.shared).toBe(one.result.current.shared))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('[FILE-PDF-PREVIEW] a file without a picture (404) is null at once from then on and is not asked again', async () => {
    fetchMock.mockImplementationOnce(async () => answered(404))
    const first = renderHook(() => useChatPreviews(['none']))
    await waitFor(() => expect(first.result.current.none).toBeNull())
    first.unmount()
    const again = renderHook(() => useChatPreviews(['none']))
    expect(again.result.current.none).toBeNull()
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('[FILE-THUMB] a failed read is null and is asked again the next time', async () => {
    fetchMock.mockImplementationOnce(async () => answered(500)).mockImplementationOnce(async () => { throw new Error('offline') })
    for (let round = 0; round < 2; round += 1) {
      const view = renderHook(() => useChatPreviews(['broken']))
      await waitFor(() => expect(view.result.current.broken).toBeNull())
      view.unmount()
    }
    const view = renderHook(() => useChatPreviews(['broken']))
    await waitFor(() => expect(view.result.current.broken).toMatch(/^blob:/))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
