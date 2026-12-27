// @vitest-environment node
/**
 * Security: the server opens an address a person wrote (OWASP Server_Side_Request_Forgery_Prevention, case 2).
 *  - SSRF-ADDRESS-DENY: every address block that is not public, IPv4 and IPv6, is refused, in the lookup the connection itself uses;
 *  - SSRF-REDIRECT-DENY: a redirect passes the same checks as the first address, and the hops end;
 *  - SSRF-LIMIT: a long body is cut or refused, a compressed or failed answer gives nothing, no cookie or referrer is sent.
 * The doubles are the resolver and the HTTPS client; every address is synthetic.
 */
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  resolved: [] as { address: string; family: number }[],
  answers: {} as Record<string, { status?: number; headers?: Record<string, string>; chunks?: string[] }>,
  requests: [] as { url: string; options: Record<string, unknown> }[],
}))

vi.mock('server-only', () => ({}))
vi.mock('node:dns', () => {
  const lookup = (_host: string, _options: unknown, done: (error: Error | null, addresses: unknown) => void) => done(null, h.resolved)
  return { default: { lookup }, lookup }
})
vi.mock('node:https', () => {
  const request = (url: URL, options: Record<string, unknown>, onResponse: (response: unknown) => void) => {
    h.requests.push({ url: url.href, options })
    const outgoing = Object.assign(new EventEmitter(), {
      end: () => queueMicrotask(() => {
        // the real client ends a request whose signal aborted with an error
        if ((options.signal as AbortSignal | undefined)?.aborted) return outgoing.emit('error', new Error('aborted'))
        const answer = h.answers[url.href]
        if (!answer) return outgoing.emit('error', new Error('unreachable'))
        let gone = false
        const response = Object.assign(new EventEmitter(), { statusCode: answer.status ?? 200, headers: answer.headers ?? {}, destroy: () => { gone = true } })
        onResponse(response)
        for (const chunk of answer.chunks ?? []) if (!gone) response.emit('data', Buffer.from(chunk))
        if (!gone) response.emit('end')
      }),
    })
    return outgoing
  }
  return { default: { request }, request }
})

import { fetchPublic, isPublicAddress, publicLookup } from '../publicFetch'

const open = (url: string, overflow: 'cut' | 'refuse' = 'refuse') => fetchPublic(url, { accept: 'text/html', maxBytes: 10, overflow, signal: new AbortController().signal })
const textOf = (answer: Awaited<ReturnType<typeof open>>) => answer && new TextDecoder().decode(answer.body)
const lookup = (all: boolean) => new Promise<unknown>((resolve) => publicLookup('a.example', { all }, (error, address, family) => resolve(error ? error.message : { address, family })))

beforeEach(() => {
  h.resolved = [{ address: '93.184.215.14', family: 4 }]
  h.answers = {}
  h.requests = []
})

