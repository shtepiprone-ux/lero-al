// @vitest-environment node
/**
 * Task 1259: every job of vercel.json reports to Sentry's one cron monitor, and only after the secret was checked (SEC-1259-CHECKIN-DENY / -ALLOW); the monitor's hours
 * are those of vercel.json, so a new job or a moved hour cannot go unwatched (AC6). Every module through which a job reaches outside the process is a double that throws:
 * a job that ran here without the monitor would reach nothing.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CRON_MONITOR } from '@/lib/cron/monitorCronJob'

import * as chatsRetention from '../chats-retention/route'
import * as cloudinaryCleanup from '../cloudinary-cleanup/route'
import * as inactivity from '../inactivity/route'
import * as inquiriesRetention from '../inquiries-retention/route'
import * as listingActivity from '../listing-activity/route'
import * as listingsExpiry from '../listings-expiry/route'
import * as priceAlerts from '../price-alerts/route'
import * as r2Cleanup from '../r2-cleanup/route'
import * as savedSearches from '../saved-searches/route'

const doubles = vi.hoisted(() => ({
  monitor: vi.fn(),
  outside: () => { throw new Error('a job reached outside the test') },
}))
vi.mock('@/lib/cron/monitorCronJob', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/cron/monitorCronJob')>()), monitorCronJob: doubles.monitor }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: doubles.outside }))
vi.mock('@/lib/media/r2', () => ({ deleteChatFolder: doubles.outside, listChatFolders: doubles.outside, deleteMailFolder: doubles.outside, listMailFolders: doubles.outside, listPhotoPage: doubles.outside, publicUrl: doubles.outside }))
vi.mock('@/lib/media/listingPhoto', () => ({ deleteListingPhotos: doubles.outside }))
vi.mock('@/lib/cloudinaryAdminRead', () => ({ BudgetExhausted: class extends Error {}, folderHasAssets: doubles.outside, listChildFolders: doubles.outside, listImageAssets: doubles.outside, spendCall: doubles.outside }))
vi.mock('@/lib/cloudinaryDelete', () => ({ EMPTY_FOLDER_ALLOWED: /^$/, UUID_PATTERN: 'x', deleteAsset: doubles.outside, deleteEmptyFolder: doubles.outside, purgeAccountFolder: doubles.outside }))
vi.mock('@/modules/notifications/lib/emails/send', () => ({ sendEmail: doubles.outside }))
vi.mock('@/modules/notifications/lib/sendTemplatedEmail', () => ({ sendTemplatedEmail: doubles.outside }))
vi.mock('@/modules/notifications/lib/createNotification', () => ({ createNotification: doubles.outside }))

type Handler = (request: NextRequest) => Promise<Response>

/** the handlers of every job, by the path vercel.json calls */
const ROUTES: Record<string, { GET: Handler; POST?: Handler }> = {
  '/api/cron/chats-retention': chatsRetention,
  '/api/cron/cloudinary-cleanup': cloudinaryCleanup,
  '/api/cron/inactivity': inactivity,
  '/api/cron/inquiries-retention': inquiriesRetention,
  '/api/cron/listing-activity': listingActivity,
  '/api/cron/listings-expiry': listingsExpiry,
  '/api/cron/price-alerts': priceAlerts,
  '/api/cron/r2-cleanup': r2Cleanup,
  '/api/cron/saved-searches': savedSearches,
}

const CRONS = (JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as { crons?: { path: string; schedule: string }[] }).crons ?? []
const SECRET = 'synthetic-cron-secret'

/** every exported method of every path of vercel.json; a path with no handler here fails */
function everyHandler(): { path: string; method: string; handler: Handler }[] {
  expect(CRONS.length).toBeGreaterThan(0)
  expect(CRONS.map((cron) => cron.path).sort()).toEqual(Object.keys(ROUTES).sort())
  return CRONS.flatMap(({ path }) =>
    (['GET', 'POST'] as const).flatMap((method) => {
      const handler = ROUTES[path][method]
      return handler ? [{ path, method, handler }] : []
    }),
  )
}

const request = (path: string, method: string, authorization?: string) =>
  new NextRequest(`https://lero.al${path}`, { method, headers: authorization ? { authorization } : {} })

beforeEach(() => {
  doubles.monitor.mockReset()
  vi.stubEnv('CRON_SECRET', SECRET)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('the sign of life stands after the check of the secret (AC3)', () => {
  it('[SEC-1259-CHECKIN-DENY] every path of vercel.json answers 401 without the secret and with a wrong one, and sends no sign', async () => {
    for (const { path, method, handler } of everyHandler()) {
      for (const authorization of [undefined, 'Bearer wrong']) {
        const response = await handler(request(path, method, authorization))
        expect(response.status, `${method} ${path} ${authorization}`).toBe(401)
      }
    }
    expect(doubles.monitor).not.toHaveBeenCalled()
  })

  it('[SEC-1259-CHECKIN-ALLOW] with the secret every path hands its job to the monitor once, under the name of its folder', async () => {
    for (const { path, method, handler } of everyHandler()) {
      const monitored = new Response('monitored')
      doubles.monitor.mockReset().mockResolvedValue(monitored)

      const response = await handler(request(path, method, `Bearer ${SECRET}`)).catch((error: unknown) => error)

      expect(doubles.monitor.mock.calls, `${method} ${path}`).toEqual([[path.split('/').pop(), expect.any(Function)]])
      expect(response, `${method} ${path}`).toBe(monitored)
    }
  })
})

describe('every job is watched (AC6)', () => {
  it('each folder of a job stands once in vercel.json, every schedule is daily, no two share an hour, and the hours are the monitor\'s', () => {
    const root = join(process.cwd(), 'src/app/api/cron')
    const folders = readdirSync(root).filter((name) => existsSync(join(root, name, 'route.ts')))
    expect(folders.length).toBeGreaterThan(0)
    expect(CRONS.map((cron) => cron.path).sort()).toEqual(folders.map((folder) => `/api/cron/${folder}`).sort())

    const DAILY = /^\d{1,2} (\d{1,2}) \* \* \*$/
    const hours = CRONS.map(({ path, schedule }) => {
      const hour = DAILY.exec(schedule)?.[1]
      expect(hour, `${path}: ${schedule}`).toBeDefined()
      return Number(hour)
    })
    expect(hours.length).toBeGreaterThan(0)
    expect(new Set(hours).size).toBe(hours.length)
    expect(CRON_MONITOR.schedule.value).toBe(`0 ${[...hours].sort((a, b) => a - b).join(',')} * * *`)
  })
})
