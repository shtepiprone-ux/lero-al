/**
 * Task 1259: the sign of life of the daily jobs of vercel.json. Vercel calls a job once, does not retry it and may not reach it at all, so Sentry's one cron monitor
 * expects a check-in in each of the jobs' hours: a missing or failed one opens an issue (docs/integrations.md, "Daily jobs and Sentry").
 *
 * Only the job's fixed name, the status and the monitor's settings leave: never the request, the answer, an error's text or the breadcrumbs of the request, which hold
 * the jobs' log lines and the addresses the server called, with ids. A call of Sentry that fails never reaches the job.
 */
import * as Sentry from '@sentry/nextjs'

export const CRON_MONITOR_SLUG = 'daily-jobs'

/** sent with every check-in, so Sentry makes the monitor from it; its hours are those of vercel.json (src/app/api/cron/__tests__/monitored.security.test.ts) */
export const CRON_MONITOR = {
  schedule: { type: 'crontab', value: '0 0,3,4,5,6,7,8,9,10 * * *' },
  timezone: 'Etc/UTC',
  // minutes: a job starts anywhere inside its hour, and no two jobs are closer than an hour
  checkinMargin: 60,
  // minutes: the longest run of a function on the Hobby plan is 300 seconds
  maxRuntime: 6,
  failureIssueThreshold: 1,
  recoveryThreshold: 1,
} satisfies Parameters<typeof Sentry.captureCheckIn>[1]

const FLUSH_TIMEOUT_MS = 2000

function quietly(report: () => void): void {
  try {
    report()
  } catch {
    // a report that cannot be sent never stops a job
  }
}

/** a job may answer 200 and only count what failed in `errors`; an answer that cannot be read counts as failed */
async function failedByAnswer(response: Response): Promise<boolean> {
  if (response.status >= 400) return true
  try {
    const body: unknown = await response.clone().json()
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return true
    const { errors } = body as { errors?: unknown }
    return typeof errors === 'number' && errors > 0
  } catch {
    return true
  }
}

/** an issue that names the job: the monitor's own issue names only the monitor */
function reportFailure(job: string): void {
  Sentry.withScope((scope) => {
    scope.addEventProcessor((event) => ({ ...event, breadcrumbs: [], request: undefined }))
    Sentry.captureMessage(`Daily job failed: ${job}`, 'error')
  })
}

/** Runs a job between two check-ins of the monitor, in production only, and returns its very response or throws its very error. */
export async function monitorCronJob<T extends Response>(job: string, run: () => Promise<T>): Promise<T> {
  if (process.env.VERCEL_ENV !== 'production') return run()

  let checkInId = ''
  quietly(() => {
    checkInId = Sentry.captureCheckIn({ monitorSlug: CRON_MONITOR_SLUG, status: 'in_progress' }, CRON_MONITOR)
  })

  let failed = true
  try {
    const response = await run()
    failed = await failedByAnswer(response)
    return response
  } finally {
    quietly(() => {
      Sentry.captureCheckIn({ monitorSlug: CRON_MONITOR_SLUG, status: failed ? 'error' : 'ok', checkInId }, CRON_MONITOR)
    })
    if (failed) quietly(() => reportFailure(job))
    try {
      // the function may end with the answer: the check-in leaves first
      await Sentry.flush(FLUSH_TIMEOUT_MS)
    } catch {
      // as above
    }
  }
}
