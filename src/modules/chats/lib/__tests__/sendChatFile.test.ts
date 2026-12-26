/**
 * Task 1235 AC7: `sendChatFile` posts one file to `/api/chats/<id>/files`.
 *  - a file of 4 MiB + 1 byte is refused before any request (the route's limit says the same);
 *  - the request is a same-origin `fetch` POST of a `FormData` with the one field `file`, to the chat's own path, with the session cookie (`credentials: 'same-origin'`) and no body of JSON;
 *  - a photo is made again in the browser before it is sent, without its metadata (Task 1245, owner decision 2026-12-23), and is never sent as it was chosen;
 *  - each status is one fixed message key: 401, 403, 404, 413, 415, 429 and everything else `file_failed`; a network failure is `file_failed` too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const lib = vi.hoisted(() => ({ compress: vi.fn<(file: File, options: Record<string, unknown>) => Promise<File>>() }))
vi.mock('browser-image-compression', () => ({ default: lib.compress }))

import { MAX_CHAT_FILE_BYTES, sendChatFile } from '../sendChatFile'

const CHAT = '33333333-3333-4333-8333-333333333333'
const fetchMock = vi.fn()

const fileOf = (size: number, name = 'plan.pdf', type = 'application/pdf') => new File([new Uint8Array(size)], name, { type })

/** the first bytes of each photo type */
const SIGNATURES = {
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe1],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/webp': [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
} as const
const photoOf = (real: keyof typeof SIGNATURES, name: string, declared: string = real, size = 100) => {
  const bytes = new Uint8Array(size)
  bytes.set(SIGNATURES[real])
  return new File([bytes], name, { type: declared })
}
const sentFile = () => ((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as FormData).get('file') as File

beforeEach(() => {
  lib.compress.mockReset()
  // the library answers a file of the asked type under the name of the chosen one
  lib.compress.mockImplementation((file, options) => Promise.resolve(new File([new Uint8Array(40)], file.name, { type: String(options.fileType) })))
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
    expect(await sendChatFile(CHAT, fileOf(0))).toEqual({ error: 'file_failed' })
    expect(await sendChatFile('../x', fileOf(10))).toEqual({ error: 'file_failed' })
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
    [400, 'file_failed'],
    [500, 'file_failed'],
    [502, 'file_failed'],
  ])('status %i is %s', async (status, key) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'text of the server that is never shown' }), { status }))
    expect(await sendChatFile(CHAT, fileOf(10))).toEqual({ error: key })
  })

  it('a network failure is file_failed, and the text of the error is never returned', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch https://internal.example/secret'))
    const answer = await sendChatFile(CHAT, fileOf(10))
    expect(answer).toEqual({ error: 'file_failed' })
    expect(JSON.stringify(answer)).not.toContain('internal.example')
  })

  it('[SEC-1251-START] a first file of a listing is posted to the new chat of that listing, and the chat\'s id comes back', async () => {
    const chatId = '55555555-5555-4555-8555-555555555555'
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ messageId: 'm1', chatId }), { status: 200 }))
    expect(await sendChatFile({ listingId: CHAT }, fileOf(10))).toEqual({ ok: true, chatId })
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[0]).toBe(`/api/chats/new/files?listing=${CHAT}`)
  })

  it('[SEC-1251-START] a listing id that is not a UUID costs no request, and a 200 with no chat id is file_failed', async () => {
    expect(await sendChatFile({ listingId: '../x' }, fileOf(10))).toEqual({ error: 'file_failed' })
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ messageId: 'm1' }), { status: 200 }))
    expect(await sendChatFile({ listingId: CHAT }, fileOf(10))).toEqual({ error: 'file_failed' })
  })

  it('an answer 200 with no JSON is still a success only when the status is 200', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }))
    expect(await sendChatFile(CHAT, fileOf(10))).toEqual({ ok: true })
  })
})

describe('a photo (Task 1245)', () => {
  beforeEach(() => { fetchMock.mockResolvedValue(new Response('{}', { status: 200 })) })

  it.each(Object.keys(SIGNATURES) as (keyof typeof SIGNATURES)[])('%s: the file made again is sent, not the chosen one, by the options of a listing photo', async (type) => {
    expect(await sendChatFile(CHAT, photoOf(type, 'flat.jpg'))).toEqual({ ok: true })
    expect(lib.compress).toHaveBeenCalledTimes(1)
    expect(lib.compress.mock.calls[0][1]).toMatchObject({ maxWidthOrHeight: 1920, maxSizeMB: 0.5, initialQuality: 0.85, fileType: 'image/webp', preserveExif: false, useWebWorker: true })
    expect(sentFile().type).toBe('image/webp')
    expect(sentFile().size).toBe(40)
    expect(sentFile().name).toBe('flat.jpg')
  })

  it.each([['plan.pdf', 'application/pdf'], ['photo', '']])('a photo named %j is told by its bytes, so its metadata never leaves under another type', async (name, declared) => {
    expect(await sendChatFile(CHAT, photoOf('image/jpeg', name, declared))).toEqual({ ok: true })
    expect(lib.compress.mock.calls[0][0].type, 'the library takes a file of an image type only').toBe('image/jpeg')
    expect(sentFile().size).toBe(40)
  })

  it('a PDF is sent as it was chosen', async () => {
    const pdf = new File(['%PDF-1.7 a plan'], 'plan.pdf', { type: 'application/pdf' })
    expect(await sendChatFile(CHAT, pdf)).toEqual({ ok: true })
    expect(lib.compress).not.toHaveBeenCalled()
    expect(sentFile().size).toBe(pdf.size)
  })

  it('a browser that cannot write WebP answers PNG: the photo is made again as JPEG', async () => {
    lib.compress.mockImplementation((file, options) => Promise.resolve(new File([new Uint8Array(40)], file.name, { type: options.fileType === 'image/webp' ? 'image/png' : String(options.fileType) })))
    expect(await sendChatFile(CHAT, photoOf('image/png', 'plan.png'))).toEqual({ ok: true })
    expect(sentFile().type).toBe('image/jpeg')
  })

  it('a photo that cannot be made again is not sent at all: file_failed with no request', async () => {
    lib.compress.mockRejectedValue(new Error('decode'))
    expect(await sendChatFile(CHAT, photoOf('image/jpeg', 'broken.jpg'))).toEqual({ error: 'file_failed' })
    lib.compress.mockImplementation((file) => Promise.resolve(new File([], file.name, { type: 'image/webp' })))
    expect(await sendChatFile(CHAT, photoOf('image/jpeg', 'empty.jpg'))).toEqual({ error: 'file_failed' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the limit of 4 MiB is on what is sent: a photo of a phone above it passes once it is made smaller, and is refused when it is not', async () => {
    const large = photoOf('image/jpeg', 'phone.jpg', 'image/jpeg', MAX_CHAT_FILE_BYTES + 1)
    expect(await sendChatFile(CHAT, large)).toEqual({ ok: true })
    fetchMock.mockClear()
    lib.compress.mockImplementation((file) => Promise.resolve(new File([new Uint8Array(MAX_CHAT_FILE_BYTES + 1)], file.name, { type: 'image/webp' })))
    expect(await sendChatFile(CHAT, large)).toEqual({ error: 'too_large' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
