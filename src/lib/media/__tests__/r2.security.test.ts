// @vitest-environment node
/**
 * Task 1038 (AC9): the server's Cloudflare R2 client.
 *  - SEC-R2-SRV-ONLY: the module starts with `import 'server-only'`, so a client bundle that imports it fails to build, and no `NEXT_PUBLIC_` name is read.
 *  - SEC-R2-SIGN: a presigned PUT address is signed with the `R2_*` values (an independent AWS Signature V4 computation gives the same signature), expires in 300 s, signs
 *    `Content-Type`, `Content-Length` and the `Cache-Control` of the cache policy, and carries neither the secret key nor any other header value in its text.
 *  - SEC-R2-SSRF: every server call goes to `R2_ENDPOINT` only; `keyFromPublicUrl` accepts an address of `R2_PUBLIC_URL` only, in the exact form of a key.
 *  - SEC-1046-R2-MAIL (Task 1046 AC3): the mail functions sign with `R2_MAIL_*` and address `R2_MAIL_BUCKET_NAME` only; the listing functions never use a mail variable; a missing
 *    mail variable throws `R2ConfigError` before any call; a declared or real length above the limit throws `R2TooLargeError` without keeping the body.
 *  - SEC-1047-R2-MAIL-PUT, SEC-1047-R2-MAIL-GET (Task 1047 AC3): `putMailObject` signs a PUT to `R2_MAIL_BUCKET_NAME` with the mail key id and sends `Content-Type`, `Content-Disposition`
 *    and `Cache-Control: private, no-store`; `presignMailGet` signs a GET to the mail bucket with the mail secret, valid 300 s; neither reads a listing variable; a refused key throws before
 *    any call.
 *  - SEC-1048-R2-MAIL-FOLDER (Task 1048 AC2): `deleteMailFolder` lists `mail/<inquiry id>/` of the mail bucket with the mail key id and deletes every listed key, again and again until a
 *    listing is empty; an unreadable listing (a status other than 200, no or a wrong `KeyCount`, HTML, nothing), a key outside the prefix, a failed delete, a folder that never empties, a
 *    bad id and a missing mail variable all throw, the last two before any call; no listing variable is read.
 * The code under test is the real module. The only double is the network (`fetch`). Every value is synthetic.
 */
import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_CONTROL, MAIL_GET_EXPIRES_SECONDS, PRESIGN_EXPIRES_SECONDS, R2ConfigError, R2TooLargeError, deleteMailFolder, deleteMailObjects, deleteObjects, getMailObject, headObject, keyFromPublicUrl, presignMailGet, presignPut, publicUrl, putMailObject, readHead } from '../r2'

const ENV = {
  R2_ACCESS_KEY_ID: 'AKTESTACCESSKEY1038',
  R2_SECRET_ACCESS_KEY: 'test-secret-key-1038-never-real',
  R2_ENDPOINT: 'https://0123456789abcdef.r2.cloudflarestorage.com',
  R2_BUCKET_NAME: 'lero-test-bucket',
  R2_PUBLIC_URL: 'https://media.lero.al',
  R2_ACCOUNT_ID: '0123456789abcdef',
  R2_MAIL_ACCESS_KEY_ID: 'AKTESTMAILKEY1046',
  R2_MAIL_SECRET_ACCESS_KEY: 'test-mail-secret-1046-never-real',
  R2_MAIL_BUCKET_NAME: 'lero-test-mail',
} as const
const OWNER = '22222222-2222-4222-8222-222222222222'
const FOLDER = '44444444-4444-4444-8444-444444444444'
const KEY = `${OWNER}/listings/${FOLDER}/full.webp`

const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) { saved[name] = process.env[name]; process.env[name] = value }
})
afterEach(() => {
  for (const name of Object.keys(ENV)) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name] }
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the module is server-only', () => {
  const source = readFileSync(join(__dirname, '..', 'r2.ts'), 'utf8')
  it("[SEC-R2-SRV-ONLY] starts with import 'server-only'", () => {
    expect(source.split(/\r?\n/)[0]).toBe("import 'server-only'")
  })
  it('[SEC-R2-SRV-ONLY] reads only the server variables, never a NEXT_PUBLIC_ one', () => {
    expect(source).not.toMatch(/NEXT_PUBLIC_/)
    for (const name of Object.keys(ENV).filter((n) => n !== 'R2_ACCOUNT_ID')) expect(source).toContain(name)
  })
})

