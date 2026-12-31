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
 *  - SEC-1049-R2-LIST (Task 1049 AC4): `listMailFolders` lists the mail bucket with the mail key id, the prefix `mail/` and 1,000 keys, reads further pages by `start-after`, gives each folder its
 *    newest file date, skips a key that is not `mail/<uuid>/<name>`, stops at 20 pages without the folder of the last key (`complete` false), and throws on every page it cannot read in every
 *    part (a status other than 200, HTML, nothing, a missing or doubled `IsTruncated`, a missing or unreadable date, a truncated page without a key, a key outside `mail/`) or without a
 *    mail variable (before any call); no error text holds a key or an id.
 *  - SEC-1239-R2-CHAT (Task 1239 AC4): `deleteChatFolder` and `listChatFolders` ask the mail bucket for keys under `chat/` only, with the mail key id and the limits and checks of the two mail
 *    functions; a folder id that is not a lower-case UUID throws before any call; a listed key outside the root or the folder throws.
 *  - SEC-1278-R2-PHOTOS (Task 1278 AC10): `listPhotoPage` asks the listing bucket with the listing key id for one page of 1,000 keys, after the given key; only a `full` or `thumb`
 *    of a listing photo is returned, every other key (a brand file, one with a space) is skipped and is no error; a page that cannot be read in every part throws.
 * The code under test is the real module. The only double is the network (`fetch`). Every value is synthetic.
 */
