// @vitest-environment node
/**
 * Task 1049 (O1049-1): the daily job deletes a conversation 180 days after its last message, with its replies and its files, and empties the folders of the private mail bucket whose
 * conversation is gone.
 *  - SEC-1049-CRON-DENY / SEC-1049-CRON-ALLOW (AC1): no header, a wrong secret and an unset `CRON_SECRET` give 401, no storage call and no database call; the right secret gives 200; an unreadable
 *    storage gives 500 and no database call; a failed first read gives 500 and nothing is deleted; `vercel.json` names the path once, with a schedule that runs once a day.
 *  - SEC-1049-SILENT (AC2): deleted: 181 days without a reply, a last reply of 181 days, each status. Kept: 179 days; 400 days with an inbound or an outbound reply of 179 days; replies that
 *    could not be read; a status that changed between the read and the delete. 101 silent ones give 100 deleted, the oldest first.
 *  - SEC-1049-ORPHAN (AC3): emptied: a folder of 25 hours without a row; the folder of a conversation this run deleted, also when it was the last row. Kept: 23 hours without a row; a folder with a row;
 *    every other folder when the rows cannot be read or the table shows no row. A failing folder is counted and the next follows; 101 without a row give 100.
 *  - SEC-1049-COUNTS (AC5): the answer and the run's line hold the five counts only; no line holds an id.
 * The code under test is the real route and the real `verifyCronRequest`. The doubles: the database (rows, filters and failures), the mail bucket's two functions, and the clock. Every id is synthetic.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const db = vi.hoisted(() => ({
  inquiries: [] as Row[],
  replies: [] as Row[],
  /** every call that reached the database, `table.op` */
  calls: [] as string[],
  failFirstRead: false,
  failReplyReadsOf: new Set<string>(),
  failExistenceRead: false,
  /** the read of the rows fails only when its ids hold this one (a second read, not the first) */
  failExistenceReadWith: null as string | null,
  /** the rows exist but none is visible to this client (`select('id').limit(1)` and `in(...)` read none) */
  tableShowsNothing: false,
  failDeleteOf: new Set<string>(),
  /** runs right before a delete of this inquiry, as a concurrent writer would */
  beforeDelete: null as null | ((id: string) => void),
}))

const r2 = vi.hoisted(() => ({
  folders: [] as { id: string; newest: number }[],
  complete: true,
  failList: false,
  failFolders: new Set<string>(),
  listCalls: 0,
  emptied: [] as string[],
  /** for each emptied folder: did its conversation's row still exist at that moment */
  rowSeenWhenEmptied: [] as boolean[],
}))

vi.mock('@/lib/media/r2', () => ({
  listMailFolders: async () => {
    r2.listCalls += 1
    if (r2.failList) throw new Error('R2 LIST unreadable')
    return { folders: r2.folders, complete: r2.complete }
  },
  deleteMailFolder: async (id: string) => {
    r2.emptied.push(id)
    r2.rowSeenWhenEmptied.push(db.inquiries.some((r) => r.id === id))
    if (r2.failFolders.has(id)) throw new Error('R2 folder still holds files')
  },
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let op: 'select' | 'delete' = 'select'
      let returning = false
      let limit: number | null = null
      let ascending: boolean | null = null
      const filters: [string, string, unknown][] = []
      const chain = {
        select: () => { returning = true; return chain },
        delete: () => { op = 'delete'; return chain },
        eq: (c: string, v: unknown) => { filters.push([c, 'eq', v]); return chain },
        in: (c: string, v: unknown) => { filters.push([c, 'in', v]); return chain },
        gte: (c: string, v: unknown) => { filters.push([c, 'gte', v]); return chain },
        lte: (c: string, v: unknown) => { filters.push([c, 'lte', v]); return chain },
        order: (_c: string, o?: { ascending?: boolean }) => { ascending = o?.ascending !== false; return chain },
        limit: (n: number) => { limit = n; return chain },
        then: (resolve: (v: unknown) => void) => resolve(run()),
      }
      const rowsOf = () => (table === 'contact_inquiries' ? db.inquiries : db.replies)
      const matches = (r: Row) => filters.every(([c, kind, v]) => {
        if (kind === 'eq') return r[c] === v
        if (kind === 'in') return (v as unknown[]).includes(r[c])
        if (kind === 'gte') return (r[c] as string) >= (v as string)
        return (r[c] as string) <= (v as string)
      })
      function run(): { data: Row[] | null; error: { code: string } | null } {
        db.calls.push(`${table}.${op}`)
        const failure = { data: null, error: { code: 'XX000' } }
        if (op === 'delete') {
          const id = filters.find(([c, k]) => c === 'id' && k === 'eq')?.[2] as string
          db.beforeDelete?.(id)
          if (db.failDeleteOf.has(id)) return failure
          const removed = rowsOf().filter(matches)
          if (table === 'contact_inquiries') {
            db.inquiries = db.inquiries.filter((r) => !removed.includes(r))
            db.replies = db.replies.filter((r) => !removed.some((q) => q.id === r.inquiry_id))
          }
          return { data: returning ? removed.map((r) => ({ id: r.id })) : [], error: null }
        }
        if (table === 'contact_inquiries' && filters.some(([, k]) => k === 'lte')) {
          if (db.failFirstRead) return failure
        } else if (table === 'contact_inquiry_replies') {
          const owner = filters.find(([c, k]) => c === 'inquiry_id' && k === 'eq')?.[2] as string
          if (db.failReplyReadsOf.has(owner)) return failure
        } else if (table === 'contact_inquiries' && filters.some(([, k]) => k === 'in')) {
          if (db.failExistenceRead) return failure
          const asked = filters.find(([, k]) => k === 'in')?.[2] as string[]
          if (db.failExistenceReadWith !== null && asked.includes(db.failExistenceReadWith)) return failure
          if (db.tableShowsNothing) return { data: [], error: null }
        } else if (table === 'contact_inquiries' && filters.length === 0 && db.tableShowsNothing) {
          return { data: [], error: null }
        }
        let hit = rowsOf().filter(matches)
        if (ascending !== null) hit = [...hit].sort((a, b) => ((a.created_at as string) < (b.created_at as string) ? -1 : 1) * (ascending ? 1 : -1))
        if (limit !== null) hit = hit.slice(0, limit)
        return { data: hit.map((r) => ({ ...r })), error: null }
      }
      return chain
    },
  }),
}))