describe('presignPut', () => {
  const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest()
  /** AWS Signature V4 for a presigned S3 request, written out here, independent of aws4fetch */
  function expectedSignature(url: URL, headers: Record<string, string>): string {
    const query = new URLSearchParams(url.search)
    const amzDate = query.get('X-Amz-Date') as string
    const signedHeaders = (query.get('X-Amz-SignedHeaders') as string).split(';')
    const date = amzDate.slice(0, 8)
    const scope = `${date}/auto/s3/aws4_request`
    const canonicalQuery = [...query.entries()]
      .filter(([k]) => k !== 'X-Amz-Signature')
      .map(([k, v]) => [encodeURIComponent(k), encodeURIComponent(v)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join('&')
    const canonicalHeaders = signedHeaders.map((h) => `${h}:${h === 'host' ? url.host : headers[h]}`).join('\n')
    const canonicalRequest = ['PUT', url.pathname, canonicalQuery, `${canonicalHeaders}\n`, signedHeaders.join(';'), 'UNSIGNED-PAYLOAD'].join('\n')
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')
    const kSigning = hmac(hmac(hmac(hmac(`AWS4${ENV.R2_SECRET_ACCESS_KEY}`, date), 'auto'), 's3'), 'aws4_request')
    return createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  }

  it('[SEC-R2-SIGN] returns an address on R2_ENDPOINT for the bucket and the key, valid 300 seconds, credential of the R2 key id', async () => {
    const url = new URL(await presignPut(KEY, 'image/webp', 1234))
    expect(url.origin).toBe(ENV.R2_ENDPOINT)
    expect(url.pathname).toBe(`/${ENV.R2_BUCKET_NAME}/${KEY}`)
    expect(PRESIGN_EXPIRES_SECONDS).toBe(300)
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300')
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
    expect(url.searchParams.get('X-Amz-Credential')?.startsWith(`${ENV.R2_ACCESS_KEY_ID}/`)).toBe(true)
    expect(url.searchParams.get('X-Amz-Credential')?.endsWith('/auto/s3/aws4_request')).toBe(true)
  })

  it('[SEC-R2-SIGN] the content type, the content length and the cache policy are signed headers', async () => {
    const url = new URL(await presignPut(KEY, 'image/webp', 1234))
    const signed = (url.searchParams.get('X-Amz-SignedHeaders') as string).split(';')
    expect(signed).toEqual(['cache-control', 'content-length', 'content-type', 'host'])
    expect(CACHE_CONTROL).toBe('public, max-age=3600, s-maxage=31536000')
  })

  it('[SEC-R2-SIGN] the signature is the AWS Signature V4 of the R2 secret over those headers (an independent computation agrees)', async () => {
    const url = new URL(await presignPut(KEY, 'image/webp', 1234))
    const headers = { 'cache-control': CACHE_CONTROL, 'content-length': '1234', 'content-type': 'image/webp' }
    expect(url.searchParams.get('X-Amz-Signature')).toBe(expectedSignature(url, headers))
  })

  it.each([
    ['the content length', 'image/webp', 1235],
    ['the content type', 'image/jpeg', 1234],
  ])('[SEC-R2-SIGN] a different %s gives a different signature (so it cannot be changed after signing)', async (_label, type, length) => {
    vi.useFakeTimers({ toFake: ['Date'] })   // the same second, the same key: only the signed header differs
    vi.setSystemTime(new Date('2026-11-25T10:00:00Z'))
    const a = new URL(await presignPut(KEY, 'image/webp', 1234)).searchParams
    const b = new URL(await presignPut(KEY, type, length)).searchParams
    expect(b.get('X-Amz-Date')).toBe(a.get('X-Amz-Date'))
    expect(b.get('X-Amz-Signature')).not.toBe(a.get('X-Amz-Signature'))
  })

  it('[SEC-R2-SIGN] the address never carries the secret key', async () => {
    const text = await presignPut(KEY, 'image/webp', 1234)
    expect(text).not.toContain(ENV.R2_SECRET_ACCESS_KEY)
  })

  it.each(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT', 'R2_BUCKET_NAME'])('[SEC-R2-SIGN] without %s nothing is signed (it throws)', async (name) => {
    delete process.env[name]
    await expect(presignPut(KEY, 'image/webp', 1234)).rejects.toThrow()
  })

  it.each([
    ['a .. segment', `${OWNER}/listings/../x/full.webp`],
    ['a leading slash', `/${KEY}`],
    ['an empty key', ''],
    ['a backslash', `${OWNER}\\listings\\x.webp`],
    ['a query', `${KEY}?x=1`],
    ['a fragment', `${KEY}#x`],
  ])('[SEC-R2-SIGN] refuses a key with %s', async (_label, key) => {
    await expect(presignPut(key, 'image/webp', 1234)).rejects.toThrow()
  })
})

describe('the server calls', () => {
  function stubFetch(handler: (request: Request) => Response | Promise<Response>) {
    const seen: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => { seen.push(input); return handler(input) }))
    return seen
  }

  it('[SEC-R2-SSRF] headObject asks R2_ENDPOINT only, with a HEAD, and returns the length and the type', async () => {
    const seen = stubFetch(() => new Response(null, { status: 200, headers: { 'content-length': '4321', 'content-type': 'image/webp' } }))
    await expect(headObject(KEY)).resolves.toEqual({ contentLength: 4321, contentType: 'image/webp' })
    expect(seen).toHaveLength(1)
    expect(seen[0].method).toBe('HEAD')
    expect(new URL(seen[0].url).origin).toBe(ENV.R2_ENDPOINT)
    expect(new URL(seen[0].url).pathname).toBe(`/${ENV.R2_BUCKET_NAME}/${KEY}`)
    expect(seen[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_ACCESS_KEY_ID}/`)
    expect(seen[0].headers.get('authorization')).not.toContain(ENV.R2_SECRET_ACCESS_KEY)
  })

  it('[SEC-R2-SSRF] headObject answers null for a missing object and throws for any other failure (never "missing" on a guess)', async () => {
    stubFetch(() => new Response(null, { status: 404 }))
    await expect(headObject(KEY)).resolves.toBeNull()
    stubFetch(() => new Response(null, { status: 403 }))
    await expect(headObject(KEY)).rejects.toThrow()
    stubFetch(() => new Response(null, { status: 500 }))
    await expect(headObject(KEY)).rejects.toThrow()
  })

  it('[SEC-R2-SSRF] readHead asks only the first bytes (a ranged GET) and returns them', async () => {
    const seen = stubFetch(() => new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), { status: 206 }))
    const bytes = await readHead(KEY, 16)
    expect(seen[0].method).toBe('GET')
    expect(seen[0].headers.get('range')).toBe('bytes=0-15')
    expect([...bytes]).toEqual([0x52, 0x49, 0x46, 0x46])
  })

  it('[SEC-R2-SSRF] readHead throws when the object cannot be read', async () => {
    stubFetch(() => new Response(null, { status: 404 }))
    await expect(readHead(KEY, 16)).rejects.toThrow()
  })

  it('[SEC-R2-SSRF] deleteObjects sends one DELETE per key to R2_ENDPOINT; a missing object is not a failure; any other failure throws', async () => {
    const seen = stubFetch(() => new Response(null, { status: 204 }))
    await deleteObjects([KEY, `${OWNER}/listings/${FOLDER}/thumb.webp`])
    expect(seen.map((r) => r.method)).toEqual(['DELETE', 'DELETE'])
    expect(seen.map((r) => new URL(r.url).pathname).sort()).toEqual([`/${ENV.R2_BUCKET_NAME}/${KEY}`, `/${ENV.R2_BUCKET_NAME}/${OWNER}/listings/${FOLDER}/thumb.webp`].sort())
    const reversed = stubFetch(() => new Response(null, { status: 204 }))
    await deleteObjects([`${OWNER}/listings/${FOLDER}/thumb.webp`, KEY])
    expect(reversed.map((r) => r.method)).toEqual(['DELETE', 'DELETE'])
    expect(reversed.map((r) => new URL(r.url).pathname).sort()).toEqual([`/${ENV.R2_BUCKET_NAME}/${KEY}`, `/${ENV.R2_BUCKET_NAME}/${OWNER}/listings/${FOLDER}/thumb.webp`].sort())
    stubFetch(() => new Response(null, { status: 404 }))
    await expect(deleteObjects([KEY])).resolves.toBeUndefined()
    stubFetch(() => new Response(null, { status: 403 }))
    await expect(deleteObjects([KEY])).rejects.toThrow()
  })

  it('[SEC-R2-SSRF] deleteObjects with no key calls nothing', async () => {
    const seen = stubFetch(() => new Response(null, { status: 204 }))
    await deleteObjects([])
    expect(seen).toHaveLength(0)
  })

  it('[SEC-R2-SSRF] an error text never carries the secret key', async () => {
    stubFetch(() => new Response('denied', { status: 403 }))
    const error = await headObject(KEY).catch((e: unknown) => e)
    expect(String(error instanceof Error ? error.message : error)).not.toContain(ENV.R2_SECRET_ACCESS_KEY)
  })
})

describe('publicUrl and keyFromPublicUrl', () => {
  it('publicUrl joins R2_PUBLIC_URL and the key', () => {
    expect(publicUrl(KEY)).toBe(`https://media.lero.al/${KEY}`)
    process.env.R2_PUBLIC_URL = 'https://media.lero.al/'
    expect(publicUrl(KEY)).toBe(`https://media.lero.al/${KEY}`)
  })

  it('[SEC-R2-SSRF] keyFromPublicUrl gives the key of an address on R2_PUBLIC_URL', () => {
    expect(keyFromPublicUrl(`https://media.lero.al/${KEY}`)).toBe(KEY)
  })

  it.each([
    ['another host', `https://evil.example/${KEY}`],
    ['a host that only starts like it', `https://media.lero.al.evil.example/${KEY}`],
    ['user-info', `https://media.lero.al@evil.example/${KEY}`],
    ['credentials', `https://user:pw@media.lero.al/${KEY}`],
    ['a port', `https://media.lero.al:8443/${KEY}`],
    ['plain http', `http://media.lero.al/${KEY}`],
    ['a query', `https://media.lero.al/${KEY}?x=1`],
    ['an empty query', `https://media.lero.al/${KEY}?`],
    ['a fragment', `https://media.lero.al/${KEY}#x`],
    ['a .. segment', `https://media.lero.al/${OWNER}/listings/../x/full.webp`],
    ['a . segment', `https://media.lero.al/${OWNER}/./listings/x/full.webp`],
    ['an encoded dot', `https://media.lero.al/${OWNER}/listings/%2e%2e/full.webp`],
    ['an encoded slash', `https://media.lero.al/${OWNER}%2flistings/x/full.webp`],
    ['an encoded backslash', `https://media.lero.al/${OWNER}%5clistings/full.webp`],
    ['a backslash', `https://media.lero.al/${OWNER}\\listings\\full.webp`],
    ['an empty segment', `https://media.lero.al/${OWNER}//listings/full.webp`],
    ['no key', 'https://media.lero.al/'],
    ['no key and no slash', 'https://media.lero.al'],
    ['a data address', 'data:image/svg+xml;base64,PHN2Zz4='],
    ['a javascript address', 'javascript:alert(1)'],
    ['a relative path', `/${KEY}`],
    ['text that is not an address', 'not a url'],
  ])('[SEC-R2-SSRF] keyFromPublicUrl refuses %s', (_label, url) => {
    expect(keyFromPublicUrl(url)).toBeNull()
  })

  it.each([[null], [undefined], [5], [{}], [['x']]])('[SEC-R2-SSRF] keyFromPublicUrl refuses the non-string %j', (value) => {
    expect(keyFromPublicUrl(value as never)).toBeNull()
  })

  it('[SEC-R2-SSRF] without R2_PUBLIC_URL no address is accepted', () => {
    delete process.env.R2_PUBLIC_URL
    expect(keyFromPublicUrl(`https://media.lero.al/${KEY}`)).toBeNull()
  })
})

