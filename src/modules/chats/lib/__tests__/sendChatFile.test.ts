/**
 * Task 1235 AC7: `sendChatFile` posts one file to `/api/chats/<id>/files`.
 *  - a file of 4 MiB + 1 byte is refused before any request (the route's limit says the same);
 *  - the request is a same-origin `fetch` POST of a `FormData` with the one field `file`, to the chat's own path, with the session cookie (`credentials: 'same-origin'`) and no body of JSON;
 *  - each status is one fixed message key: 401, 403, 404, 413, 415, 429 and everything else `save_failed`; a network failure is `save_failed` too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_CHAT_FILE_BYTES, sendChatFile } from '../sendChatFile'

const CHAT = '33333333-3333-4333-8333-333333333333'
const fetchMock = vi.fn()

const fileOf = (size: number, name = 'plan.pdf', type = 'application/pdf') => new File([new Uint8Array(size)], name, { type })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sendChatFile', () => {
  it('the limit is 4 MiB', () => {
    expect(MAX_CHAT_FILE_BYTES).toBe(4 * 1024 * 1024)
  })

  it('refuses a file of 4 MiB + 1 byte with no request', async () => {
    const answer = await sendChatFile(CHAT, fileOf(MAX_CHAT_FILE_BYTES + 1))
    expect(answer).toEqual({ error: 'too_large' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses an empty file and a chat id that is not a UUID with no request', async () => {
    expect(await sendChatFile(CHAT, fileOf(0))).toEqual({ error: 'save_failed' })
    expect(await sendChatFile('../x', fileOf(10))).toEqual({ error: 'save_failed' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a file of exactly 4 MiB is sent: one POST of a FormData with the field `file` to the chat\'s path, same origin', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ messageId: 'm1' }), { status: 200 }))
    const answer = await sendChatFile(CHAT, fileOf(MAX_CHAT_FILE_BYTES))
    expect(answer).toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/chats/${CHAT}/files`)
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(init.body).toBeInstanceOf(FormData)
    expect([...(init.body as FormData).keys()]).toEqual(['file'])
    expect(init.headers, 'the browser sets the multipart boundary itself').toBeUndefined()
  })

  it.each([
    [401, 'forbidden'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [413, 'too_large'],
    [415, 'unsupported_type'],
    [429, 'rate_limited'],
    [400, 'save_failed'],
    [500, 'save_failed'],
    [502, 'save_failed'],
  ])('status %i is %s', async (status, key) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'text of the server that is never shown' }), { status }))
    expect(await sendChatFile(CHAT, fileOf(10))).toEqual({ error: key })
  })

  it('a network failure is save_failed, and the text of the error is never returned', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch https://internal.example/secret'))
    const answer = await sendChatFile(CHAT, fileOf(10))
    expect(answer).toEqual({ error: 'save_failed' })
    expect(JSON.stringify(answer)).not.toContain('internal.example')
  })

  it('an answer 200 with no JSON is still a success only when the status is 200', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }))
    expect(await sendChatFile(CHAT, fileOf(10))).toEqual({ ok: true })
  })
})
