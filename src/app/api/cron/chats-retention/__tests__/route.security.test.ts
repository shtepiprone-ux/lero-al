// @vitest-environment node
/**
 * Task 1239 (O1234-4, O1234-12, O1234-13): the daily job deletes the chats silent for six calendar months and empties their folders of the private mail bucket, and the folders whose chat is gone.
 *  - SEC-1239-CRON-DENY / SEC-1239-CRON-ALLOW (AC1): no header, a wrong secret and an unset `CRON_SECRET` give 401, no storage call and no database call; the right secret gives 200 and counts
 *    only; no log line holds an id; `vercel.json` names the path once, with a schedule that runs once a day.
 *  - SEC-1239-ORPHAN-ALLOW (AC5): emptied: the folder of each chat this run deleted with files; a folder whose newest file is over 24 hours old and whose chat is gone.
 *  - SEC-1239-ORPHAN-DENY (AC5): kept: 23 hours without a chat; a folder whose chat exists; every other folder when the rows cannot be read or the table shows no row; an unreadable listing gives
 *    500 and nothing is deleted; a failing folder is counted and the next follows.
 *  - SEC-1239-BOUND-DENY (AC5): at most 3 calls of the delete function and 100 other folders in one run.
 * The code under test is the real route and the real `verifyCronRequest`. The doubles: the database (its one function and the rows of `chats`), the mail bucket's two functions, and the clock. The
 * function's own rule is proved on a real database by `src/modules/chats/chatRetention.integration.test.ts`. Every id is synthetic.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Deleted = { chat_id: string; had_files: boolean }

const db = vi.hoisted(() => ({
  /** the ids of the chats that are stored */
  chats: [] as string[],
  /** what each call of the delete function answers, in order; a call past the last answers no row */
  batches: [] as { chat_id: string; had_files: boolean }[][],
  rpcCalls: [] as [string, unknown][],
  /** the number (from 1) of the call of the delete function that fails */
  failRpcAt: 0,
  /** every call that reached the database or the bucket, in order */
  order: [] as string[],
  failProbe: false,
  failExistenceRead: false,
  /** the read of the rows fails only when its ids hold this one */
  failExistenceReadWith: null as string | null,
  tableShowsNothing: false,
}))

const r2 = vi.hoisted(() => ({
  folders: [] as { id: string; newest: number }[],
  complete: true,
  failList: false,
  failFolders: new Set<string>(),
  listCalls: 0,
  emptied: [] as string[],
}))

vi.mock('@/lib/media/r2', () => ({
  listChatFolders: async () => {
    r2.listCalls += 1
    db.order.push('list')
    if (r2.failList) throw new Error('R2 LIST unreadable')
    return { folders: r2.folders, complete: r2.complete }
  },
  deleteChatFolder: async (id: string) => {
    r2.emptied.push(id)
    db.order.push('empty')
    if (r2.failFolders.has(id)) throw new Error('R2 folder still holds files')
  },
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: unknown) => {
      db.rpcCalls.push([name, args])
      db.order.push('rpc')
      if (db.failRpcAt === db.rpcCalls.length) return { data: null, error: { code: 'XX000' } }
      const batch = db.batches.shift() ?? []
      db.chats = db.chats.filter((id) => !batch.some((row) => row.chat_id === id))
      return { data: batch, error: null }
    },
    from: (table: string) => {
      let asked: string[] | null = null
      let limit: number | null = null
      const chain = {
        select: () => chain,
        in: (_column: string, values: string[]) => { asked = values; return chain },
        limit: (n: number) => { limit = n; return chain },
        then: (resolve: (v: unknown) => void) => resolve(run()),
      }
      function run(): { data: { id: string }[] | null; error: { code: string } | null } {
        db.order.push(`${table}.select`)
        const failure = { data: null, error: { code: 'XX000' } }
        if (table !== 'chats') return failure
        if (asked === null) {
          if (db.failProbe) return failure
        } else {
          if (db.failExistenceRead) return failure
          if (db.failExistenceReadWith !== null && asked.includes(db.failExistenceReadWith)) return failure
        }
        if (db.tableShowsNothing) return { data: [], error: null }
        let hit = db.chats.filter((id) => asked === null || asked.includes(id))
        if (limit !== null) hit = hit.slice(0, limit)
        return { data: hit.map((id) => ({ id })), error: null }
      }
      return chain
    },
  }),
}))

import { NextRequest } from 'next/server'
import { GET } from '../route'

const SECRET = 'cron-secret-1239'
const NOW = Date.parse('2026-12-27T05:15:00.000Z')
const HOUR = 3_600_000
const uid = (n: number) => `3333333${n % 10}-0000-4000-8000-${String(n).padStart(12, '0')}`
const folder = (n: number, hours: number) => ({ id: uid(n), newest: NOW - hours * HOUR })
const gone = (n: number, hadFiles = true): Deleted => ({ chat_id: uid(n), had_files: hadFiles })
const batch = (from: number, size: number, hadFiles = true) => Array.from({ length: size }, (_, i) => gone(from + i, hadFiles))