describe('[SSRF-ADDRESS-DENY]', () => {
  const refused = [
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254', '169.254.170.2', '172.16.0.1', '172.31.255.255', '192.0.0.170', '192.0.2.1', '192.88.99.1', '192.168.20.1', '198.18.0.1', '198.51.100.1',
    '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a9fe:a9fe', '64:ff9b:1::1', '100::1', '2001::1', '2001:db8::1', '2002:7f00:1::', '3fff::1',
    '5f00::1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'ff02::1', 'a.example', '',
  ]
  it.each(refused)('%s is not public', (address) => expect(isPublicAddress(address)).toBe(false))
  it.each(['93.184.215.14', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::6810:84e5', '2a00:1450:4001:80b::200e'])('%s is public', (address) => expect(isPublicAddress(address)).toBe(true))

  it('one refused address among several refuses the name, and so does an empty answer', async () => {
    h.resolved = [{ address: '93.184.215.14', family: 4 }, { address: '10.0.0.1', family: 4 }]
    expect(await lookup(true)).toBe('address_refused')
    expect(await lookup(false)).toBe('address_refused')
    h.resolved = []
    expect(await lookup(true)).toBe('address_refused')
  })

  it('a public name gives the connection the addresses that were checked', async () => {
    expect(await lookup(false)).toEqual({ address: '93.184.215.14', family: 4 })
    expect(await lookup(true)).toEqual({ address: h.resolved, family: undefined })
  })

  it('the connection uses that lookup, a connection of its own, and sends no cookie, authorization or referrer', async () => {
    h.answers['https://a.example/'] = { chunks: ['ok'] }
    expect(textOf(await open('https://a.example/'))).toBe('ok')
    expect(h.requests[0].options.lookup).toBe(publicLookup)
    expect(h.requests[0].options.agent).toBe(false)
    expect(Object.keys(h.requests[0].options.headers as object).sort()).toEqual(['Accept', 'Accept-Encoding', 'User-Agent'])
  })

  it.each(['http://a.example/', 'https://127.0.0.1/', 'https://a.example:444/', 'ftp://a.example/', 'not an address'])('%s is refused with no request', async (url) => {
    expect(await open(url)).toBeNull()
    expect(h.requests).toEqual([])
  })
})

describe('[SSRF-REDIRECT-DENY]', () => {
  it('follows a redirect to another public name, a relative one too, and names the last address', async () => {
    h.answers['https://a.example/'] = { status: 301, headers: { location: 'https://b.example/x' } }
    h.answers['https://b.example/x'] = { status: 302, headers: { location: '/y' } }
    h.answers['https://b.example/y'] = { headers: { 'content-type': 'text/html' }, chunks: ['page'] }
    expect(await open('https://a.example/')).toMatchObject({ url: 'https://b.example/y', contentType: 'text/html' })
  })

  it.each(['https://169.254.169.254/latest/', 'http://b.example/', 'https://localhost/', 'file:///etc/passwd', 'https://b.example:8080/'])('a redirect to %s is not followed', async (location) => {
    h.answers['https://a.example/'] = { status: 302, headers: { location } }
    expect(await open('https://a.example/')).toBeNull()
    expect(h.requests).toHaveLength(1)
  })

  it.each([
    ['an address with a user name', 'https://user@b.example/'],
    ['an address over 2048 characters', `https://b.example/${'a'.repeat(2048)}`],
  ])('a redirect to %s is not followed', async (_name, location) => {
    h.answers['https://a.example/'] = { status: 302, headers: { location } }
    expect(await open('https://a.example/')).toBeNull()
    expect(h.requests).toHaveLength(1)
  })

  it('a loop ends after three redirects', async () => {
    h.answers['https://a.example/'] = { status: 302, headers: { location: 'https://a.example/' } }
    expect(await open('https://a.example/')).toBeNull()
    expect(h.requests).toHaveLength(4)
  })
})

describe('[SSRF-LIMIT]', () => {
  it('a longer body is cut at the limit or gives nothing', async () => {
    h.answers['https://a.example/'] = { chunks: ['12345678', '9abcdef', 'never read'] }
    expect(textOf(await open('https://a.example/', 'cut'))).toBe('123456789a')
    expect(await open('https://a.example/', 'refuse')).toBeNull()
  })

  it.each([{ status: 404, chunks: ['x'] }, { headers: { 'content-encoding': 'gzip' }, chunks: ['x'] }, { status: 204 }])('%j gives nothing', async (answer) => {
    h.answers['https://a.example/'] = answer
    expect(await open('https://a.example/')).toBeNull()
  })

  it('the request gets the caller\'s signal, and an aborted one gives nothing', async () => {
    h.answers['https://a.example/'] = { chunks: ['ok'] }
    const signal = AbortSignal.abort()
    expect(await fetchPublic('https://a.example/', { accept: 'text/html', maxBytes: 10, overflow: 'refuse', signal })).toBeNull()
    expect(h.requests[0].options.signal).toBe(signal)
  })

  it('a connection that fails gives nothing', async () => {
    expect(await open('https://a.example/')).toBeNull()
  })
})