import { NextRequest } from 'next/server'
import { GET } from '../route'

const SECRET = 'cron-secret-1049'
const NOW = Date.parse('2026-12-17T03:00:00.000Z')
const DAY = 86_400_000
const HOUR = 3_600_000
const ago = (days: number) => new Date(NOW - days * DAY).toISOString()
const uid = (n: number) => `2222222${n % 10}-0000-4000-8000-${String(n).padStart(12, '0')}`
const inquiry = (n: number, days: number, status = 'new'): Row => ({ id: uid(n), status, created_at: ago(days) })
const reply = (n: number, days: number, direction = 'inbound', owner = n): Row => ({ id: `reply-${n}-${days}-${direction}`, inquiry_id: uid(owner), direction, created_at: ago(days) })
const folder = (n: number, hours: number) => ({ id: uid(n), newest: NOW - hours * HOUR })
const ids = (rows: Row[]) => rows.map((r) => r.id)

function call(secret: string | null = SECRET) {
  return GET(new NextRequest('http://localhost/api/cron/inquiries-retention', { headers: secret === null ? {} : { authorization: `Bearer ${secret}` } }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  db.inquiries = []
  db.replies = []
  db.calls = []
  db.failFirstRead = false
  db.failReplyReadsOf = new Set()
  db.failExistenceRead = false
  db.failExistenceReadWith = null
  db.tableShowsNothing = false
  db.failDeleteOf = new Set()
  db.beforeDelete = null
  r2.folders = []
  r2.complete = true
  r2.failList = false
  r2.failFolders = new Set()
  r2.listCalls = 0
  r2.emptied = []
  r2.rowSeenWhenEmptied = []
  process.env.CRON_SECRET = SECRET
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('GET /api/cron/inquiries-retention: who may start it (AC1)', () => {
  it('[SEC-1049-CRON-DENY] no header, a wrong secret and no CRON_SECRET: 401, no storage call, no database call', async () => {
    db.inquiries = [inquiry(1, 300)]
    r2.folders = [folder(9, 100)]
    expect((await call(null)).status).toBe(401)
    expect((await call('wrong')).status).toBe(401)
    delete process.env.CRON_SECRET
    expect((await call('')).status).toBe(401)
    expect((await call(SECRET)).status).toBe(401)
    expect(r2.listCalls).toBe(0)
    expect(r2.emptied).toEqual([])
    expect(db.calls).toEqual([])
    expect(db.inquiries).toHaveLength(1)
  })

  it('[SEC-1049-CRON-ALLOW] the right secret: 200 and the counts', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ checked: 0, deleted: 0, foldersEmptied: 0, errors: 0, listingComplete: true })
    expect(r2.listCalls).toBe(1)
  })

  it('[SEC-1049-CRON-DENY] an unreadable storage: 500 storage_unreadable, no database call, nothing deleted', async () => {
    db.inquiries = [inquiry(1, 300)]
    r2.folders = [folder(9, 100)]
    r2.failList = true
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'storage_unreadable' })
    expect(db.calls).toEqual([])
    expect(r2.emptied).toEqual([])
    expect(db.inquiries).toHaveLength(1)
  })

  it('[SEC-1049-CRON-DENY] a failed first read: 500 read_failed, nothing deleted, no folder emptied', async () => {
    db.inquiries = [inquiry(1, 300)]
    r2.folders = [folder(9, 100)]
    db.failFirstRead = true
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'read_failed' })
    expect(db.calls.filter((c) => c.endsWith('.delete'))).toEqual([])
    expect(r2.emptied).toEqual([])
    expect(db.inquiries).toHaveLength(1)
  })

  it('[SEC-1049-CRON-DENY] vercel.json names the path once, with a schedule that runs once a day, and keeps the six jobs', () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as { crons: { path: string; schedule: string }[] }
    const mine = config.crons.filter((c) => c.path === '/api/cron/inquiries-retention')
    expect(mine).toHaveLength(1)
    expect(mine[0].schedule).toMatch(/^[0-9]{1,2} [0-9]{1,2} \* \* \*$/)
    expect(config.crons.map((c) => c.path)).toEqual([
      '/api/cron/inactivity', '/api/cron/saved-searches', '/api/cron/price-alerts', '/api/cron/listings-expiry', '/api/cron/listing-activity', '/api/cron/cloudinary-cleanup',
      '/api/cron/inquiries-retention', '/api/cron/chats-retention', '/api/cron/r2-cleanup',
    ])
  })
})