function call(secret: string | null = SECRET) {
  return GET(new NextRequest('http://localhost/api/cron/chats-retention', { headers: secret === null ? {} : { authorization: `Bearer ${secret}` } }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  db.chats = []
  db.batches = []
  db.rpcCalls = []
  db.failRpcAt = 0
  db.order = []
  db.failProbe = false
  db.failExistenceRead = false
  db.failExistenceReadWith = null
  db.tableShowsNothing = false
  r2.folders = []
  r2.complete = true
  r2.failList = false
  r2.failFolders = new Set()
  r2.listCalls = 0
  r2.emptied = []
  process.env.CRON_SECRET = SECRET
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('GET /api/cron/chats-retention: who may start it (AC1)', () => {
  it('[SEC-1239-CRON-DENY] no header, a wrong secret and no CRON_SECRET: 401, no storage call, no database call', async () => {
    db.chats = [uid(1), uid(2)]
    db.batches = [[gone(1)]]
    r2.folders = [folder(9, 100)]
    expect((await call(null)).status).toBe(401)
    expect((await call('wrong')).status).toBe(401)
    delete process.env.CRON_SECRET
    expect((await call('')).status).toBe(401)
    expect((await call(SECRET)).status).toBe(401)
    expect(db.order).toEqual([])
    expect(db.chats).toHaveLength(2)
  })

  it('[SEC-1239-CRON-ALLOW] the right secret: 200, one call of the function with the limit of 100, and the counts', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ deleted: 0, foldersEmptied: 0, errors: 0, listingComplete: true })
    expect(db.rpcCalls).toEqual([['chats_expired_delete', { p_limit: 100 }]])
    expect(r2.listCalls).toBe(1)
  })

  it('[SEC-1239-CRON-ALLOW] the answer and the run line hold counts only; no line holds an id or the secret, also when reads and folders fail', async () => {
    db.chats = [uid(2), uid(3)]
    db.batches = [[gone(1)]]
    r2.folders = [folder(1, 1), folder(4, 30), folder(5, 30)]
    r2.failFolders.add(uid(5))
    const res = await call()
    const body = await res.json()
    expect(body).toEqual({ deleted: 1, foldersEmptied: 2, errors: 1, listingComplete: true })
    const info = vi.mocked(console.info).mock.calls.filter((c) => String(c[0]).includes('chats-retention'))
    expect(info).toHaveLength(1)
    expect(info[0][0]).toBe('[cron/chats-retention] complete (counts only)')
    expect(info[0][1]).toEqual(body)
    for (const line of vi.mocked(console.error).mock.calls) {
      expect(JSON.stringify(line)).not.toMatch(/R2 |folder still/)
      for (const value of Object.values((line[1] ?? {}) as Record<string, unknown>)) expect(typeof value).toBe('string')
    }
    const everything = JSON.stringify([...vi.mocked(console.info).mock.calls, ...vi.mocked(console.error).mock.calls, body])
    expect(everything).not.toContain('3333333')
    expect(everything).not.toContain('chat/')
    expect(everything).not.toContain(SECRET)
  })

  it('[SEC-1239-CRON-DENY] vercel.json names the path once, with a schedule that runs once a day', () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as { crons: { path: string; schedule: string }[] }
    const mine = config.crons.filter((c) => c.path === '/api/cron/chats-retention')
    expect(mine).toHaveLength(1)
    expect(mine[0].schedule).toMatch(/^[0-9]{1,2} [0-9]{1,2} \* \* \*$/)
  })
})

