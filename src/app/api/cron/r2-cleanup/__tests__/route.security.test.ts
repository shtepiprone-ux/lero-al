// @vitest-environment node
/**
 * Task 1278: the daily job that deletes from R2 the listing photos no row names.
 *  - SEC-1278-CRON-DENY (AC8): without the secret or with a wrong one 401 and no call; a bucket that cannot be read is 500 `storage_unreadable`, rows that cannot be read or none
 *    seen count one error, and in none of these is a file deleted; with the switch off nothing is deleted (`dryRun`). The answer and the job's own log line hold counts only.
 *  - SEC-1278-CRON-ALLOW (AC7, AC9): both objects of a photo no row names are deleted once its newest object is over 7 days old, on either path, whether its listing exists or not;
 *    a photo in use, a younger one and every key that is no listing photo stay; the list starts at a random point and reads each key once; at most 100 photos a run, at most 50 pages.
 * The code under test is the real route with the real R2 client and photo delete. The doubles are the network (the bucket), the rows, the reference check of the other tables, the
 * CDN purge and the random start. Every id is synthetic.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const world = vi.hoisted(() => ({
  start: '00000000-0000-4000-8000-000000000000',
  rows: [] as string[],
  rowsError: false,
  reads: [] as { table: string; columns: string; like: [string, string]; order: string; range: [number, number] }[],
}))

vi.mock('node:crypto', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:crypto')>()), randomUUID: () => world.start }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: (columns: string) => ({
        like: (column: string, pattern: string) => ({
          order: (order: string) => ({
            range: async (from: number, to: number) => {
              world.reads.push({ table, columns, like: [column, pattern], order, range: [from, to] })
              if (world.rowsError) return { data: null, error: { code: '57014' } }
              return { data: world.rows.slice(from, to + 1).map((url) => ({ url })), error: null }
            },
          }),
        }),
      }),
    }),
  }),
}))
vi.mock('@/lib/cloudinaryDelete', () => ({ checkIsReferenced: vi.fn(), deleteAsset: vi.fn() }))
vi.mock('@/lib/media/cdnPurge', () => ({ purgePhotoFolders: vi.fn() }))

import { checkIsReferenced } from '@/lib/cloudinaryDelete'
import { purgePhotoFolders } from '@/lib/media/cdnPurge'
import { GET } from '../route'

const SECRET = 'synthetic-cron-secret'
const ENV: Record<string, string> = {
  CRON_SECRET: SECRET,
  CLOUDINARY_DELETE_MODE: 'enabled',
  R2_ACCESS_KEY_ID: 'AKTESTACCESSKEY1278',
  R2_SECRET_ACCESS_KEY: 'test-secret-key-1278-never-real',
  R2_ENDPOINT: 'https://0123456789abcdef.r2.cloudflarestorage.com',
  R2_BUCKET_NAME: 'lero-test-bucket',
  R2_PUBLIC_URL: 'https://media.lero.al',
}
const NOW = Date.parse('2026-12-31T12:00:00.000Z')
const DAY = 86_400_000

const uid = (head: string, n: number) => `${head.repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`
const OWNER = uid('2', 0)
const oldPath = (n: number, owner = OWNER) => `${owner}/listings/${uid('a', n)}`
const newPath = (n: number, owner = OWNER) => `${owner}/${uid('b', n)}/${uid('c', n)}`
const address = (folder: string, ext = 'webp') => `https://media.lero.al/${folder}/full.${ext}`

/** the bucket: key → the time it was written */
let bucket = new Map<string, number>()
let pageSize = 1000
let listStatus = 200
let deleted: string[] = []
/** the keys whose delete R2 refuses: they stay in the bucket */
let refused = new Set<string>()
/** the keys whose delete R2 does and whose answer never arrives: they leave the bucket and the call throws */
let lost = new Set<string>()
let listedKeys: string[] = []
let listCalls: (string | null)[] = []
let logged: unknown[][] = []

/** both objects of a photo, written `age` days ago */
function store(folder: string, age = 30, ext = 'webp') {
  for (const name of ['full', 'thumb']) bucket.set(`${folder}/${name}.${ext}`, NOW - age * DAY)
}
const files = (folder: string, ext = 'webp') => [`${folder}/full.${ext}`, `${folder}/thumb.${ext}`]