describe('GET /api/cron/inquiries-retention: the silent conversations (AC2)', () => {
  it('[SEC-1049-SILENT] deletes 181 days without a reply, a last reply of 181 days, and each status; counts them', async () => {
    db.inquiries = [inquiry(1, 181, 'new'), inquiry(2, 181, 'in_progress'), inquiry(3, 200, 'closed')]
    db.replies = [reply(2, 181), reply(2, 190, 'outbound'), reply(3, 300)]
    const res = await call()
    expect(res.status).toBe(200)
    expect(db.inquiries).toEqual([])
    expect(db.replies).toEqual([])
    expect(await res.json()).toMatchObject({ checked: 3, deleted: 3, errors: 0 })
  })

  it('[SEC-1049-SILENT] keeps a conversation of 179 days', async () => {
    db.inquiries = [inquiry(1, 179)]
    const res = await call()
    expect(ids(db.inquiries)).toEqual([uid(1)])
    expect(await res.json()).toMatchObject({ checked: 0, deleted: 0 })
    expect(db.calls.filter((c) => c.endsWith('.delete'))).toEqual([])
  })

  it.each([['inbound'], ['outbound']])('[SEC-1049-SILENT] keeps a conversation of 400 days with an %s reply of 179 days', async (direction) => {
    db.inquiries = [inquiry(1, 400, 'closed')]
    db.replies = [reply(1, 400, 'outbound'), reply(1, 179, direction)]
    const res = await call()
    expect(ids(db.inquiries)).toEqual([uid(1)])
    expect(ids(db.replies)).toHaveLength(2)
    expect(await res.json()).toMatchObject({ checked: 1, deleted: 0, errors: 0 })
  })

  it('[SEC-1049-SILENT] keeps a conversation whose replies could not be read, counts the error, and goes on with the next', async () => {
    db.inquiries = [inquiry(1, 400), inquiry(2, 300)]
    db.failReplyReadsOf.add(uid(1))
    const res = await call()
    expect(ids(db.inquiries)).toEqual([uid(1)])
    expect(await res.json()).toMatchObject({ deleted: 1, errors: 1 })
    expect(db.calls.filter((c) => c === 'contact_inquiries.delete')).toHaveLength(1)
  })

  it('[SEC-1049-SILENT] keeps a conversation whose status changed between the read and the delete', async () => {
    db.inquiries = [inquiry(1, 400, 'closed'), inquiry(2, 300, 'closed')]
    db.beforeDelete = (id) => {
      if (id === uid(1)) { db.inquiries.find((r) => r.id === id)!.status = 'new' }
    }
    r2.folders = [folder(1, 1), folder(2, 1)]
    const res = await call()
    expect(ids(db.inquiries)).toEqual([uid(1)])
    expect(r2.emptied).toEqual([uid(2)])
    expect(await res.json()).toMatchObject({ deleted: 1, foldersEmptied: 1, errors: 0 })
  })

  it('[SEC-1049-SILENT] a failed delete is counted and the conversation stays', async () => {
    db.inquiries = [inquiry(1, 400), inquiry(2, 300)]
    db.failDeleteOf.add(uid(1))
    const res = await call()
    expect(ids(db.inquiries)).toEqual([uid(1)])
    expect(await res.json()).toMatchObject({ deleted: 1, errors: 1 })
  })

  it('[SEC-1049-SILENT] 101 silent conversations: 100 are deleted, the oldest first', async () => {
    db.inquiries = Array.from({ length: 101 }, (_, i) => inquiry(i + 1, 181 + i))   // n = 101 is the oldest
    const res = await call()
    expect(db.inquiries).toHaveLength(1)
    expect(db.inquiries[0].id).toBe(uid(1))                                         // the youngest stays
    expect(await res.json()).toMatchObject({ deleted: 100, checked: 100 })
  })

  it('[SEC-1049-SILENT] an empty table: 0 deleted and no delete', async () => {
    const res = await call()
    expect(await res.json()).toEqual({ checked: 0, deleted: 0, foldersEmptied: 0, errors: 0, listingComplete: true })
    expect(db.calls.filter((c) => c.endsWith('.delete'))).toEqual([])
  })

  it('[SEC-1049-SILENT] a reply of today keeps a conversation of 400 days; a reply of another conversation does not', async () => {
    db.inquiries = [inquiry(1, 400), inquiry(2, 400)]
    db.replies = [reply(2, 0)]
    await call()
    expect(ids(db.inquiries)).toEqual([uid(2)])
  })
})