describe('GET /api/cron/chats-retention: what is emptied (AC5)', () => {
  it('[SEC-1239-ORPHAN-ALLOW] empties the folder of each chat this run deleted with files, also a young one, and asks nothing about a deleted chat without files', async () => {
    db.chats = [uid(9)]
    db.batches = [[gone(1), gone(2, false), gone(3)]]
    r2.folders = [folder(1, 1)]
    const res = await call()
    expect(r2.emptied).toEqual([uid(1), uid(3)])   // the folder of chat 3 is emptied although the listing did not show it
    expect(await res.json()).toEqual({ deleted: 3, foldersEmptied: 2, errors: 0, listingComplete: true })
  })

  it('[SEC-1239-ORPHAN-ALLOW] empties a folder of 25 hours whose chat is gone, after reading the rows that follow the listing', async () => {
    db.chats = [uid(3)]
    r2.folders = [folder(1, 25)]
    const res = await call()
    expect(r2.emptied).toEqual([uid(1)])
    expect(db.order.indexOf('list')).toBeLessThan(db.order.indexOf('chats.select'))
    expect(await res.json()).toMatchObject({ foldersEmptied: 1, errors: 0 })
  })

  it('[SEC-1239-ORPHAN-DENY] keeps a folder of 23 hours without a chat and a folder of 400 hours whose chat exists', async () => {
    db.chats = [uid(3)]
    r2.folders = [folder(2, 23), folder(3, 400)]
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 0 })
  })

  it('[SEC-1239-ORPHAN-DENY] the read of the rows fails: no other folder is touched and the error is counted', async () => {
    db.chats = [uid(3)]
    r2.folders = [folder(1, 400), folder(2, 400)]
    db.failExistenceRead = true
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 1 })
  })

  it('[SEC-1239-ORPHAN-DENY] the first look at the table fails: no other folder is touched and the error is counted', async () => {
    db.chats = [uid(3)]
    r2.folders = [folder(1, 400)]
    db.failProbe = true
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 1 })
  })

  it('[SEC-1239-ORPHAN-DENY] the table shows no row at all: no other folder is touched and the error is counted', async () => {
    db.chats = [uid(3)]
    db.tableShowsNothing = true
    r2.folders = [folder(1, 400), folder(2, 400)]
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 1 })
  })

  it('[SEC-1239-ORPHAN-DENY] the second read of the rows fails: nothing is emptied, not even what the first read found', async () => {
    db.chats = Array.from({ length: 50 }, (_, i) => uid(i + 1))
    r2.folders = Array.from({ length: 200 }, (_, i) => folder(i + 1, 30))
    db.failExistenceReadWith = uid(150)
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 1 })
  })

  it('[SEC-1239-ORPHAN-DENY] an unreadable listing: 500 storage_unreadable, no database call, nothing deleted', async () => {
    db.chats = [uid(1)]
    db.batches = [[gone(1)]]
    r2.folders = [folder(9, 100)]
    r2.failList = true
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'storage_unreadable' })
    expect(db.order).toEqual(['list'])
    expect(db.chats).toHaveLength(1)
  })

  it('[SEC-1239-ORPHAN-DENY] a folder that fails is counted and the next one is emptied, of a deleted chat and of a gone one', async () => {
    db.chats = [uid(9)]
    db.batches = [[gone(1), gone(2)]]
    r2.folders = [folder(3, 30), folder(4, 30)]
    r2.failFolders.add(uid(1))
    r2.failFolders.add(uid(3))
    const res = await call()
    expect(r2.emptied).toEqual([uid(1), uid(2), uid(3), uid(4)])
    expect(await res.json()).toMatchObject({ deleted: 2, foldersEmptied: 2, errors: 2 })
  })

  it('[SEC-1239-ORPHAN-ALLOW] an incomplete listing is reported as it is', async () => {
    r2.complete = false
    const res = await call()
    expect(await res.json()).toMatchObject({ listingComplete: false })
  })
})

describe('GET /api/cron/chats-retention: what one run may do (AC5)', () => {
  it('[SEC-1239-BOUND-DENY] calls the function until it answers fewer than 100 chats', async () => {
    db.chats = [uid(999)]
    db.batches = [batch(1, 100, false), batch(101, 4, false), batch(201, 4, false)]
    const res = await call()
    expect(db.rpcCalls).toHaveLength(2)
    expect(await res.json()).toMatchObject({ deleted: 104, errors: 0 })
  })

  it('[SEC-1239-BOUND-DENY] calls the function at most 3 times, also when every call answers 100 chats', async () => {
    db.chats = [uid(999)]
    db.batches = [batch(1, 100, false), batch(101, 100, false), batch(201, 100, false), batch(301, 100, false)]
    const res = await call()
    expect(db.rpcCalls).toHaveLength(3)
    expect(await res.json()).toMatchObject({ deleted: 300 })
  })

  it('[SEC-1239-BOUND-DENY] a failed call is counted, no further call is made, and the folders of the chats already deleted are emptied', async () => {
    db.chats = [uid(999)]
    db.batches = [batch(1, 100), batch(101, 100)]
    db.failRpcAt = 2
    const res = await call()
    expect(res.status).toBe(200)
    expect(db.rpcCalls).toHaveLength(2)
    expect(r2.emptied).toHaveLength(100)
    expect(await res.json()).toMatchObject({ deleted: 100, foldersEmptied: 100, errors: 1 })
  })

  it('[SEC-1239-BOUND-DENY] 101 folders without a chat: 100 are emptied; the folders of the chats this run deleted do not count against them', async () => {
    db.chats = [uid(999)]
    db.batches = [[gone(500), gone(501)]]
    r2.folders = [folder(500, 30), ...Array.from({ length: 101 }, (_, i) => folder(i + 1, 30))]
    const res = await call()
    expect(r2.emptied).toEqual([uid(500), uid(501), ...Array.from({ length: 100 }, (_, i) => uid(i + 1))])
    expect(await res.json()).toMatchObject({ foldersEmptied: 102, errors: 0 })
  })

  it('[SEC-1239-BOUND-DENY] the rows are read 100 ids at a time: 250 folders of stored chats stay', async () => {
    db.chats = Array.from({ length: 250 }, (_, i) => uid(i + 1))
    r2.folders = Array.from({ length: 250 }, (_, i) => folder(i + 1, 400))
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(db.order.filter((c) => c === 'chats.select')).toHaveLength(4)   // the first look, then three reads of 100 ids
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 0 })
  })
})
