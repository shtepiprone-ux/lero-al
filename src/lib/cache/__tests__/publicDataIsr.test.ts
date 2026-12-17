// @vitest-environment node
/**
 * Task 1211 AC1-AC3: the guest pages are kept by ISR (`revalidate = 300`) and read their rows through `readPublic`. The Upstash client sent every command with
 * `cache: 'no-store'`, which Next.js does not allow inside a page it keeps: the fetch marked the route dynamic and the finished page answered 500, with Redis never reached.
 * This file runs the REAL `readPublic`, the REAL `@upstash/redis` client and the REAL patched `fetch` of Next.js (`createPatchedFetcher`) inside the work and
 * work-unit stores of an ISR render (`prerender-legacy`, `revalidate` 300). Only the network is a stub: an origin that answers the Upstash pipeline form
 * `[{ "result": ... }]`. The URL and the token are synthetic placeholders.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createRequire } from 'node:module'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const URL_VALUE = 'https://placeholder-redis.example.test'
const TOKEN_VALUE = 'placeholder-token-SECRET'
const ROW = { id: 7, slug: 'sunny-flat' }
const ROW_KEY = 'lero:local:listings:0:sunny-flat'

type Store = { run: <T>(value: unknown, fn: () => T) => T }
type FetchFn = (input: string, init?: RequestInit) => Promise<Response>
type PatchedModule = { createPatchedFetcher: (origin: FetchFn, stores: { workAsyncStorage: Store; workUnitAsyncStorage: Store }) => FetchFn }

let stores: { workAsyncStorage: Store; workUnitAsyncStorage: Store }
let createPatchedFetcher: PatchedModule['createPatchedFetcher']

// Next.js reads `globalThis.AsyncLocalStorage` once, when its stores load, so it is set first; every module is loaded by Node itself (`createRequire`), not by Vitest.
beforeAll(() => {
  const saved = (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage
  ;(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage
  try {
    const load = createRequire(import.meta.url)
    stores = {
      workAsyncStorage: load('next/dist/server/app-render/work-async-storage.external.js').workAsyncStorage,
      workUnitAsyncStorage: load('next/dist/server/app-render/work-unit-async-storage.external.js').workUnitAsyncStorage,
    }
    createPatchedFetcher = (load('next/dist/server/lib/patch-fetch.js') as PatchedModule).createPatchedFetcher
  } finally {
    ;(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = saved
  }
})

/** the origin: records every request and answers an Upstash pipeline of `get` and `set` commands from `data`, or rejects like a network that is down */
function origin(data: Map<string, string>, down = false) {
  const requests: { url: string; commands: string[][] }[] = []
  const fetchFn: FetchFn = async (input, init) => {
    const commands = JSON.parse(String(init?.body)) as string[][]
    requests.push({ url: String(input), commands })
    if (down) throw new TypeError('fetch failed')
    const answers = commands.map(([name, key, value]) => {
      if (name.toLowerCase() === 'get') return { result: data.get(key) ?? null }
      if (name.toLowerCase() === 'set') { data.set(key, value); return { result: 'OK' } }
      return { error: `unexpected command ${name}` }
    })
    return new Response(JSON.stringify(answers), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { requests, fetchFn }
}

/** an `incrementalCache` that records every call: Next.js's data cache must stay untouched (AC3) */
function recordingCache() {
  const calls: string[] = []
  const cache = {
    generateCacheKey: async () => { calls.push('generateCacheKey'); return 'key' },
    lock: async () => { calls.push('lock'); return () => {} },
    get: async () => { calls.push('get'); return null },
    set: async () => { calls.push('set') },
  }
  return { calls, cache }
}

const ENV = { ...process.env }
const originalFetch = globalThis.fetch

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  delete process.env.VERCEL_ENV
  delete process.env.KV_REST_API_URL
  delete process.env.KV_REST_API_TOKEN
  process.env.UPSTASH_REDIS_REST_URL = URL_VALUE
  process.env.UPSTASH_REDIS_REST_TOKEN = TOKEN_VALUE
})
afterEach(() => {
  process.env = { ...ENV }
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

/** one `readPublic` call (or more) inside an ISR render of `/[locale]/guest`: `revalidate = 300`, the way the page's own render starts */
async function inIsrRender<T>(data: Map<string, string>, run: (readPublic: typeof import('../publicData').readPublic) => Promise<T>, down = false) {
  const net = origin(data, down)
  globalThis.fetch = createPatchedFetcher(net.fetchFn, stores) as typeof globalThis.fetch
  const { calls, cache } = recordingCache()
  const work: Record<string, unknown> = {
    route: '/[locale]/guest', isStaticGeneration: true, isBuildTimePrerendering: false, forceStatic: false, forceDynamic: false, fetchMetrics: [], nextFetchId: 1, incrementalCache: cache,
  }
  const unit: Record<string, unknown> = {
    type: 'prerender-legacy', phase: 'render', revalidate: 300, expire: 3600, stale: 0, tags: [], implicitTags: { tags: [], expirationsByCacheKind: new Map() },
  }
  const { readPublic } = await import('../publicData')
  const result = await stores.workAsyncStorage.run(work, () => stores.workUnitAsyncStorage.run(unit, () => run(readPublic)))
  return { result, work, unit, requests: net.requests, cacheCalls: calls }
}

/** the page stays kept: Next.js did not mark the route dynamic and the time to revalidate is still five minutes */
function expectKept(render: { work: Record<string, unknown>; unit: Record<string, unknown> }) {
  expect(render.work.dynamicUsageDescription).toBeUndefined()
  expect(render.unit.revalidate).toBe(300)
}

describe('Task 1211 AC1: a Redis hit inside an ISR render', () => {
  it('returns the stored row, never calls the loader, sends the generation and the row, and keeps the page cacheable', async () => {
    const loader = vi.fn(async () => ({ id: 0, slug: 'from-the-database' }))
    const render = await inIsrRender(new Map([[ROW_KEY, JSON.stringify(ROW)]]), (readPublic) => readPublic('listings', 'sunny-flat', loader))
    expect(render.result).toEqual(ROW)
    expect(loader).not.toHaveBeenCalled()
    expect(render.requests).toHaveLength(2)
    expect(render.requests.map((r) => r.url)).toEqual([`${URL_VALUE}/pipeline`, `${URL_VALUE}/pipeline`])
    expect(render.requests.map((r) => r.commands[0][0].toLowerCase())).toEqual(['get', 'get'])
    expectKept(render)
  })
})

describe('Task 1211 AC2: a miss and a failing Redis inside an ISR render', () => {
  it('on a miss returns the loader row, sends it with `set`, and keeps the page cacheable', async () => {
    const data = new Map<string, string>()
    const loader = vi.fn(async () => ROW)
    const render = await inIsrRender(data, (readPublic) => readPublic('listings', 'sunny-flat', loader))
    expect(render.result).toEqual(ROW)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(render.requests.map((r) => r.commands[0][0].toLowerCase())).toEqual(['get', 'get', 'set'])
    expect(data.get(ROW_KEY)).toBe(JSON.stringify(ROW))
    expectKept(render)
  })

  it('when the origin rejects returns the loader row and keeps the page cacheable', async () => {
    const loader = vi.fn(async () => ROW)
    const render = await inIsrRender(new Map(), (readPublic) => readPublic('listings', 'sunny-flat', loader), true)
    expect(render.result).toEqual(ROW)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(render.requests.length).toBeGreaterThanOrEqual(1) // Redis was reached; the failure is the network's
    expectKept(render)
  })
})

describe('Task 1211 AC3: no Redis answer enters the data cache of Next.js', () => {
  it('two reads of one row send four requests and call nothing on the incrementalCache', async () => {
    const loader = vi.fn(async () => ROW)
    const render = await inIsrRender(new Map([[ROW_KEY, JSON.stringify(ROW)]]), async (readPublic) => [
      await readPublic('listings', 'sunny-flat', loader),
      await readPublic('listings', 'sunny-flat', loader),
    ])
    expect(render.result).toEqual([ROW, ROW])
    expect(render.requests).toHaveLength(4) // both reads went to Redis: the second answer was not kept by Next.js
    expect(render.cacheCalls).toEqual([])
    expectKept(render)
  })
})