describe('GET /api/cron/inquiries-retention: the folders without a conversation (AC3)', () => {
  it('[SEC-1049-ORPHAN] empties a folder of 25 hours whose conversation is gone, and keeps one of 23 hours without a row and one with a row', async () => {
    db.inquiries = [inquiry(3, 10)]
    r2.folders = [folder(1, 25), folder(2, 23), folder(3, 400)]
    const res = await call()
    expect(r2.emptied).toEqual([uid(1)])
    expect(await res.json()).toMatchObject({ foldersEmptied: 1, errors: 0 })
  })

  it('[SEC-1049-ORPHAN] empties the folder of a conversation this run deleted, also when it was the last row of the table, and also when the folder is young', async () => {
    db.inquiries = [inquiry(1, 300)]
    r2.folders = [folder(1, 1)]
    const res = await call()
    expect(db.inquiries).toEqual([])
    expect(r2.emptied).toEqual([uid(1)])
    expect(await res.json()).toEqual({ checked: 1, deleted: 1, foldersEmptied: 1, errors: 0, listingComplete: true })
  })

  it('[SEC-1049-ORPHAN] a folder is emptied after the row of its conversation was deleted, never before', async () => {
    db.inquiries = [inquiry(1, 300)]
    r2.folders = [folder(1, 1)]
    await call()
    expect(r2.rowSeenWhenEmptied).toEqual([false])
  })

  it('[SEC-1049-ORPHAN] the read of the rows fails: no other folder is touched and the error is counted', async () => {
    db.inquiries = [inquiry(3, 10)]
    r2.folders = [folder(1, 400), folder(2, 400)]
    db.failExistenceRead = true
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 1 })
  })

  it('[SEC-1049-ORPHAN] the table shows no row at all: no other folder is touched and the error is counted', async () => {
    db.inquiries = [inquiry(3, 10)]
    db.tableShowsNothing = true
    r2.folders = [folder(1, 400), folder(2, 400)]
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 1 })
  })

  it('[SEC-1049-ORPHAN] a folder that fails is counted and the next one is emptied', async () => {
    db.inquiries = [inquiry(9, 10)]
    r2.folders = [folder(1, 30), folder(2, 30), folder(3, 30)]
    r2.failFolders.add(uid(1))
    const res = await call()
    expect(r2.emptied).toEqual([uid(1), uid(2), uid(3)])
    expect(await res.json()).toMatchObject({ foldersEmptied: 2, errors: 1 })
  })

  it('[SEC-1049-ORPHAN] a folder of a deleted conversation that fails is counted and the next one is emptied', async () => {
    db.inquiries = [inquiry(1, 300), inquiry(2, 301)]
    r2.folders = [folder(1, 1), folder(2, 1)]
    r2.failFolders.add(uid(2))
    const res = await call()
    expect(r2.emptied.sort()).toEqual([uid(1), uid(2)])
    expect(await res.json()).toMatchObject({ deleted: 2, foldersEmptied: 1, errors: 1 })
  })

  it('[SEC-1049-ORPHAN] 101 folders without a row: 100 are emptied', async () => {
    db.inquiries = [inquiry(999, 10)]
    r2.folders = Array.from({ length: 101 }, (_, i) => folder(i + 1, 30))
    const res = await call()
    expect(r2.emptied).toHaveLength(100)
    expect(new Set(r2.emptied).size).toBe(100)
    expect(await res.json()).toMatchObject({ foldersEmptied: 100 })
  })

  it('[SEC-1049-ORPHAN] the limit holds inside the second read: 200 folders, the first 50 with a row, exactly 100 are emptied, none of the rest', async () => {
    db.inquiries = Array.from({ length: 50 }, (_, i) => inquiry(i + 1, 10))
    r2.folders = Array.from({ length: 200 }, (_, i) => folder(i + 1, 30))
    const res = await call()
    expect(r2.emptied).toEqual(Array.from({ length: 100 }, (_, i) => uid(i + 51)))   // the first 100 without a row, in the order of the listing
    expect(await res.json()).toMatchObject({ foldersEmptied: 100, errors: 0 })
  })

  it('[SEC-1049-ORPHAN] the second read of the rows fails: nothing is emptied, not even what the first read found, and the error is counted once', async () => {
    db.inquiries = Array.from({ length: 50 }, (_, i) => inquiry(i + 1, 10))
    r2.folders = Array.from({ length: 200 }, (_, i) => folder(i + 1, 30))
    db.failExistenceReadWith = uid(150)                                           // the second read holds the ids 101 to 200
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 1 })
  })

  it('[SEC-1049-ORPHAN] the rows are read 100 ids at a time: 250 folders with a row stay, in three reads', async () => {
    db.inquiries = Array.from({ length: 250 }, (_, i) => inquiry(i + 1, 10))
    r2.folders = Array.from({ length: 250 }, (_, i) => folder(i + 1, 400))
    const res = await call()
    expect(r2.emptied).toEqual([])
    expect(db.calls.filter((c) => c === 'contact_inquiries.select').length).toBeGreaterThanOrEqual(3)
    expect(await res.json()).toMatchObject({ foldersEmptied: 0, errors: 0 })
  })

  it('[SEC-1049-ORPHAN] an incomplete listing is reported as it is', async () => {
    r2.complete = false
    const res = await call()
    expect(await res.json()).toMatchObject({ listingComplete: false })
  })
})

