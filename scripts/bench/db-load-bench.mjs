// Task 1156: the database calls of one guest view, per page type, measured on the local stack only.
//
// Usage (the production build started on the local stack, `.claude/rules/project-facts.md`):
//   node scripts/bench/db-load-bench.mjs [--views=20] [--base-url=http://127.0.0.1:3000] [--database-url=<the local one>]
//
// For each page type of PAGE_TYPES it resets pg_stat_statements on the local database, opens each of its pages N times
// in a fresh guest browser context with images blocked, runs supabase/sql_migrations/task1156/task1156-load-report.sql
// there and prints the calls per view, per role and per top statement. Before the first page type it opens the home page
// once and stops when no call by anon or authenticator reached the local counters: the build then reads another
// database (threat S2). It reaches nothing but the two local addresses: a base URL whose host is not 127.0.0.1 or
// localhost and any database URL but the CLI's fixed local one are refused before anything connects (threat S1). The
// URLs come only from the arguments; the script reads no environment variable and no env file.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { isEntryPoint } from '../lib/entry-point.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const REPORT_FILE = path.join(ROOT, 'supabase', 'sql_migrations', 'task1156', 'task1156-load-report.sql')

/** the Supabase CLI's fixed local database: its default port and credentials, synthetic data only */
export const LOCAL_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const DEFAULT_BASE_URL = 'http://127.0.0.1:3000'
const DEFAULT_VIEWS = 20
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])
const RESET = 'select extensions.pg_stat_statements_reset()'

/** the fixed guest workload; the detail slugs and the location id are rows of task1156-seed.sql */
export const PAGE_TYPES = [
  { type: 'home', paths: ['/sq'] },
  { type: 'search', paths: ['/sq/listings'] },
  { type: 'search-filtered', paths: ['/sq/listings?type=sale&property_type=apartment&location_id=37&price_min=1000'] },
  { type: 'detail', paths: [1, 2, 3, 4, 5].map((n) => `/sq/listings/bench-listing-${n}`) },
  { type: 'static', paths: ['/sq/about'] },
  { type: 'contact', paths: ['/sq/contact'] },
]

/** the base URL when it is http on 127.0.0.1 or localhost; anything else throws */
export function localBaseUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`refused: the base URL is not a URL`)
  }
  if (url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error(`refused: the base URL must be http on 127.0.0.1 or localhost, got host ${url.hostname}`)
  }
  return url.origin
}

/** the database URL when it is the CLI's fixed local one; anything else throws (its parts are never printed) */
export function localDatabaseUrl(raw) {
  let url
  let fixed
  try {
    url = new URL(raw)
    fixed = new URL(LOCAL_DATABASE_URL)
  } catch {
    throw new Error('refused: the database URL is not a URL')
  }
  const same = url.protocol === fixed.protocol && url.hostname === fixed.hostname && url.port === fixed.port
    && url.username === fixed.username && url.password === fixed.password && url.pathname === fixed.pathname
    && url.search === '' && url.hash === ''
  if (!same) throw new Error('refused: the database URL must be the local stack, ' + LOCAL_DATABASE_URL.replace(/:[^:@/]+@/, ':***@'))
  return raw
}

/** `--views=<n>`, `--base-url=<url>`, `--database-url=<url>`; each value checked */
export function parseArgs(argv) {
  const opts = { baseUrl: DEFAULT_BASE_URL, databaseUrl: LOCAL_DATABASE_URL, views: DEFAULT_VIEWS }
  for (const arg of argv) {
    const eq = arg.indexOf('=')
    const name = eq < 0 ? arg : arg.slice(0, eq)
    const value = eq < 0 ? '' : arg.slice(eq + 1)
    if (name === '--views') {
      const n = Number(value)
      if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('--views must be a whole number from 1 to 1000')
      opts.views = n
    } else if (name === '--base-url') opts.baseUrl = value
    else if (name === '--database-url') opts.databaseUrl = value
    else throw new Error(`unknown argument ${name}`)
  }
  opts.baseUrl = localBaseUrl(opts.baseUrl)
  opts.databaseUrl = localDatabaseUrl(opts.databaseUrl)
  return opts
}