function page(after: string | null): string {
  const keys = [...bucket.keys()].sort().filter((key) => after === null || key > after)
  const shown = keys.slice(0, pageSize)
  listedKeys.push(...shown)
  const contents = shown.map((key) => `<Contents><Key>${key}</Key><LastModified>${new Date(bucket.get(key) as number).toISOString()}</LastModified></Contents>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><KeyCount>${shown.length}</KeyCount><IsTruncated>${keys.length > shown.length}</IsTruncated>${contents}</ListBucketResult>`
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value)
  bucket = new Map()
  pageSize = 1000
  listStatus = 200
  deleted = []
  refused = new Set()
  lost = new Set()
  listedKeys = []
  listCalls = []
  logged = []
  world.start = '00000000-0000-4000-8000-000000000000'
  world.rows = [address(oldPath(999))]
  world.rowsError = false
  world.reads = []
  vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
    const url = new URL(input.url)
    if (input.method === 'DELETE') {
      const key = url.pathname.slice(`/${ENV.R2_BUCKET_NAME}/`.length)
      if (refused.has(key)) return new Response(null, { status: 403 })
      deleted.push(key)
      bucket.delete(key)
      if (lost.has(key)) throw new TypeError('fetch failed')
      return new Response(null, { status: 204 })
    }
    const after = url.searchParams.get('start-after')
    listCalls.push(after)
    return new Response(listStatus === 200 ? page(after) : '<Error/>', { status: listStatus })
  }))
  vi.mocked(checkIsReferenced).mockReset().mockResolvedValue({ referenced: false, tables: [], lookupFailed: null })
  vi.mocked(purgePhotoFolders).mockReset().mockImplementation(async (prefixes: readonly string[]) => ({ outcome: 'purged' as const, prefixes: [...prefixes] }))
  for (const level of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const call = (authorization: string | null = `Bearer ${SECRET}`) =>
  GET(new NextRequest('https://lero.al/api/cron/r2-cleanup', { headers: authorization ? { authorization } : {} }))
const answer = async () => {
  const res = await call()
  expect(res.status).toBe(200)
  return res.json()
}
/** the lines the job itself wrote */
const jobLines = () => logged.filter((args) => String(args[0]).startsWith('[cron/r2-cleanup]'))
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/

describe('who may start the job', () => {
  it.each([['no header', null], ['a wrong secret', 'Bearer wrong']])('[SEC-1278-CRON-DENY] %s is 401: nothing is listed, read or deleted', async (_label, authorization) => {
    store(oldPath(1))
    expect((await call(authorization)).status).toBe(401)
    expect(listCalls).toEqual([])
    expect(world.reads).toEqual([])
    expect(deleted).toEqual([])
  })

  it('[SEC-1278-CRON-DENY] with no secret set every call is 401', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await call()).status).toBe(401)
    expect((await call('Bearer ')).status).toBe(401)
    expect(listCalls).toEqual([])
  })
})