import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_CONTROL, MAIL_GET_EXPIRES_SECONDS, PRESIGN_EXPIRES_SECONDS, R2ConfigError, R2TooLargeError, deleteChatFolder, deleteMailFolder, deleteMailObjects, deleteObjects, getMailObject, headObject, keyFromPublicUrl, listChatFolders, listMailFolders, listPhotoPage, presignMailGet, presignPut, publicUrl, putMailObject, readHead } from '../r2'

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

  it('[SEC-R2-SIGN] the content type, the content length, the cache policy and "only when there is no such file" are signed headers, so an address stores one file once (Task 1245)', async () => {
    const url = new URL(await presignPut(KEY, 'image/webp', 1234))
    const signed = (url.searchParams.get('X-Amz-SignedHeaders') as string).split(';')
    expect(signed).toEqual(['cache-control', 'content-length', 'content-type', 'host', 'if-none-match'])
    expect(CACHE_CONTROL).toBe('public, max-age=3600, s-maxage=31536000')
  })

  it('[SEC-R2-SIGN] the signature is the AWS Signature V4 of the R2 secret over those headers (an independent computation agrees)', async () => {
    const url = new URL(await presignPut(KEY, 'image/webp', 1234))
    const headers = { 'cache-control': CACHE_CONTROL, 'content-length': '1234', 'content-type': 'image/webp', 'if-none-match': '*' }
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

  it('[SEC-1245-PHOTO-LOCATION] readHead takes the whole of the largest listing photo, 819 200 bytes, and refuses a longer range with no request', async () => {
    const seen = stubFetch(() => new Response(new Uint8Array(4), { status: 206 }))
    await readHead(KEY, 819_200)
    expect(seen[0].headers.get('range')).toBe('bytes=0-819199')
    for (const length of [0, -1, 1.5, 819_201]) await expect(readHead(KEY, length)).rejects.toThrow('R2 range refused')
    expect(seen).toHaveLength(1)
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
    vi.stubGlobal('fetch', vi.fn(async (input: Request | string, init?: RequestInit) => {
      const request = new Request(input, init)
      seen.push({ request, body: new Uint8Array(await request.clone().arrayBuffer()) })
      return handler(request)
    }))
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

  it('[SEC-1047-R2-MAIL-PUT] the length of the file reaches R2 through the fetch of Next.js, which sends the body of a Request without one (R2: 411 MissingContentLength)', async () => {
    const lengths: (number | null)[] = []
    // `next/dist/server/lib/patch-fetch.js` builds a Request again from its body stream, whose length is unknown; an address with its init goes on as it is
    vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
      const length = input instanceof Request ? null : (init?.body as Uint8Array).byteLength
      lengths.push(length)
      return new Response(null, { status: length === null ? 411 : 200 })
    })
    await expect(putMailObject(FILE_KEY, BYTES, OPTIONS)).resolves.toBeUndefined()
    expect(lengths).toEqual([BYTES.length])
  })

  it('[SEC-1047-R2-MAIL-PUT] a busy bucket is asked again, three times in all, and a refusal is not', async () => {
    const answers = [503, 429, 200]
    const busy = stubFetch(() => new Response(null, { status: answers.shift() }))
    await expect(putMailObject(FILE_KEY, BYTES, OPTIONS)).resolves.toBeUndefined()
    expect(busy).toHaveLength(3)
    for (const [status, calls] of [[503, 3], [403, 1]] as const) {
      const seen = stubFetch(() => new Response(null, { status }))
      await expect(putMailObject(FILE_KEY, BYTES, OPTIONS), String(status)).rejects.toThrow(`R2 PUT failed: ${status}`)
      expect(seen, String(status)).toHaveLength(calls)
    }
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

describe('the folders of the mail bucket (Task 1049)', () => {
  const uid = (n: number) => `1111111${n % 10}-0000-4000-8000-${String(n).padStart(12, '0')}`
  const key = (folder: number, file = 1) => `mail/${uid(folder)}/00000000-0000-4000-8000-${String(file).padStart(12, '0')}`
  const LISTING_VARIABLES = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'] as const
  const MAIL_VARIABLES = ['R2_MAIL_ACCESS_KEY_ID', 'R2_MAIL_SECRET_ACCESS_KEY', 'R2_MAIL_BUCKET_NAME'] as const
  const DATE = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`
  const MS = (day: number) => Date.parse(DATE(day))

  interface Entry { key: string; modified?: string }
  /** one ListObjectsV2 page as Cloudflare writes it: `Contents` with a key and a date, the key count and `IsTruncated` */
  function page(entries: Entry[], truncated: boolean | string | null = false, count: number = entries.length, extra = ''): string {
    const contents = entries.map((e) => `<Contents><Key>${e.key}</Key>${e.modified === undefined ? '' : `<LastModified>${e.modified}</LastModified>`}<Size>10</Size></Contents>`).join('')
    const flag = truncated === null ? '' : `<IsTruncated>${truncated}</IsTruncated>`
    return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${ENV.R2_MAIL_BUCKET_NAME}</Name><Prefix>mail/</Prefix><KeyCount>${count}</KeyCount><MaxKeys>1000</MaxKeys>${flag}${contents}${extra}</ListBucketResult>`
  }
  const entry = (folder: number, file: number, day: number): Entry => ({ key: key(folder, file), modified: DATE(day) })

  /** the bucket answers the listed pages one after another and records every request */
  function pages(bodies: string[], status = 200) {
    const calls: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      calls.push(input)
      return new Response(bodies[Math.min(calls.length - 1, bodies.length - 1)], { status })
    }))
    return calls
  }
  function answers(handler: () => Response) {
    const calls: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => { calls.push(input); return handler() }))
    return calls
  }

  it('[SEC-1049-R2-LIST] asks the mail bucket with the mail key id, the prefix mail/ and 1000 keys, and groups the keys by folder with the newest date', async () => {
    const calls = pages([page([entry(1, 1, 3), entry(1, 2, 9), entry(2, 1, 5)])])
    const result = await listMailFolders()
    expect(result).toEqual({ folders: [{ id: uid(1), newest: MS(9) }, { id: uid(2), newest: MS(5) }], complete: true })
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0].url)
    expect(calls[0].method).toBe('GET')
    expect(url.origin).toBe(ENV.R2_ENDPOINT)
    expect(url.pathname).toBe(`/${ENV.R2_MAIL_BUCKET_NAME}`)
    expect(url.searchParams.get('list-type')).toBe('2')
    expect(url.searchParams.get('max-keys')).toBe('1000')
    expect(url.searchParams.get('prefix')).toBe('mail/')
    expect(url.searchParams.has('start-after')).toBe(false)
    expect(calls[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_MAIL_ACCESS_KEY_ID}/`)
    expect(calls[0].headers.get('authorization')).not.toContain(ENV.R2_ACCESS_KEY_ID)
  })

  it('[SEC-1049-R2-LIST] three pages are read by start-after, the last key of the page before; newest holds over two pages too', async () => {
    const calls = pages([
      page([entry(1, 1, 3), entry(1, 2, 4)], true),
      page([entry(1, 3, 12), entry(2, 1, 6)], 'true'),
      page([entry(3, 1, 7)], false),
    ])
    const result = await listMailFolders()
    expect(result).toEqual({ folders: [{ id: uid(1), newest: MS(12) }, { id: uid(2), newest: MS(6) }, { id: uid(3), newest: MS(7) }], complete: true })
    expect(calls).toHaveLength(3)
    expect(new URL(calls[1].url).searchParams.get('start-after')).toBe(key(1, 2))
    expect(new URL(calls[2].url).searchParams.get('start-after')).toBe(key(2, 1))
    for (const call of calls) expect(new URL(call.url).searchParams.get('prefix')).toBe('mail/')
  })

  it('[SEC-1049-R2-LIST] an empty bucket gives no folder and complete true', async () => {
    const calls = pages([page([])])
    await expect(listMailFolders()).resolves.toEqual({ folders: [], complete: true })
    expect(calls).toHaveLength(1)
  })

  it.each([
    ['an upper-case folder id', 'mail/AAAAAAAA-0000-4000-8000-000000000001/file'],
    ['a folder name that is not an id', 'mail/not-a-folder/file'],
    ['a key directly under mail/', 'mail/file'],
    ['a key with an id and no name', `mail/${uid(1)}`],
    ['an id that is too short', `mail/${uid(1).slice(1)}/file`],
  ])('[SEC-1049-R2-LIST] a key with %s is skipped, the folders around it are kept', async (_label, other) => {
    pages([page([entry(2, 1, 4), { key: other, modified: DATE(20) }, entry(3, 1, 5)])])
    await expect(listMailFolders()).resolves.toEqual({ folders: [{ id: uid(2), newest: MS(4) }, { id: uid(3), newest: MS(5) }], complete: true })
  })

  it('[SEC-1049-R2-LIST] the 20th page, when still truncated, gives complete false and leaves out the folder of its last key', async () => {
    const calls: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      calls.push(input)
      const n = calls.length
      if (n < 20) return new Response(page([entry(n, 1, 3)], true), { status: 200 })
      return new Response(page([entry(20, 1, 3), entry(21, 1, 4), entry(21, 2, 5)], true), { status: 200 })
    }))
    const result = await listMailFolders()
    expect(calls).toHaveLength(20)
    expect(result.complete).toBe(false)
    expect(result.folders.map((f) => f.id)).toEqual([...Array.from({ length: 20 }, (_, i) => uid(i + 1))])
    expect(result.folders.some((f) => f.id === uid(21))).toBe(false)
  })

  it('[SEC-1049-R2-LIST] a folder is also left out when its earlier file was on an earlier page of the 20 and its last file closes the 20th', async () => {
    const calls: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      calls.push(input)
      const n = calls.length
      return new Response(page([entry(n === 20 ? 5 : n, 1, 3)], true), { status: 200 })
    }))
    const result = await listMailFolders()
    expect(result.complete).toBe(false)
    expect(result.folders.some((f) => f.id === uid(5))).toBe(false)
  })

  it.each([
    ['a status 403', () => new Response(page([entry(1, 1, 3)]), { status: 403 })],
    ['a status 500', () => new Response(page([entry(1, 1, 3)]), { status: 500 })],
    ['an HTML body', () => new Response('<html><body>Service unavailable</body></html>', { status: 200 })],
    ['an empty body', () => new Response('', { status: 200 })],
    ['a missing IsTruncated', () => new Response(page([entry(1, 1, 3)], null), { status: 200 })],
    ['a doubled IsTruncated', () => new Response(page([entry(1, 1, 3)], false, 1, '<IsTruncated>false</IsTruncated>'), { status: 200 })],
    ['an IsTruncated that is neither true nor false', () => new Response(page([entry(1, 1, 3)], 'maybe'), { status: 200 })],
    ['a missing date', () => new Response(page([{ key: key(1, 1) }]), { status: 200 })],
    ['one date short of the keys', () => new Response(page([entry(1, 1, 3), { key: key(1, 2) }]), { status: 200 })],
    ['a date that is none', () => new Response(page([{ key: key(1, 1), modified: 'yesterday' }]), { status: 200 })],
    ['an empty date', () => new Response(page([{ key: key(1, 1), modified: '' }]), { status: 200 })],
    ['a KeyCount that differs from the keys', () => new Response(page([entry(1, 1, 3)], false, 2), { status: 200 })],
    ['a truncated page without a key', () => new Response(page([], true), { status: 200 })],
    ['a key outside mail/', () => new Response(page([entry(1, 1, 3), { key: 'inbound/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b.eml', modified: DATE(3) }]), { status: 200 })],
    ['a key that passes no key rule', () => new Response(page([{ key: `mail/${uid(1)}/../x`, modified: DATE(3) }]), { status: 200 })],
  ])('[SEC-1049-R2-LIST] %s is unreadable: it throws, never an empty or a complete bucket', async (_label, handler) => {
    answers(handler)
    await expect(listMailFolders()).rejects.toThrow()
  })

  it('[SEC-1049-R2-LIST] a truncated page without a key throws at once, although the next page is readable and empty', async () => {
    const calls = pages([page([], true), page([])])
    await expect(listMailFolders()).rejects.toThrow('R2 LIST unreadable')
    expect(calls).toHaveLength(1)
  })

  it('[SEC-1049-R2-LIST] an unreadable second page throws, not the folders of the first page alone', async () => {
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      n += 1
      return n === 1 ? new Response(page([entry(1, 1, 3)], true), { status: 200 }) : new Response('<html></html>', { status: 200 })
    }))
    await expect(listMailFolders()).rejects.toThrow()
  })

  it.each([...MAIL_VARIABLES, 'R2_ENDPOINT'])('[SEC-1049-R2-LIST] without %s it throws R2ConfigError before any call', async (name) => {
    delete process.env[name]
    const calls = answers(() => new Response(page([]), { status: 200 }))
    await expect(listMailFolders()).rejects.toBeInstanceOf(R2ConfigError)
    expect(calls).toHaveLength(0)
  })

  it('[SEC-1049-R2-LIST] no listing variable is read: it works without them', async () => {
    for (const name of LISTING_VARIABLES) delete process.env[name]
    pages([page([entry(1, 1, 3)])])
    await expect(listMailFolders()).resolves.toMatchObject({ complete: true })
  })

  it('[SEC-1049-R2-LIST] an error text holds neither a key nor an id', async () => {
    const reasons: string[] = []
    for (const handler of [
      () => new Response(page([{ key: key(1, 1), modified: 'yesterday' }]), { status: 200 }),
      () => new Response(page([entry(1, 1, 3), { key: 'inbound/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b.eml', modified: DATE(3) }]), { status: 200 }),
      () => new Response(page([entry(1, 1, 3)], false, 2), { status: 200 }),
      () => new Response(page([], true), { status: 200 }),
      () => new Response(page([entry(1, 1, 3)]), { status: 403 }),
    ]) {
      answers(handler)
      const error = await listMailFolders().catch((e: unknown) => e)
      reasons.push(String(error instanceof Error ? error.message : error))
    }
    for (const text of reasons) {
      expect(text).not.toContain('00000000-0000-4000')
      expect(text).not.toContain('11111111')
      expect(text).not.toContain('0f8e4c1a')
      expect(text).not.toContain(ENV.R2_MAIL_SECRET_ACCESS_KEY)
    }
  })
})

describe('the folders of the chats in the mail bucket (Task 1239)', () => {
  const CHAT = '5b2e8d91-7c04-4a6f-9b3d-2f1a0c9e8d77'
  const OTHER = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f'
  const PREFIX = `chat/${CHAT}/`
  const file = (n: number, chat = CHAT) => `chat/${chat}/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const DATE = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`

  /** one ListObjectsV2 page: `Contents` with a key and a date, the key count and `IsTruncated` */
  function page(entries: { key: string; day?: number }[], truncated = false): string {
    const contents = entries.map((e) => `<Contents><Key>${e.key}</Key><LastModified>${DATE(e.day ?? 1)}</LastModified><Size>10</Size></Contents>`).join('')
    return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><KeyCount>${entries.length}</KeyCount><IsTruncated>${truncated}</IsTruncated>${contents}</ListBucketResult>`
  }

  /** answers every GET with `body(n)` (n counts the listings) and every DELETE with 204; `calls` is every request */
  function network(body: (n: number) => string) {
    const calls: Request[] = []
    let listings = 0
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      calls.push(input)
      if (input.method === 'GET') { listings += 1; return new Response(body(listings), { status: 200 }) }
      return new Response(null, { status: 204 })
    }))
    const deletedKeys = () => calls.filter((r) => r.method === 'DELETE').map((r) => new URL(r.url).pathname.slice(`/${ENV.R2_MAIL_BUCKET_NAME}/`.length))
    return { calls, deletedKeys }
  }

  it('[SEC-1239-R2-CHAT] deleteChatFolder lists chat/<chat id>/ of the mail bucket with the mail key id and deletes every listed key, a PDF picture too', async () => {
    const files = [file(1), `${file(2)}.preview`, file(2)]
    const { calls, deletedKeys } = network((n) => page(n === 1 ? files.map((key) => ({ key })) : []))
    await expect(deleteChatFolder(CHAT)).resolves.toBeUndefined()
    const first = new URL(calls[0].url)
    expect(first.pathname).toBe(`/${ENV.R2_MAIL_BUCKET_NAME}`)
    expect(first.searchParams.get('list-type')).toBe('2')
    expect(first.searchParams.get('max-keys')).toBe('100')
    expect(first.searchParams.get('prefix')).toBe(PREFIX)
    expect(calls[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_MAIL_ACCESS_KEY_ID}/`)
    expect(deletedKeys().sort()).toEqual([...files].sort())
    expect(calls.map((r) => r.method)).toEqual(['GET', 'DELETE', 'DELETE', 'DELETE', 'GET'])
  })

  it.each([
    ['of another chat', file(1, OTHER)],
    ['of a conversation of the mail', `mail/${CHAT}/00000000-0000-4000-8000-000000000001`],
    ['that leaves the folder by ..', `${PREFIX}../x`],
  ])('[SEC-1239-R2-CHAT] deleteChatFolder: a listed key %s throws before any delete', async (_label, key) => {
    const { deletedKeys } = network(() => page([{ key: file(1) }, { key }]))
    await expect(deleteChatFolder(CHAT)).rejects.toThrow()
    expect(deletedKeys()).toEqual([])
  })

  it('[SEC-1239-R2-CHAT] deleteChatFolder: a folder that never empties throws after 20 rounds', async () => {
    const { deletedKeys } = network(() => page([{ key: file(1) }]))
    await expect(deleteChatFolder(CHAT)).rejects.toThrow('R2 folder still holds files')
    expect(deletedKeys()).toHaveLength(20)
  })

  it.each([
    ['an empty id', ''],
    ['an upper-case id', CHAT.toUpperCase()],
    ['text that is not a UUID', 'not-a-uuid'],
    ['an id with a path', `${CHAT}/../${OTHER}`],
    ['an id with a query', `${CHAT}?x=1`],
    ['nothing', undefined as unknown as string],
  ])('[SEC-1239-R2-CHAT] deleteChatFolder: %s throws before any call', async (_label, id) => {
    const { calls } = network(() => page([]))
    await expect(deleteChatFolder(id)).rejects.toThrow('R2 folder refused')
    expect(calls).toHaveLength(0)
  })

  it('[SEC-1239-R2-CHAT] listChatFolders lists the prefix chat/ with 1000 keys, reads further pages by start-after, and gives each folder its newest file date', async () => {
    const { calls } = network((n) => (n === 1
      ? page([{ key: file(1), day: 3 }, { key: file(2), day: 9 }], true)
      : page([{ key: file(1, OTHER), day: 5 }, { key: 'chat/not-a-folder/file', day: 20 }, { key: 'chat/file', day: 20 }])))
    await expect(listChatFolders()).resolves.toEqual({
      folders: [{ id: CHAT, newest: Date.parse(DATE(9)) }, { id: OTHER, newest: Date.parse(DATE(5)) }],
      complete: true,
    })
    const first = new URL(calls[0].url)
    expect(first.searchParams.get('prefix')).toBe('chat/')
    expect(first.searchParams.get('max-keys')).toBe('1000')
    expect(new URL(calls[1].url).searchParams.get('start-after')).toBe(file(2))
    expect(new URL(calls[1].url).searchParams.get('prefix')).toBe('chat/')
    expect(calls[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_MAIL_ACCESS_KEY_ID}/`)
    expect(calls.every((r) => r.method === 'GET')).toBe(true)
  })

  it('[SEC-1239-R2-CHAT] listChatFolders: the 20th page, when still truncated, gives complete false and leaves out the folder of its last key', async () => {
    const uid = (n: number) => `1111111${n % 10}-0000-4000-8000-${String(n).padStart(12, '0')}`
    const { calls } = network((n) => page([{ key: file(1, uid(n)) }], true))
    const result = await listChatFolders()
    expect(calls).toHaveLength(20)
    expect(result.complete).toBe(false)
    expect(result.folders.map((f) => f.id)).toEqual(Array.from({ length: 19 }, (_, i) => uid(i + 1)))
  })

  it.each([
    ['a key of the mail', () => page([{ key: file(1) }, { key: `mail/${CHAT}/00000000-0000-4000-8000-000000000001` }])],
    ['an HTML body', () => '<html><body>Service unavailable</body></html>'],
    ['a truncated page without a key', () => page([], true)],
  ])('[SEC-1239-R2-CHAT] listChatFolders: %s throws, never an empty or a complete bucket', async (_label, body) => {
    network(body)
    await expect(listChatFolders()).rejects.toThrow()
  })

  it.each(['R2_MAIL_ACCESS_KEY_ID', 'R2_MAIL_SECRET_ACCESS_KEY', 'R2_MAIL_BUCKET_NAME', 'R2_ENDPOINT'])('[SEC-1239-R2-CHAT] without %s both throw R2ConfigError before any call', async (name) => {
    delete process.env[name]
    const { calls } = network(() => page([]))
    await expect(deleteChatFolder(CHAT)).rejects.toBeInstanceOf(R2ConfigError)
    await expect(listChatFolders()).rejects.toBeInstanceOf(R2ConfigError)
    expect(calls).toHaveLength(0)
  })
})