const num = (v) => Number(v ?? 0)

/** throws unless the report rows hold a call by anon or authenticator */
export function assertWarmup(rows) {
  const reached = rows.some((r) => num(r.part) === 1 && (r.role === 'anon' || r.role === 'authenticator') && num(r.calls) > 0)
  if (!reached) {
    throw new Error('the warm-up view of the home page left no call by anon or authenticator on the local database: the build reads another database')
  }
}

/** the printed lines of one page type: the window's calls per view, then per role, then per top statement */
export function formatPageType(type, views, rows) {
  const per = (v) => (num(v) / views).toFixed(2)
  const lines = []
  const total = rows.find((r) => num(r.part) === 0)
  lines.push(`== ${type}: ${views} views, ${per(total?.calls)} calls per view (${num(total?.calls)} calls)`)
  for (const r of rows.filter((x) => num(x.part) === 1)) lines.push(`  role ${r.role}: ${per(r.calls)} calls per view (${num(r.calls)} calls)`)
  for (const r of rows.filter((x) => num(x.part) === 2)) {
    const text = String(r.query ?? '').replace(/\s+/g, ' ').trim()
    lines.push(`  top ${r.n} ${r.role}: ${per(r.calls)} calls per view, ${(num(r.rows) / views).toFixed(1)} rows per view: ${text}`)
  }
  return lines
}

/** opens one page in a fresh guest context, images blocked; an HTTP error status stops the run */
async function visit(browser, baseUrl, route) {
  const context = await browser.newContext()
  try {
    await context.route('**/*', (r) => (r.request().resourceType() === 'image' ? r.abort() : r.continue()))
    const page = await context.newPage()
    const response = await page.goto(baseUrl + route, { waitUntil: 'networkidle', timeout: 60000 })
    const status = response ? response.status() : 0
    if (status === 0 || status >= 400) throw new Error(`${route}: HTTP ${status || 'no response'}`)
  } finally {
    await context.close()
  }
}

async function report(client, readReport) {
  const { rows } = await client.query(readReport())
  return rows
}

async function defaultConnect(url) {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15000 })
  await client.connect()
  return client
}

async function defaultLaunch() {
  const { chromium } = await import('playwright')
  return chromium.launch()
}

/** the database client, the browser, the report query and the output of a real run */
export const DEFAULT_DEPS = {
  connect: defaultConnect,
  launch: defaultLaunch,
  readReport: () => readFileSync(REPORT_FILE, 'utf8'),
  log: (line) => console.log(line),
}

/** the whole run; `deps` replaces the database client, the browser, the report query and the output in tests */
export async function run(argv, deps = DEFAULT_DEPS) {
  const opts = parseArgs(argv)
  const client = await deps.connect(opts.databaseUrl)
  let browser
  try {
    browser = await deps.launch()
    await client.query(RESET)
    await visit(browser, opts.baseUrl, PAGE_TYPES[0].paths[0])
    assertWarmup(await report(client, deps.readReport))
    const results = []
    for (const pageType of PAGE_TYPES) {
      await client.query(RESET)
      for (const route of pageType.paths) {
        for (let i = 0; i < opts.views; i += 1) await visit(browser, opts.baseUrl, route)
      }
      const rows = await report(client, deps.readReport)
      const views = pageType.paths.length * opts.views
      deps.log(formatPageType(pageType.type, views, rows).join('\n'))
      results.push({ type: pageType.type, views, rows })
    }
    return results
  } finally {
    if (browser) await browser.close()
    await client.end()
  }
}

if (isEntryPoint(import.meta.url)) {
  run(process.argv.slice(2)).catch((e) => {
    console.error(`db-load-bench: ${e?.message ?? e}`)
    process.exitCode = 1
  })
}