describe('what is deleted', () => {
  it('[SEC-1278-CRON-ALLOW] both objects of a photo no row names, on either path; a photo in use and a younger one stay', async () => {
    store(oldPath(1))
    store(newPath(2), 8, 'jpg')
    store(oldPath(3))
    store(newPath(4))
    store(newPath(5), 6)
    world.rows = [address(oldPath(3)), address(newPath(4))]
    const body = await answer()
    expect(deleted.sort()).toEqual([...files(oldPath(1)), ...files(newPath(2), 'jpg')].sort())
    expect(body).toEqual({ scanned: 5, unreferenced: 2, deleted: 2, kept: 0, errors: 0, listingComplete: true, dryRun: false })
    expect(vi.mocked(purgePhotoFolders)).toHaveBeenCalledTimes(1)
  })

  it('[SEC-1278-CRON-ALLOW] a photo whose newest object is younger than 7 days stays, although the other one is old', async () => {
    store(oldPath(1))
    bucket.set(`${oldPath(1)}/thumb.webp`, NOW - DAY)
    const body = await answer()
    expect(deleted).toEqual([])
    expect(body).toMatchObject({ scanned: 1, unreferenced: 0, deleted: 0 })
  })

  it('[SEC-1278-CRON-ALLOW] a key that is no listing photo is never deleted and is no error', async () => {
    const others = ['general-media/logo.png', 'general-media/My logo (1).png', `avatars/${OWNER}.webp`, `${OWNER}/listings/${uid('a', 1)}/notes.txt`]
    for (const key of others) bucket.set(key, NOW - 300 * DAY)
    const body = await answer()
    expect(deleted).toEqual([])
    expect([...bucket.keys()].sort()).toEqual(others.sort())
    expect(body).toMatchObject({ scanned: 0, unreferenced: 0, errors: 0, listingComplete: true })
  })

  it('[SEC-1278-CRON-ALLOW] the rows on the media host are read by id, 500 a page, to the last one: a photo named only in the last page stays', async () => {
    store(oldPath(1))
    world.rows = [...Array.from({ length: 1100 }, (_v, i) => address(newPath(1000 + i))), address(oldPath(1))]
    const body = await answer()
    expect(deleted).toEqual([])
    expect(body).toMatchObject({ scanned: 1, unreferenced: 0 })
    expect(world.reads.map((read) => read.range)).toEqual([[0, 499], [500, 999], [1000, 1499]])
    for (const read of world.reads) expect(read).toMatchObject({ table: 'listing_images', columns: 'url', like: ['url', 'https://media.lero.al/%'], order: 'id' })
  })

  it('[SEC-1278-CRON-ALLOW] a photo another table still names is kept by the photo delete', async () => {
    store(oldPath(1))
    vi.mocked(checkIsReferenced).mockResolvedValue({ referenced: true, tables: ['pages.content'], lookupFailed: null })
    const body = await answer()
    expect(deleted).toEqual([])
    expect(body).toMatchObject({ unreferenced: 1, deleted: 0, kept: 1, errors: 0 })
  })

  it('[SEC-1278-CRON-ALLOW] a purge that failed is counted as an error', async () => {
    store(oldPath(1))
    vi.mocked(purgePhotoFolders).mockResolvedValue({ outcome: 'purge_failed', prefixes: [], codes: [10000] })
    expect(await answer()).toMatchObject({ deleted: 1, errors: 1 })
  })

  // Task 1278 Revision 2 (AC16): every folder whose delete was tried is purged in that run, because a failed delete does not show that the file is still there
  it('[SEC-1278-CRON-ALLOW] R2 refuses one delete: the other photos are counted, every folder is purged, the next run finishes that one and purges it again', async () => {
    const folders = [oldPath(1), newPath(2), oldPath(3), newPath(4)]
    for (const folder of folders) store(folder)
    refused = new Set([`${newPath(2)}/thumb.webp`])
    expect(await answer()).toMatchObject({ unreferenced: 4, deleted: 3, errors: 1 })
    expect([...bucket.keys()]).toEqual([`${newPath(2)}/thumb.webp`])
    refused = new Set()
    expect(await answer()).toMatchObject({ scanned: 1, unreferenced: 1, deleted: 1, errors: 0 })
    expect(bucket.size).toBe(0)
    const purged = vi.mocked(purgePhotoFolders).mock.calls.map(([prefixes]) => [...prefixes].sort())
    expect(purged).toEqual([folders.map((folder) => `media.lero.al/${folder}/`).sort(), [`media.lero.al/${newPath(2)}/`]])
    expect(jobLines()).toHaveLength(2)
    const text = JSON.stringify(jobLines())
    expect(text).not.toMatch(ID)
    expect(text).not.toContain('full.webp')
  })

  // Task 1278 Revision 2 (AC17): a delete that R2 did and whose answer was lost leaves nothing for a later run to list, so its purge cannot wait
  it('[SEC-1278-CRON-ALLOW] the answer of the delete of a photo\'s last file is lost: the run counts an error and purges its folder, which the next run no longer lists', async () => {
    store(oldPath(1))
    store(newPath(2))
    lost = new Set([`${newPath(2)}/thumb.webp`])
    expect(await answer()).toMatchObject({ unreferenced: 2, deleted: 1, errors: 1 })
    expect(bucket.size).toBe(0)
    expect(await answer()).toMatchObject({ scanned: 0, unreferenced: 0, deleted: 0, errors: 0 })
    const purged = vi.mocked(purgePhotoFolders).mock.calls.map(([prefixes]) => [...prefixes].sort())
    expect(purged).toEqual([[`media.lero.al/${oldPath(1)}/`, `media.lero.al/${newPath(2)}/`].sort()])
  })
})

