// @vitest-environment node
/**
 * Task 1156 AC2: scripts/bench/db-load-bench.mjs measures the database calls of a fixed guest workload on the local stack
 * only. It refuses a base URL whose host is not 127.0.0.1 or localhost and a database URL other than the CLI's fixed local
 * one (threat S1); it refuses to go on when the warm-up view of the home page leaves the local counters of `anon` and
 * `authenticator` at zero, because the build then reads another database (threat S2); and it prints, per page type, the
 * calls per view from the rows of supabase/sql_migrations/task1156/task1156-load-report.sql.
 *
 * Importing the module must not start a run (the entry-point guard).
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_DEPS, LOCAL_DATABASE_URL, PAGE_TYPES, assertWarmup, formatPageType, localBaseUrl, localDatabaseUrl, parseArgs, run } from '../db-load-bench.mjs'

/**
 * The report file is internal (Task 1115) and absent from the public tree: while `answering` is set, the case of the
 * default `deps` gets its read answered here; every other read, and every read of the run() cases, is real.
 */
const report = vi.hoisted(() => ({ answering: false, reads: [] as unknown[][] }))
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const readFileSync = ((...args: Parameters<typeof actual.readFileSync>) => {
    if (report.answering && String(args[0]).endsWith('task1156-load-report.sql')) {
      report.reads.push(args)
      return 'select 1'
    }
    return actual.readFileSync(...args)
  }) as typeof actual.readFileSync
  return { ...actual, readFileSync, default: { ...actual, readFileSync } }
})

const role = (name: string, calls: number) => ({ part: 1, section: 'role', n: '1', role: name, calls: String(calls), rows: '0', total_ms: '0', mean_ms: null, calls_pct: null, query: null })
const top = (n: number, name: string, calls: number, rows: number, query: string) => ({ part: 2, section: 'top', n: String(n), role: name, calls: String(calls), rows: String(rows), total_ms: null, mean_ms: '0.1', calls_pct: '10', query })
const windowRow = (calls: number) => ({ part: 0, section: 'window', n: null, role: null, calls: String(calls), rows: '0', total_ms: '0', mean_ms: null, calls_pct: null, query: null })

describe('db-load-bench base URL (Task 1156 AC2, S1)', () => {
  it('accepts http on 127.0.0.1 and localhost', () => {
    expect(localBaseUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000')
    expect(localBaseUrl('http://localhost:3000/')).toBe('http://localhost:3000')
  })

  it.each([
    'https://lero.al',
    'http://lero.al',
    'http://127.0.0.1.lero.al:3000',
    'http://127.0.0.1:3000@lero.al',
    'http://10.0.0.5:3000',
    'https://127.0.0.1:3000',
    'not a url',
  ])('refuses %s', (url) => {
    expect(() => localBaseUrl(url)).toThrow(/refused/)
  })
})

describe('db-load-bench database URL (Task 1156 AC2, S1)', () => {
  it('accepts only the CLI fixed local database', () => {
    expect(LOCAL_DATABASE_URL).toBe('postgresql://postgres:postgres@127.0.0.1:54322/postgres')
    expect(localDatabaseUrl(LOCAL_DATABASE_URL)).toBe(LOCAL_DATABASE_URL)
  })

  it.each([
    ['the live pooler', ['postgresql://postgres.', 'bmxkzcxaojgmpgzawwtn', ':pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres'].join('')],
    ['another port', 'postgresql://postgres:postgres@127.0.0.1:5432/postgres'],
    ['another database', 'postgresql://postgres:postgres@127.0.0.1:54322/other'],
    ['another user', 'postgresql://anon:postgres@127.0.0.1:54322/postgres'],
    ['another host', 'postgresql://postgres:postgres@10.0.0.5:54322/postgres'],
    ['a host given as a parameter', 'postgresql://postgres:postgres@127.0.0.1:54322/postgres?host=db.example.invalid'],
    ['another scheme', 'http://postgres:postgres@127.0.0.1:54322/postgres'],
    ['no URL', 'not a url'],
  ])('refuses %s', (_name, url) => {
    expect(() => localDatabaseUrl(url)).toThrow(/refused/)
  })

  it('takes the database URL only from its own argument, never from the environment or an env file', () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), 'scripts/bench/db-load-bench.mjs'), 'utf8').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
    expect(source).not.toMatch(/process\.env|\.env\b|dotenv|env-file/)
  })
})