describe('the photos of the listing bucket (Task 1278)', () => {
  const LISTING = '55555555-5555-4555-8555-555555555555'
  const DATE = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`
  const MS = (day: number) => Date.parse(DATE(day))
  interface Entry { key: string; modified?: string }
  function page(entries: Entry[], truncated: boolean | string | null = false, count: number = entries.length, extra = ''): string {
    const contents = entries.map((e) => `<Contents><Key>${e.key}</Key>${e.modified === undefined ? '' : `<LastModified>${e.modified}</LastModified>`}<Size>10</Size></Contents>`).join('')
    const flag = truncated === null ? '' : `<IsTruncated>${truncated}</IsTruncated>`
    return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${ENV.R2_BUCKET_NAME}</Name><KeyCount>${count}</KeyCount><MaxKeys>1000</MaxKeys>${flag}${contents}${extra}</ListBucketResult>`
  }
  const entry = (key: string, day: number): Entry => ({ key, modified: DATE(day) })
  function answers(handler: () => Response) {
    const calls: Request[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => { calls.push(input); return handler() }))
    return calls
  }
  const OLD = (name: string) => `${OWNER}/listings/${FOLDER}/${name}`
  const NEW = (name: string) => `${OWNER}/${LISTING}/${FOLDER}/${name}`

  it('[SEC-1278-R2-PHOTOS] asks the listing bucket with the listing key id for 1,000 keys, with no prefix, after the given key', async () => {
    for (const name of ['R2_MAIL_ACCESS_KEY_ID', 'R2_MAIL_SECRET_ACCESS_KEY', 'R2_MAIL_BUCKET_NAME']) delete process.env[name]
    const calls = answers(() => new Response(page([]), { status: 200 }))
    await expect(listPhotoPage(null)).resolves.toEqual({ photos: [], truncated: false, last: null })
    await listPhotoPage('abc')
    const [first, second] = calls.map((call) => new URL(call.url))
    expect(calls[0].method).toBe('GET')
    expect(first.origin).toBe(ENV.R2_ENDPOINT)
    expect(first.pathname).toBe(`/${ENV.R2_BUCKET_NAME}`)
    expect(first.searchParams.get('list-type')).toBe('2')
    expect(first.searchParams.get('max-keys')).toBe('1000')
    expect(first.searchParams.has('prefix')).toBe(false)
    expect(first.searchParams.has('start-after')).toBe(false)
    expect(second.searchParams.get('start-after')).toBe('abc')
    expect(calls[0].headers.get('authorization')).toContain(`Credential=${ENV.R2_ACCESS_KEY_ID}/`)
  })

  it('[SEC-1278-R2-PHOTOS] returns the full and thumb keys of both paths, each with its folder, type and date, and whether more follow', async () => {
    answers(() => new Response(page([entry(OLD('full.webp'), 1), entry(OLD('thumb.webp'), 2), entry(NEW('full.jpg'), 3), entry(NEW('thumb.jpg'), 4)], true), { status: 200 }))
    await expect(listPhotoPage(null)).resolves.toEqual({
      photos: [
        { key: OLD('full.webp'), folder: `${OWNER}/listings/${FOLDER}`, ext: 'webp', date: MS(1) },
        { key: OLD('thumb.webp'), folder: `${OWNER}/listings/${FOLDER}`, ext: 'webp', date: MS(2) },
        { key: NEW('full.jpg'), folder: `${OWNER}/${LISTING}/${FOLDER}`, ext: 'jpg', date: MS(3) },
        { key: NEW('thumb.jpg'), folder: `${OWNER}/${LISTING}/${FOLDER}`, ext: 'jpg', date: MS(4) },
      ],
      truncated: true,
      last: NEW('thumb.jpg'),
    })
  })

  it.each([
    ['a brand file', 'general-media/logo.png'],
    ['a name with a space', 'general-media/My logo (1).png'],
    ['an avatar', `avatars/${OWNER}.webp`],
    ['another file of a photo folder', OLD('other.webp')],
    ['another type', OLD('full.png')],
    ['a name that only starts like a photo', OLD('full.webp.bak')],
    ['a photo path under a folder that is no account', `general-media/listings/${FOLDER}/full.webp`],
    ['an upper-case photo folder', `${OWNER}/listings/ABCDEF12-4444-4444-8444-444444444444/full.webp`],
    ['a photo at a deeper path', `${OWNER}/${LISTING}/x/${FOLDER}/full.webp`],
  ])('[SEC-1278-R2-PHOTOS] %s is skipped and is no error', async (_label, key) => {
    answers(() => new Response(page([entry(OLD('full.webp'), 1), entry(key, 2)]), { status: 200 }))
    const result = await listPhotoPage(null)
    expect(result.photos.map((photo) => photo.key)).toEqual([OLD('full.webp')])
  })

  it('[SEC-1278-R2-PHOTOS] the last key is the last of the page even when it is no photo, and null when it cannot be asked after', async () => {
    answers(() => new Response(page([entry(OLD('full.webp'), 1), entry('general-media/logo.png', 2)], true), { status: 200 }))
    await expect(listPhotoPage(null)).resolves.toMatchObject({ last: 'general-media/logo.png', truncated: true })
    answers(() => new Response(page([entry(OLD('full.webp'), 1), entry('general-media/My logo.png', 2)], true), { status: 200 }))
    await expect(listPhotoPage(null)).resolves.toMatchObject({ last: null, truncated: true })
  })

  it.each([
    ['a status 403', () => new Response(page([entry(OLD('full.webp'), 1)]), { status: 403 })],
    ['a status 500', () => new Response(page([]), { status: 500 })],
    ['an HTML body', () => new Response('<html><body>Service unavailable</body></html>', { status: 200 })],
    ['an empty body', () => new Response('', { status: 200 })],
    ['a missing IsTruncated', () => new Response(page([entry(OLD('full.webp'), 1)], null), { status: 200 })],
    ['a doubled IsTruncated', () => new Response(page([entry(OLD('full.webp'), 1)], false, 1, '<IsTruncated>false</IsTruncated>'), { status: 200 })],
    ['an IsTruncated that is neither true nor false', () => new Response(page([entry(OLD('full.webp'), 1)], 'maybe'), { status: 200 })],
    ['a missing date', () => new Response(page([{ key: OLD('full.webp') }]), { status: 200 })],
    ['a date that is none', () => new Response(page([{ key: OLD('full.webp'), modified: 'yesterday' }]), { status: 200 })],
    ['a KeyCount that differs from the keys', () => new Response(page([entry(OLD('full.webp'), 1)], false, 2), { status: 200 })],
    ['a truncated page without a key', () => new Response(page([], true), { status: 200 })],
  ])('[SEC-1278-R2-PHOTOS] %s throws, and the error holds no key', async (_label, handler) => {
    answers(handler)
    const error = await listPhotoPage(null).then(() => null, (reason: unknown) => String(reason))
    expect(error).toContain('R2 LIST')
    expect(error).not.toContain(OWNER)
  })

  it.each(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_ENDPOINT'])('[SEC-1278-R2-PHOTOS] without %s it throws R2ConfigError before any call', async (name) => {
    delete process.env[name]
    const calls = answers(() => new Response(page([]), { status: 200 }))
    await expect(listPhotoPage(null)).rejects.toBeInstanceOf(R2ConfigError)
    expect(calls).toHaveLength(0)
  })
})
