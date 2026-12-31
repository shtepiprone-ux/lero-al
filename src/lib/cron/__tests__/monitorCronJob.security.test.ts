// @vitest-environment node
/**
 * Task 1259: the sign of life of a daily job (`monitorCronJob`). In production a job that worked sends `in_progress` and `ok` with one id; a thrown error, a status of
 * 400 or higher, an answer that is no JSON object or one that counts `errors` sends `error` and a message of its own. Only the job's name, the status and the monitor's
 * settings leave (SEC-1259-DATA-DENY), and a Sentry that fails stops no job (SEC-1259-OUTAGE). Every id, address and text here is synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CRON_MONITOR, CRON_MONITOR_SLUG, monitorCronJob } from '../monitorCronJob'

const sentry = vi.hoisted(() => ({ captureCheckIn: vi.fn(), captureMessage: vi.fn(), flush: vi.fn(), withScope: vi.fn() }))
vi.mock('@sentry/nextjs', () => sentry)

beforeEach(() => {
  vi.resetAllMocks()
  sentry.captureCheckIn.mockReturnValue('check-1')
  sentry.flush.mockResolvedValue(true)
  sentry.withScope.mockImplementation((work: (scope: { addEventProcessor: () => void }) => unknown) => work({ addEventProcessor: () => {} }))
  vi.stubEnv('VERCEL_ENV', 'production')
})
afterEach(() => { vi.unstubAllEnvs() })

const answer = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
const statuses = () => sentry.captureCheckIn.mock.calls.map(([checkIn]) => checkIn.status)

describe('a job that worked (AC1)', () => {
  it('sends in_progress before it runs and ok after it, with one id and the monitor, and gets its own response back', async () => {
    const response = answer({ deleted: 3, errors: 0 })
    const run = vi.fn(async () => {
      expect(statuses()).toEqual(['in_progress'])
      return response
    })

    await expect(monitorCronJob('inactivity', run)).resolves.toBe(response)

    expect(run).toHaveBeenCalledOnce()
    const monitor = {
      schedule: { type: 'crontab', value: '0 0,3,4,5,6,7,8,9,10 * * *' },
      timezone: 'Etc/UTC',
      checkinMargin: 60,
      maxRuntime: 6,
      failureIssueThreshold: 1,
      recoveryThreshold: 1,
    }
    expect([CRON_MONITOR_SLUG, CRON_MONITOR]).toEqual(['daily-jobs', monitor])
    expect(sentry.captureCheckIn.mock.calls).toEqual([
      [{ monitorSlug: 'daily-jobs', status: 'in_progress' }, monitor],
      [{ monitorSlug: 'daily-jobs', status: 'ok', checkInId: 'check-1' }, monitor],
    ])
    expect(sentry.captureMessage).not.toHaveBeenCalled()
    expect(sentry.flush).toHaveBeenCalledWith(2000)
    // the job's own answer is still unread: only a copy was read
    expect(response.bodyUsed).toBe(false)
  })

  it.each([undefined, 'preview'])('with VERCEL_ENV %s nothing is sent and the job runs', async (environment) => {
    vi.stubEnv('VERCEL_ENV', environment)
    const response = answer({ errors: 1 })
    const run = vi.fn(async () => response)

    await expect(monitorCronJob('inactivity', run)).resolves.toBe(response)

    expect(run).toHaveBeenCalledOnce()
    for (const call of Object.values(sentry)) expect(call).not.toHaveBeenCalled()
  })
})

describe('what counts as failed (AC2)', () => {
  it.each<[string, () => Response]>([
    ['status 400', () => answer({ errors: 0 }, 400)],
    ['status 500', () => answer({ error: 'read_failed' }, 500)],
    ['an empty body', () => new Response(null)],
    ['a body that is no JSON', () => answer('<html></html>')],
    ['a list, no JSON object', () => answer([])],
    ['null, no JSON object', () => answer(null)],
    ['errors: 1', () => answer({ deleted: 2, errors: 1 })],
  ])('%s sends an error check-in and the job\'s own message, and the response is the job\'s', async (_what, make) => {
    const response = make()

    await expect(monitorCronJob('price-alerts', async () => response)).resolves.toBe(response)

    expect(statuses()).toEqual(['in_progress', 'error'])
    expect(sentry.captureCheckIn.mock.calls[1][0]).toMatchObject({ checkInId: 'check-1' })
    expect(sentry.captureMessage.mock.calls).toEqual([['Daily job failed: price-alerts', 'error']])
    expect(response.bodyUsed).toBe(false)
  })

  it.each<[string, unknown]>([
    ['errors: 0', { checked: 4, errors: 0 }],
    ['an answer without errors (listing-activity)', { ok: true, rowsWritten: 2 }],
  ])('%s sends ok and no message', async (_what, body) => {
    await monitorCronJob('listing-activity', async () => answer(body))

    expect(statuses()).toEqual(['in_progress', 'ok'])
    expect(sentry.captureMessage).not.toHaveBeenCalled()
  })

  it('a thrown error sends error and the message, and the error thrown is the job\'s own', async () => {
    const failure = new Error('storage down')

    await expect(monitorCronJob('chats-retention', async () => { throw failure })).rejects.toBe(failure)

    expect(statuses()).toEqual(['in_progress', 'error'])
    expect(sentry.captureMessage.mock.calls).toEqual([['Daily job failed: chats-retention', 'error']])
    expect(sentry.flush).toHaveBeenCalledWith(2000)
  })
})

describe('[SEC-1259-OUTAGE] a Sentry that fails stops no job (AC5)', () => {
  beforeEach(() => {
    sentry.captureCheckIn.mockImplementation(() => { throw new Error('sentry down') })
    sentry.captureMessage.mockImplementation(() => { throw new Error('sentry down') })
    sentry.flush.mockRejectedValue(new Error('sentry down'))
  })

  it('[SEC-1259-OUTAGE] the job runs once and its response comes back; flush is given 2000 ms', async () => {
    const response = answer({ errors: 1 })
    const run = vi.fn(async () => response)

    await expect(monitorCronJob('cloudinary-cleanup', run)).resolves.toBe(response)

    expect(run).toHaveBeenCalledOnce()
    // every call was made and failed: the start, the end, the message and the wait
    expect(sentry.captureCheckIn).toHaveBeenCalledTimes(2)
    expect(sentry.captureMessage).toHaveBeenCalledOnce()
    expect(sentry.flush).toHaveBeenCalledWith(2000)
  })

  it('[SEC-1259-OUTAGE] a job that threw still throws its own error', async () => {
    const failure = new Error('storage down')

    await expect(monitorCronJob('cloudinary-cleanup', async () => { throw failure })).rejects.toBe(failure)
  })
})

describe('[SEC-1259-DATA-DENY] nothing of a job leaves with the signal (AC4)', () => {
  const PRIVATE = ['user-7f3a2c', 'listing-91ab44', 'the row of anna@example.test could not be read']

  it('[SEC-1259-DATA-DENY] an answer with ids and a thrown error with a text leave neither in any call of Sentry', async () => {
    await monitorCronJob('inactivity', async () => answer({ wouldRemindIds: [PRIVATE[0]], would_expire_ids: [PRIVATE[1]], errors: 1 }))
    await expect(monitorCronJob('inactivity', async () => { throw new Error(PRIVATE[2]) })).rejects.toThrow()

    expect(sentry.captureMessage).toHaveBeenCalledTimes(2)
    const sent = JSON.stringify(Object.values(sentry).map((call) => call.mock.calls))
    for (const value of PRIVATE) expect(sent).not.toContain(value)
  })

  it('[SEC-1259-DATA-DENY] the message of a failure takes none of the request\'s breadcrumbs, which hold the jobs\' log lines and the addresses they called (the real SDK)', async () => {
    const real = await vi.importActual<typeof import('@sentry/nextjs')>('@sentry/nextjs')
    const envelopes: unknown[] = []
    // Revision 1 (F4): the SDK's HTTP integration puts the request being answered into the scope, and `requestDataIntegration` writes it into every event
    const REQUEST = ['https://zzsyn-host.example.test/api/cron/inactivity', 'probe=zzSYNquery', 'zzSYNagent/1.0']
    real.init({
      dsn: 'https://synthetic@o4511243338973184.ingest.de.sentry.io/1',
      defaultIntegrations: false,
      integrations: [real.requestDataIntegration()],
      transport: () => ({
        send: async (envelope: unknown) => { envelopes.push(envelope); return {} },
        flush: async () => true,
      }),
    })
    sentry.captureCheckIn.mockImplementation(real.captureCheckIn)
    sentry.captureMessage.mockImplementation(real.captureMessage)
    sentry.flush.mockImplementation(real.flush)
    sentry.withScope.mockImplementation(real.withScope as never)
    try {
      await real.withIsolationScope(async (requestScope) => {
        requestScope.setSDKProcessingMetadata({ normalizedRequest: { method: 'GET', url: REQUEST[0], query_string: REQUEST[1], headers: { 'user-agent': REQUEST[2] } } })
        real.addBreadcrumb({ category: 'console', message: '[cron/inactivity] reminded', data: { userId: PRIVATE[0] } })

        await monitorCronJob('inactivity', async () => answer({ errors: 1 }))

        expect(JSON.stringify(envelopes)).toContain('Daily job failed: inactivity')
        for (const value of [PRIVATE[0], ...REQUEST]) expect(JSON.stringify(envelopes), value).not.toContain(value)
        // the control: the breadcrumb and the request are on the request's scope, and any other event still carries them
        envelopes.length = 0
        real.captureMessage('another event')
        await real.flush(2000)
        for (const value of [PRIVATE[0], ...REQUEST]) expect(JSON.stringify(envelopes), value).toContain(value)
      })
    } finally {
      await real.close()
    }
  })
})