describe('db-load-bench arguments (Task 1156 AC2)', () => {
  it('defaults to the local build, the local database and 20 views', () => {
    expect(parseArgs([])).toEqual({ baseUrl: 'http://127.0.0.1:3000', databaseUrl: LOCAL_DATABASE_URL, views: 20 })
  })

  it('reads --views, --base-url and --database-url, each checked', () => {
    expect(parseArgs(['--views=3', '--base-url=http://localhost:3000'])).toEqual({ baseUrl: 'http://localhost:3000', databaseUrl: LOCAL_DATABASE_URL, views: 3 })
    expect(() => parseArgs(['--base-url=https://lero.al'])).toThrow(/refused/)
    expect(() => parseArgs(['--database-url=postgresql://postgres:postgres@127.0.0.1:5432/postgres'])).toThrow(/refused/)
    expect(() => parseArgs(['--views=0'])).toThrow(/views/)
    expect(() => parseArgs(['--views=abc'])).toThrow(/views/)
    expect(() => parseArgs(['--other'])).toThrow(/unknown/)
  })

  it('opens the fixed page list: home, search with and without filters, five listing details, one static page, contact', () => {
    expect(PAGE_TYPES.map((p: { type: string }) => p.type)).toEqual(['home', 'search', 'search-filtered', 'detail', 'static', 'contact'])
    expect(PAGE_TYPES.find((p: { type: string }) => p.type === 'detail')?.paths).toHaveLength(5)
    for (const p of PAGE_TYPES) for (const route of p.paths) expect(route).toMatch(/^\/sq(\/|$)/)
  })
})

describe('db-load-bench warm-up (Task 1156 AC2, S2)', () => {
  it('refuses to go on when the warm-up left no call by anon or authenticator', () => {
    expect(() => assertWarmup([windowRow(4), role('postgres', 4)])).toThrow(/another database/)
    expect(() => assertWarmup([windowRow(0), role('anon', 0)])).toThrow(/another database/)
  })

  it('goes on when anon or authenticator called the local database', () => {
    expect(() => assertWarmup([windowRow(6), role('anon', 5), role('postgres', 1)])).not.toThrow()
    expect(() => assertWarmup([windowRow(2), role('authenticator', 2)])).not.toThrow()
  })
})

describe('db-load-bench output (Task 1156 AC2)', () => {
  it('prints calls per view per role and per top statement from the report rows', () => {
    const lines = formatPageType('home', 20, [windowRow(100), role('anon', 80), role('postgres', 20), top(1, 'anon', 40, 400, 'SELECT  "id",\n "slug" FROM "public"."listings" LIMIT $1')])
    expect(lines).toEqual([
      '== home: 20 views, 5.00 calls per view (100 calls)',
      '  role anon: 4.00 calls per view (80 calls)',
      '  role postgres: 1.00 calls per view (20 calls)',
      '  top 1 anon: 2.00 calls per view, 20.0 rows per view: SELECT "id", "slug" FROM "public"."listings" LIMIT $1',
    ])
  })
})