describe('GET /api/cron/inquiries-retention: counts only (AC5)', () => {
  it('[SEC-1049-COUNTS] the answer and the run line hold the five counts and no id, also when reads and folders fail', async () => {
    db.inquiries = [inquiry(1, 300), inquiry(2, 400), inquiry(3, 10)]
    db.failReplyReadsOf.add(uid(2))
    r2.folders = [folder(1, 1), folder(4, 30), folder(5, 30)]
    r2.failFolders.add(uid(5))
    const res = await call()
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['checked', 'deleted', 'errors', 'foldersEmptied', 'listingComplete'])
    for (const value of Object.values(body)) expect(['number', 'boolean']).toContain(typeof value)
    const info = vi.mocked(console.info).mock.calls.filter((c) => String(c[0]).includes('inquiries-retention'))
    expect(info).toHaveLength(1)
    expect(info[0][0]).toBe('[cron/inquiries-retention] complete (counts only)')
    expect(info[0][1]).toEqual(body)
    const everything = JSON.stringify([...vi.mocked(console.info).mock.calls, ...vi.mocked(console.error).mock.calls, body])
    for (let n = 1; n <= 5; n += 1) expect(everything).not.toContain(uid(n))
    expect(everything).not.toContain('2222222')
    expect(everything).not.toContain(SECRET)
  })

  it('[SEC-1049-COUNTS] the error lines hold a step and a code or a name only', async () => {
    db.inquiries = [inquiry(2, 400)]
    db.failReplyReadsOf.add(uid(2))
    r2.folders = [folder(5, 30)]
    r2.failFolders.add(uid(5))
    await call()
    r2.failList = true
    const res = await call()
    expect(await res.json()).toEqual({ error: 'storage_unreadable' })
    for (const line of vi.mocked(console.error).mock.calls) {
      expect(JSON.stringify(line)).not.toContain('2222222')
      expect(JSON.stringify(line)).not.toMatch(/R2 |folder still/)
      for (const value of Object.values((line[1] ?? {}) as Record<string, unknown>)) expect(typeof value).toBe('string')
    }
  })
})