describe('when nothing may be deleted', () => {
  it('[SEC-1278-CRON-DENY] a bucket that cannot be read is 500 storage_unreadable: no row is read and no file deleted', async () => {
    store(oldPath(1))
    listStatus = 500
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'storage_unreadable' })
    expect(world.reads).toEqual([])
    expect(deleted).toEqual([])
  })

  it.each([
    ['cannot be read', () => { world.rowsError = true }],
    ['show no row at all', () => { world.rows = [] }],
  ])('[SEC-1278-CRON-DENY] rows that %s delete nothing and count one error', async (_label, arrange) => {
    store(oldPath(1))
    arrange()
    const body = await answer()
    expect(deleted).toEqual([])
    expect(body).toMatchObject({ unreferenced: 0, deleted: 0, errors: 1 })
  })

  it('[SEC-1278-CRON-DENY] with the switch off nothing is deleted and the run says so', async () => {
    store(oldPath(1))
    vi.stubEnv('CLOUDINARY_DELETE_MODE', '')
    const body = await answer()
    expect(deleted).toEqual([])
    expect(body).toMatchObject({ unreferenced: 1, deleted: 0, dryRun: true })
  })

  it('[SEC-1278-CRON-DENY] the answer and the job\'s line hold counts only, no key and no id', async () => {
    store(oldPath(1))
    store(newPath(2))
    bucket.set('general-media/logo.png', NOW)
    const body = await answer()
    expect(Object.keys(body).sort()).toEqual(['deleted', 'dryRun', 'errors', 'kept', 'listingComplete', 'scanned', 'unreferenced'])
    expect(jobLines()).toHaveLength(1)
    const text = JSON.stringify([body, jobLines()])
    expect(text).not.toMatch(ID)
    expect(text).not.toContain('general-media')
  })
})

describe('how far a run gets', () => {
  it('[SEC-1278-CRON-ALLOW] it lists from the random start to the end and then from the beginning up to the start, each photo once', async () => {
    for (const head of ['1', '4', '6', '9']) store(oldPath(1, uid(head, 0)))
    world.start = uid('5', 0)
    pageSize = 2
    const body = await answer()
    expect(listCalls[0]).toBe(world.start)
    expect(listCalls).toContain(null)
    expect(listCalls.indexOf(null)).toBe(2)
    expect(new Set(listedKeys.slice(0, 8)).size).toBe(8)
    expect(body).toMatchObject({ scanned: 4, unreferenced: 4, deleted: 4, listingComplete: true })
    expect(deleted).toHaveLength(8)
  })

  it('[SEC-1278-CRON-ALLOW] 150 photos in use listed before 120 unused ones: 100 of the unused are deleted, none in use', async () => {
    const used = Array.from({ length: 150 }, (_v, i) => oldPath(i, uid('1', 0)))
    const unused = Array.from({ length: 120 }, (_v, i) => oldPath(i, uid('7', 0)))
    for (const folder of [...used, ...unused]) store(folder)
    world.rows = used.map((folder) => address(folder))
    const body = await answer()
    expect(body).toMatchObject({ scanned: 270, unreferenced: 120, deleted: 100, kept: 0 })
    expect(deleted).toHaveLength(200)
    expect(deleted.every((key) => key.startsWith(uid('7', 0)))).toBe(true)
  })

  it('[SEC-1278-CRON-ALLOW] past 50 pages the run stops and says the list is not complete', async () => {
    for (let n = 0; n < 40; n += 1) store(oldPath(n))
    pageSize = 1
    const body = await answer()
    expect(listCalls).toHaveLength(50)
    expect(body).toMatchObject({ listingComplete: false, errors: 0 })
  })

  it('[SEC-1278-CRON-DENY] a truncated page whose last key cannot be asked after ends the listing and counts one error', async () => {
    // the first page: both objects of one photo and a brand file whose name holds a space; more keys follow
    store(oldPath(1, uid('1', 0)))
    bucket.set('general-media/My logo.png', NOW)
    bucket.set('zzz', NOW)
    pageSize = 3
    const body = await answer()
    expect(listCalls).toHaveLength(1)
    expect(body).toMatchObject({ errors: 1, listingComplete: false, deleted: 1 })
  })
})