describe('db-load-bench run (Task 1156 AC2)', () => {
  const fakeBrowser = () => {
    const goto = vi.fn(async (_url: string, _options?: object) => ({ status: (): number => 200 }))
    const context = { route: vi.fn(async () => {}), newPage: vi.fn(async () => ({ goto })), close: vi.fn(async () => {}) }
    return { browser: { newContext: vi.fn(async () => context), close: vi.fn(async () => {}) }, goto }
  }
  /** the test doubles of the client, the browser and the output, typed as run() takes them */
  const deps = (d: object) => d as unknown as Parameters<typeof run>[1]

  it('never connects when a URL is refused', async () => {
    const connect = vi.fn()
    const launch = vi.fn()
    await expect(run(['--base-url=https://lero.al'], deps({ connect, launch, log: () => {} }))).rejects.toThrow(/refused/)
    await expect(run(['--database-url=postgresql://postgres:postgres@db.example.invalid:54322/postgres'], deps({ connect, launch, log: () => {} }))).rejects.toThrow(/refused/)
    expect(connect).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })

  it('stops after the warm-up view when the local counters stay at zero, and opens no page type', async () => {
    const { browser, goto } = fakeBrowser()
    const query = vi.fn(async (sql: string) => ({ rows: sql.includes('pg_stat_statements_reset') ? [] : [windowRow(1), role('postgres', 1)] }))
    const end = vi.fn(async () => {})
    await expect(run([], deps({ connect: async () => ({ query, end }), launch: async () => browser, readReport: () => 'select report', log: () => {} }))).rejects.toThrow(/another database/)
    expect(goto).toHaveBeenCalledTimes(1)
    expect(goto.mock.calls[0][0]).toBe('http://127.0.0.1:3000/sq')
    expect(end).toHaveBeenCalled()
    expect(browser.close).toHaveBeenCalled()
  })

  it('resets the counters before each page type, opens each page N times with images blocked, and prints each page type', async () => {
    const { browser, goto } = fakeBrowser()
    const query = vi.fn(async (sql: string) => ({ rows: sql.includes('pg_stat_statements_reset') ? [] : [windowRow(10), role('anon', 10)] }))
    const log = vi.fn()
    await run(['--views=2'], deps({ connect: async () => ({ query, end: async () => {} }), launch: async () => browser, readReport: () => 'select report', log }))
    const resets = query.mock.calls.filter(([sql]) => sql === 'select extensions.pg_stat_statements_reset()').length
    expect(resets).toBe(1 + PAGE_TYPES.length)
    const pages = PAGE_TYPES.reduce((sum: number, p: { paths: string[] }) => sum + p.paths.length, 0)
    expect(goto).toHaveBeenCalledTimes(1 + 2 * pages)
    expect(log.mock.calls.map(([line]) => String(line).split('\n')[0])).toEqual(PAGE_TYPES.map((p: { type: string; paths: string[] }) => `== ${p.type}: ${2 * p.paths.length} views, ${(10 / (2 * p.paths.length)).toFixed(2)} calls per view (10 calls)`))
    const context = await browser.newContext()
    const [, handler] = (context.route as ReturnType<typeof vi.fn>).mock.calls[0]
    const abort = vi.fn()
    const cont = vi.fn()
    handler({ request: () => ({ resourceType: () => 'image' }), abort, continue: cont })
    handler({ request: () => ({ resourceType: () => 'document' }), abort, continue: cont })
    expect(abort).toHaveBeenCalledTimes(1)
    expect(cont).toHaveBeenCalledTimes(1)
  })

  it('stops when a page answers an error status', async () => {
    const { browser, goto } = fakeBrowser()
    goto.mockImplementation(async () => ({ status: () => 421 }))
    await expect(run([], deps({ connect: async () => ({ query: async () => ({ rows: [] }), end: async () => {} }), launch: async () => browser, log: () => {} }))).rejects.toThrow(/HTTP 421/)
  })

  it('reads the report query from supabase/sql_migrations/task1156/task1156-load-report.sql by default', () => {
    report.answering = true
    try {
      expect(DEFAULT_DEPS.readReport()).toBe('select 1')
    } finally {
      report.answering = false
    }
    expect(report.reads).toEqual([[path.resolve(process.cwd(), 'supabase/sql_migrations/task1156/task1156-load-report.sql'), 'utf8']])
  })
})