describe('the mail bucket (Task 1046)', () => {
  const MAIL_KEY = 'inbound/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b.eml'
  const MAIL_VARIABLES = ['R2_MAIL_ACCESS_KEY_ID', 'R2_MAIL_SECRET_ACCESS_KEY', 'R2_MAIL_BUCKET_NAME'] as const
  const LISTING_VARIABLES = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'] as const

  function stubFetch(handler: (request: Request) => Response | Promise<Response>) {
    const seen: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => { seen.push(input); return handler(input) }))
    return seen
  }

  /** a body of `chunks` chunks of `size` bytes that counts what was pulled from it and whether it was cancelled */
  function countedBody(chunks: number, size: number) {
    const state = { pulled: 0, cancelled: false }
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (state.pulled >= chunks) { controller.close(); return }
        state.pulled += 1
        controller.enqueue(new Uint8Array(size))
      },
      cancel() { state.cancelled = true },
    }, { highWaterMark: 0 })
    return { body, state }
  }

  it('[SEC-1046-R2-MAIL] getMailObject GETs the key from R2_MAIL_BUCKET_NAME on R2_ENDPOINT with the mail key id and returns the bytes', async () => {
    const seen = stubFetch(() => new Response(new TextEncoder().encode('RAW-MIME'), { status: 200 }))
    const bytes = await getMailObject(MAIL_KEY, 100)
    expect(new TextDecoder().decode(bytes as Uint8Array)).toBe('RAW-MIME')
    expect(seen).toHaveLength(1)
    expect(seen[0].method).toBe('GET')
    expect(new URL(seen[0].url).origin).toBe(ENV.R2_ENDPOINT)
    expect(new URL(seen[0].url).pathname).toBe(`/${ENV.R2_MAIL_BUCKET_NAME}/${MAIL_KEY}`)
    expect(seen[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_MAIL_ACCESS_KEY_ID}/`)
    expect(seen[0].headers.get('authorization')).not.toContain(ENV.R2_ACCESS_KEY_ID)
  })

  it('[SEC-1046-R2-MAIL] the mail signature comes from R2_MAIL_SECRET_ACCESS_KEY and never from the listing secret', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-25T10:00:00Z'))
    const seen = stubFetch(() => new Response(new Uint8Array(1), { status: 200 }))
    await getMailObject(MAIL_KEY, 100)
    process.env.R2_SECRET_ACCESS_KEY = 'another-listing-secret'
    await getMailObject(MAIL_KEY, 100)
    process.env.R2_MAIL_SECRET_ACCESS_KEY = 'another-mail-secret'
    await getMailObject(MAIL_KEY, 100)
    const [a, b, c] = seen.map((r) => r.headers.get('authorization'))
    expect(b).toBe(a)
    expect(c).not.toBe(a)
  })

  it('[SEC-1046-R2-MAIL] the mail functions work without the listing variables', async () => {
    for (const name of LISTING_VARIABLES) delete process.env[name]
    const seen = stubFetch(() => new Response(new Uint8Array(1), { status: 200 }))
    await expect(getMailObject(MAIL_KEY, 100)).resolves.toHaveLength(1)
    await expect(deleteMailObjects([MAIL_KEY])).resolves.toBeUndefined()
    expect(seen).toHaveLength(2)
  })

  it('[SEC-1046-R2-MAIL] the listing functions never use a mail variable: without the listing variables they throw and call nothing', async () => {
    for (const name of LISTING_VARIABLES) delete process.env[name]
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    await expect(presignPut(KEY, 'image/webp', 1234)).rejects.toBeInstanceOf(R2ConfigError)
    await expect(headObject(KEY)).rejects.toBeInstanceOf(R2ConfigError)
    await expect(readHead(KEY, 16)).rejects.toBeInstanceOf(R2ConfigError)
    await expect(deleteObjects([KEY])).rejects.toBeInstanceOf(R2ConfigError)
    expect(seen).toHaveLength(0)
  })

  it('[SEC-1046-R2-MAIL] the listing functions keep the listing key id and bucket while the mail variables are set', async () => {
    const seen = stubFetch(() => new Response(null, { status: 204 }))
    await deleteObjects([KEY])
    expect(new URL(seen[0].url).pathname).toBe(`/${ENV.R2_BUCKET_NAME}/${KEY}`)
    expect(seen[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_ACCESS_KEY_ID}/`)
  })

  it.each([...MAIL_VARIABLES, 'R2_ENDPOINT'])('[SEC-1046-R2-MAIL] without %s the mail functions throw R2ConfigError before any call', async (name) => {
    delete process.env[name]
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    await expect(getMailObject(MAIL_KEY, 100)).rejects.toBeInstanceOf(R2ConfigError)
    await expect(deleteMailObjects([MAIL_KEY])).rejects.toBeInstanceOf(R2ConfigError)
    expect(seen).toHaveLength(0)
  })

  it('[SEC-1046-R2-MAIL] getMailObject answers null for a missing object and throws for any other failure', async () => {
    stubFetch(() => new Response(null, { status: 404 }))
    await expect(getMailObject(MAIL_KEY, 100)).resolves.toBeNull()
    stubFetch(() => new Response(null, { status: 403 }))
    await expect(getMailObject(MAIL_KEY, 100)).rejects.toThrow()
  })

  it('[SEC-1046-R2-MAIL] a declared length above the limit throws R2TooLargeError without reading the body', async () => {
    const { body, state } = countedBody(10, 64)
    stubFetch(() => new Response(body, { status: 200, headers: { 'content-length': '101' } }))
    await expect(getMailObject(MAIL_KEY, 100)).rejects.toBeInstanceOf(R2TooLargeError)
    expect(state.pulled).toBe(0)
    expect(state.cancelled).toBe(true)
  })

  it('[SEC-1046-R2-MAIL] a real length above the limit throws R2TooLargeError and stops reading; exactly the limit is returned', async () => {
    const over = countedBody(1000, 64)
    stubFetch(() => new Response(over.body, { status: 200 }))
    await expect(getMailObject(MAIL_KEY, 100)).rejects.toBeInstanceOf(R2TooLargeError)
    expect(over.state.pulled).toBeLessThanOrEqual(3)
    expect(over.state.cancelled).toBe(true)
    const edge = countedBody(2, 50)
    stubFetch(() => new Response(edge.body, { status: 200 }))
    await expect(getMailObject(MAIL_KEY, 100)).resolves.toHaveLength(100)
  })

  it('[SEC-1046-R2-MAIL] deleteMailObjects sends one DELETE per key to the mail bucket with the mail key id; a missing object is not a failure; any other failure throws', async () => {
    const seen = stubFetch(() => new Response(null, { status: 204 }))
    await deleteMailObjects([MAIL_KEY])
    expect(seen.map((r) => r.method)).toEqual(['DELETE'])
    expect(new URL(seen[0].url).origin).toBe(ENV.R2_ENDPOINT)
    expect(new URL(seen[0].url).pathname).toBe(`/${ENV.R2_MAIL_BUCKET_NAME}/${MAIL_KEY}`)
    expect(seen[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_MAIL_ACCESS_KEY_ID}/`)
    stubFetch(() => new Response(null, { status: 404 }))
    await expect(deleteMailObjects([MAIL_KEY])).resolves.toBeUndefined()
    stubFetch(() => new Response(null, { status: 403 }))
    await expect(deleteMailObjects([MAIL_KEY])).rejects.toThrow()
  })

  it.each([['a .. segment', 'inbound/../x.eml'], ['a leading slash', `/${MAIL_KEY}`], ['an empty key', '']])('[SEC-1046-R2-MAIL] the mail functions refuse a key with %s and call nothing', async (_l, key) => {
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    await expect(getMailObject(key, 100)).rejects.toThrow()
    await expect(deleteMailObjects([key])).rejects.toThrow()
    expect(seen).toHaveLength(0)
  })
})

describe('the stored attachments of received mail (Task 1047)', () => {
  const FILE_KEY = 'mail/3f1c2a54-9d0e-4c43-8d7a-0e5b1a6c7d21/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b'
  const LISTING_VARIABLES = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'] as const
  const OPTIONS = { contentType: 'application/pdf', contentDisposition: `inline; filename="plan.pdf"; filename*=UTF-8''plan.pdf` }
  const BYTES = new TextEncoder().encode('%PDF-1.7 synthetic')

  function stubFetch(handler: (request: Request) => Response | Promise<Response>) {
    const seen: { request: Request; body: Uint8Array }[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => { seen.push({ request: input, body: new Uint8Array(await input.clone().arrayBuffer()) }); return handler(input) }))
    return seen
  }

  const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest()
  /** AWS Signature V4 of a presigned GET with the MAIL secret, written out here, independent of aws4fetch: a PUT or a listing signature never equals it */
  function expectedGetSignature(url: URL): string {
    const query = new URLSearchParams(url.search)
    const amzDate = query.get('X-Amz-Date') as string
    const date = amzDate.slice(0, 8)
    const canonicalQuery = [...query.entries()]
      .filter(([k]) => k !== 'X-Amz-Signature')
      .map(([k, v]) => [encodeURIComponent(k), encodeURIComponent(v)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join('&')
    const canonicalRequest = ['GET', url.pathname, canonicalQuery, `host:${url.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, `${date}/auto/s3/aws4_request`, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')
    const kSigning = hmac(hmac(hmac(hmac(`AWS4${ENV.R2_MAIL_SECRET_ACCESS_KEY}`, date), 'auto'), 's3'), 'aws4_request')
    return createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  }

  it('[SEC-1047-R2-MAIL-PUT] putMailObject PUTs the bytes to R2_MAIL_BUCKET_NAME on R2_ENDPOINT with the mail key id, the type, the disposition and private, no-store', async () => {
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    await putMailObject(FILE_KEY, BYTES, OPTIONS)
    expect(seen).toHaveLength(1)
    const { request, body } = seen[0]
    expect(request.method).toBe('PUT')
    expect(new URL(request.url).origin).toBe(ENV.R2_ENDPOINT)
    expect(new URL(request.url).pathname).toBe(`/${ENV.R2_MAIL_BUCKET_NAME}/${FILE_KEY}`)
    expect(request.headers.get('content-type')).toBe(OPTIONS.contentType)
    expect(request.headers.get('content-disposition')).toBe(OPTIONS.contentDisposition)
    expect(request.headers.get('cache-control')).toBe('private, no-store')
    expect(request.headers.get('authorization')).toContain(`Credential=${ENV.R2_MAIL_ACCESS_KEY_ID}/`)
    expect(request.headers.get('authorization')).not.toContain(ENV.R2_ACCESS_KEY_ID)
    expect([...body]).toEqual([...BYTES])
  })

  it('[SEC-1047-R2-MAIL-PUT] a non-2xx answer throws', async () => {
    for (const status of [403, 404, 500]) {
      stubFetch(() => new Response(null, { status }))
      await expect(putMailObject(FILE_KEY, BYTES, OPTIONS), String(status)).rejects.toThrow()
    }
  })

  it('[SEC-1047-R2-MAIL-GET] presignMailGet gives a GET address on R2_ENDPOINT for the mail bucket and the key, valid 300 seconds, signed with the mail secret', async () => {
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    const url = new URL(await presignMailGet(FILE_KEY))
    expect(seen).toHaveLength(0)
    expect(url.origin).toBe(ENV.R2_ENDPOINT)
    expect(url.pathname).toBe(`/${ENV.R2_MAIL_BUCKET_NAME}/${FILE_KEY}`)
    expect(MAIL_GET_EXPIRES_SECONDS).toBe(300)
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300')
    expect(url.searchParams.get('X-Amz-Credential')?.startsWith(`${ENV.R2_MAIL_ACCESS_KEY_ID}/`)).toBe(true)
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host')
    expect(url.searchParams.get('X-Amz-Signature')).toBe(expectedGetSignature(url))
    expect(url.toString()).not.toContain(ENV.R2_MAIL_SECRET_ACCESS_KEY)
  })

  it('[SEC-1047-R2-MAIL-PUT] [SEC-1047-R2-MAIL-GET] neither reads a listing variable: both work without them', async () => {
    for (const name of LISTING_VARIABLES) delete process.env[name]
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    await expect(putMailObject(FILE_KEY, BYTES, OPTIONS)).resolves.toBeUndefined()
    await expect(presignMailGet(FILE_KEY)).resolves.toContain(ENV.R2_MAIL_BUCKET_NAME)
    expect(seen).toHaveLength(1)
  })

  it.each(['R2_MAIL_ACCESS_KEY_ID', 'R2_MAIL_SECRET_ACCESS_KEY', 'R2_MAIL_BUCKET_NAME', 'R2_ENDPOINT'])('[SEC-1047-R2-MAIL-PUT] without %s both throw R2ConfigError before any call', async (name) => {
    delete process.env[name]
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    await expect(putMailObject(FILE_KEY, BYTES, OPTIONS)).rejects.toBeInstanceOf(R2ConfigError)
    await expect(presignMailGet(FILE_KEY)).rejects.toBeInstanceOf(R2ConfigError)
    expect(seen).toHaveLength(0)
  })

  it.each([
    ['a .. segment', 'mail/../x'],
    ['a leading slash', `/${FILE_KEY}`],
    ['an empty key', ''],
    ['a query', `${FILE_KEY}?x=1`],
    ['a backslash', 'mail\\x'],
  ])('[SEC-1047-R2-MAIL-PUT] [SEC-1047-R2-MAIL-GET] a key with %s throws before any call', async (_label, key) => {
    const seen = stubFetch(() => new Response(null, { status: 200 }))
    await expect(putMailObject(key, BYTES, OPTIONS)).rejects.toThrow('R2 key refused')
    await expect(presignMailGet(key)).rejects.toThrow('R2 key refused')
    expect(seen).toHaveLength(0)
  })
})

describe('the folder of a conversation in the mail bucket (Task 1048)', () => {
  const INQUIRY = '3f1c2a54-9d0e-4c43-8d7a-0e5b1a6c7d21'
  const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'
  const PREFIX = `mail/${INQUIRY}/`
  const LISTING_VARIABLES = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'] as const
  const MAIL_VARIABLES = ['R2_MAIL_ACCESS_KEY_ID', 'R2_MAIL_SECRET_ACCESS_KEY', 'R2_MAIL_BUCKET_NAME'] as const
  const fileKey = (n: number) => `${PREFIX}00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

  /** an S3 ListObjectsV2 answer as Cloudflare writes it: the keys, their number as KeyCount */
  function listing(keys: string[], count: number = keys.length): string {
    const contents = keys.map((key) => `<Contents><Key>${key}</Key><Size>10</Size></Contents>`).join('')
    return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${ENV.R2_MAIL_BUCKET_NAME}</Name><Prefix>${PREFIX}</Prefix><KeyCount>${count}</KeyCount><MaxKeys>100</MaxKeys><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`
  }

  /** a bucket that holds `files` and answers a listing (the first 100 keys) and a DELETE; `deleted` is what it was asked to delete */
  function bucket(files: string[], options: { listStatus?: number; deleteStatus?: number; neverEmpties?: boolean } = {}) {
    const calls: Request[] = []
    const deleted: string[] = []
    let held = [...files]
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      calls.push(input)
      const url = new URL(input.url)
      if (input.method === 'GET') {
        if (options.listStatus && options.listStatus !== 200) return new Response('', { status: options.listStatus })
        return new Response(listing(held.slice(0, 100)), { status: 200 })
      }
      if (input.method === 'DELETE') {
        if (options.deleteStatus) return new Response(null, { status: options.deleteStatus })
        const key = url.pathname.slice(`/${ENV.R2_MAIL_BUCKET_NAME}/`.length)
        deleted.push(key)
        if (!options.neverEmpties) held = held.filter((k) => k !== key)
        return new Response(null, { status: 204 })
      }
      return new Response(null, { status: 405 })
    }))
    return { calls, deleted, listings: () => calls.filter((r) => r.method === 'GET') }
  }

  function answers(handler: () => Response) {
    const calls: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => { calls.push(input); return handler() }))
    return calls
  }

  it('[SEC-1048-R2-MAIL-FOLDER] lists the folder of the mail bucket with the mail key id and the prefix, deletes every listed key, and lists again until a listing is empty', async () => {
    const files = [fileKey(1), fileKey(2), fileKey(3)]
    const { calls, deleted, listings } = bucket(files)
    await expect(deleteMailFolder(INQUIRY)).resolves.toBeUndefined()
    const first = new URL(listings()[0].url)
    expect(first.origin).toBe(ENV.R2_ENDPOINT)
    expect(first.pathname).toBe(`/${ENV.R2_MAIL_BUCKET_NAME}`)
    expect(first.searchParams.get('list-type')).toBe('2')
    expect(first.searchParams.get('max-keys')).toBe('100')
    expect(first.searchParams.get('prefix')).toBe(PREFIX)
    expect(listings()[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_MAIL_ACCESS_KEY_ID}/`)
    expect(listings()[0].headers.get('authorization')).not.toContain(ENV.R2_ACCESS_KEY_ID)
    expect(calls.every((r) => new URL(r.url).origin === ENV.R2_ENDPOINT)).toBe(true)
    expect([...deleted].sort()).toEqual(files)
    expect(listings()).toHaveLength(2)   // the second listing proves the folder empty
    expect(calls.at(-1)?.method).toBe('GET')
  })

  it('[SEC-1048-R2-MAIL-FOLDER] an empty folder is one listing and no delete', async () => {
    const { calls } = bucket([])
    await expect(deleteMailFolder(INQUIRY)).resolves.toBeUndefined()
    expect(calls.map((r) => r.method)).toEqual(['GET'])
  })

  it('[SEC-1048-R2-MAIL-FOLDER] 250 files in three listings are all deleted', async () => {
    const files = Array.from({ length: 250 }, (_, i) => fileKey(i + 1))
    const { deleted, listings } = bucket(files)
    await expect(deleteMailFolder(INQUIRY)).resolves.toBeUndefined()
    expect([...deleted].sort()).toEqual(files)
    expect(listings()).toHaveLength(4)   // 100 + 100 + 50, then the empty one
  })

  it('[SEC-1048-R2-MAIL-FOLDER] a file that appears while the folder is emptied is deleted by the next round', async () => {
    const late = fileKey(9)
    const deleted: string[] = []
    let held = [fileKey(1)]
    let rounds = 0
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      if (input.method === 'GET') {
        rounds += 1
        if (rounds === 2) held = [...held, late]
        return new Response(listing(held), { status: 200 })
      }
      const key = new URL(input.url).pathname.slice(`/${ENV.R2_MAIL_BUCKET_NAME}/`.length)
      deleted.push(key)
      held = held.filter((k) => k !== key)
      return new Response(null, { status: 204 })
    }))
    await deleteMailFolder(INQUIRY)
    expect(deleted).toEqual([fileKey(1), late])
  })

  it.each([
    ['a status other than 200', () => new Response(listing([]), { status: 403 })],
    ['a status 500', () => new Response(listing([]), { status: 500 })],
    ['a missing KeyCount', () => new Response('<ListBucketResult><Name>x</Name></ListBucketResult>', { status: 200 })],
    ['two KeyCount elements', () => new Response('<ListBucketResult><KeyCount>0</KeyCount><KeyCount>0</KeyCount></ListBucketResult>', { status: 200 })],
    ['a KeyCount that is not a number', () => new Response('<ListBucketResult><KeyCount>none</KeyCount></ListBucketResult>', { status: 200 })],
    ['a KeyCount that differs from the keys', () => new Response(listing([fileKey(1)], 0), { status: 200 })],
    ['a KeyCount above the keys', () => new Response(listing([], 3), { status: 200 })],
    ['an HTML body', () => new Response('<html><body>Service unavailable</body></html>', { status: 200 })],
    ['an empty body', () => new Response('', { status: 200 })],
  ])('[SEC-1048-R2-MAIL-FOLDER] %s is unreadable: it throws, never "empty", and nothing is deleted', async (_label, handler) => {
    const calls = answers(handler)
    await expect(deleteMailFolder(INQUIRY)).rejects.toThrow()
    expect(calls.every((r) => r.method === 'GET')).toBe(true)
  })

  it('[SEC-1048-R2-MAIL-FOLDER] a key outside the prefix throws and nothing of that round is deleted', async () => {
    const calls = answers(() => new Response(listing([fileKey(1), `mail/${OTHER}/00000000-0000-4000-8000-000000000001`]), { status: 200 }))
    await expect(deleteMailFolder(INQUIRY)).rejects.toThrow()
    expect(calls.map((r) => r.method)).toEqual(['GET'])
  })

  it.each([
    ['the prefix without the closing slash', `mail/${INQUIRY}x/00000000-0000-4000-8000-000000000001`],
    ['a key of another folder', 'inbound/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b.eml'],
    ['a key with a .. segment', `${PREFIX}../x`],
    ['the folder itself', PREFIX],
  ])('[SEC-1048-R2-MAIL-FOLDER] a listed key that is %s throws before any delete', async (_label, key) => {
    const calls = answers(() => new Response(listing([fileKey(1), key]), { status: 200 }))
    await expect(deleteMailFolder(INQUIRY)).rejects.toThrow()
    expect(calls.map((r) => r.method)).toEqual(['GET'])
  })

  it('[SEC-1048-R2-MAIL-FOLDER] a failed delete throws', async () => {
    bucket([fileKey(1)], { deleteStatus: 403 })
    await expect(deleteMailFolder(INQUIRY)).rejects.toThrow()
  })

  it('[SEC-1048-R2-MAIL-FOLDER] a folder that never empties throws after 20 rounds', async () => {
    const { listings, deleted } = bucket([fileKey(1)], { neverEmpties: true })
    await expect(deleteMailFolder(INQUIRY)).rejects.toThrow()
    expect(listings()).toHaveLength(20)
    expect(deleted).toHaveLength(20)
  })

  it('[SEC-1048-R2-MAIL-FOLDER] an error text holds neither a key nor the id', async () => {
    const reasons: string[] = []
    for (const handler of [
      () => new Response(listing([`mail/${OTHER}/00000000-0000-4000-8000-000000000001`]), { status: 200 }),
      () => new Response(listing([fileKey(1)], 0), { status: 200 }),
      () => new Response('', { status: 403 }),
    ]) {
      answers(handler)
      const error = await deleteMailFolder(INQUIRY).catch((e: unknown) => e)
      reasons.push(String(error instanceof Error ? error.message : error))
    }
    bucket([fileKey(1)], { deleteStatus: 403 })
    const failed = await deleteMailFolder(INQUIRY).catch((e: unknown) => e)
    reasons.push(String(failed instanceof Error ? failed.message : failed))
    for (const text of reasons) {
      expect(text).not.toContain(INQUIRY)
      expect(text).not.toContain(OTHER)
      expect(text).not.toContain('00000000-0000-4000')
      expect(text).not.toContain(ENV.R2_MAIL_SECRET_ACCESS_KEY)
    }
  })

  it.each([
    ['an empty id', ''],
    ['an upper-case id', INQUIRY.toUpperCase()],
    ['text that is not a UUID', 'not-a-uuid'],
    ['an id with a trailing slash', `${INQUIRY}/`],
    ['an id with a path', `${INQUIRY}/../${OTHER}`],
    ['an id with a query', `${INQUIRY}?x=1`],
    ['a number', 5 as unknown as string],
    ['nothing', undefined as unknown as string],
  ])('[SEC-1048-R2-MAIL-FOLDER] %s throws before any call', async (_label, id) => {
    const calls = answers(() => new Response(listing([]), { status: 200 }))
    await expect(deleteMailFolder(id)).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it.each([...MAIL_VARIABLES, 'R2_ENDPOINT'])('[SEC-1048-R2-MAIL-FOLDER] without %s it throws R2ConfigError before any call', async (name) => {
    delete process.env[name]
    const calls = answers(() => new Response(listing([]), { status: 200 }))
    await expect(deleteMailFolder(INQUIRY)).rejects.toBeInstanceOf(R2ConfigError)
    expect(calls).toHaveLength(0)
  })

  it('[SEC-1048-R2-MAIL-FOLDER] no listing variable is read: it works without them', async () => {
    for (const name of LISTING_VARIABLES) delete process.env[name]
    const { deleted } = bucket([fileKey(1)])
    await expect(deleteMailFolder(INQUIRY)).resolves.toBeUndefined()
    expect(deleted).toEqual([fileKey(1)])
  })
})
