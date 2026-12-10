// @vitest-environment node
/**
 * Task 1157 AC1 (T3, T4, T5): the cache helper of the guest pages. `readPublic` answers from Upstash Redis on a hit, fills an entry for one hour on a miss, never stores
 * `null`, a thrown loader or an id over 200 characters, and falls back to the loader on any Redis error or timeout with a log line that holds no URL, token or value;
 * `expirePublic` moves the namespace to a new generation. The Redis client is a recording double of `@upstash/redis`; every value is a synthetic placeholder.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const URL_VALUE = 'https://placeholder-redis.example.test'
const TOKEN_VALUE = 'placeholder-token-SECRET'

const redis = vi.hoisted(() => ({
  configs: [] as Record<string, unknown>[],
  commands: [] as unknown[][],
  store: new Map<string, unknown>(),
  failWith: null as Error | null,
  failSetWith: null as Error | null,
  clock: 0,
  takes: 0,
}))

vi.mock('@upstash/redis', () => ({
  Redis: class {
    constructor(config: Record<string, unknown>) { redis.configs.push(config) }
    async get(key: string) {
      redis.clock += redis.takes
      redis.commands.push(['get', key])
      if (redis.failWith) throw redis.failWith
      return redis.store.has(key) ? redis.store.get(key) : null
    }
    async set(key: string, value: unknown, options?: unknown) {
      redis.clock += redis.takes
      redis.commands.push(['set', key, value, options])
      if (redis.failWith) throw redis.failWith
      if (redis.failSetWith) throw redis.failSetWith
      redis.store.set(key, value)
      return 'OK'
    }
    async incr(key: string) {
      redis.clock += redis.takes
      redis.commands.push(['incr', key])
      if (redis.failWith) throw redis.failWith
      const next = Number(redis.store.get(key) ?? 0) + 1
      redis.store.set(key, next)
      return next
    }
  },
}))

import { expirePublic, readPublic } from '../publicData'

const ENV = { ...process.env }
const errors: unknown[][] = []

beforeEach(() => {
  redis.configs.length = 0
  redis.commands.length = 0
  redis.store.clear()
  redis.failWith = null
  redis.failSetWith = null
  redis.clock = 0
  redis.takes = 0
  errors.length = 0
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args) })
  delete process.env.VERCEL_ENV
  delete process.env.KV_REST_API_URL
  delete process.env.KV_REST_API_TOKEN
  process.env.UPSTASH_REDIS_REST_URL = URL_VALUE
  process.env.UPSTASH_REDIS_REST_TOKEN = TOKEN_VALUE
})
afterEach(() => {
  process.env = { ...ENV }
  vi.restoreAllMocks()
})

const sets = () => redis.commands.filter((c) => c[0] === 'set')

describe('Task 1157 AC1: readPublic', () => {
  it('a hit returns the stored entry and never calls the loader', async () => {
    redis.store.set('lero:local:pages:0:about', { id: 1, slug: 'about' })
    const loader = vi.fn(async () => ({ id: 2, slug: 'other' }))
    expect(await readPublic('pages', 'about', loader)).toEqual({ id: 1, slug: 'about' })
    expect(loader).not.toHaveBeenCalled()
    expect(redis.commands).toEqual([['get', 'lero:local:gen:pages'], ['get', 'lero:local:pages:0:about']])
  })

  it('a miss stores the loader value for one hour under lero:local:<namespace>:<generation>:<id>', async () => {
    redis.store.set('lero:local:gen:listings', 4)
    const loader = vi.fn(async () => ({ slug: 'flat-1', status: 'active' }))
    expect(await readPublic('listings', 'meta:flat-1', loader)).toEqual({ slug: 'flat-1', status: 'active' })
    expect(loader).toHaveBeenCalledTimes(1)
    expect(sets()).toEqual([['set', 'lero:local:listings:4:meta:flat-1', { slug: 'flat-1', status: 'active' }, { ex: 3600 }]])
  })

  it('the key carries VERCEL_ENV when it is set', async () => {
    process.env.VERCEL_ENV = 'preview'
    await readPublic('locations', 'popular', async () => [{ id: 1 }])
    expect(sets()).toEqual([['set', 'lero:preview:locations:0:popular', [{ id: 1 }], { ex: 3600 }]])
  })

  it('a null result is returned and never stored', async () => {
    expect(await readPublic('pages', 'missing', async () => null)).toBeNull()
    expect(sets()).toEqual([])
  })

  it('a loader that throws stores nothing and the error reaches the caller', async () => {
    await expect(readPublic('pages', 'about', async () => { throw new Error('db down') })).rejects.toThrow('db down')
    expect(sets()).toEqual([])
  })

  it('an id of 201 characters calls the loader only: no Redis command', async () => {
    const loader = vi.fn(async () => ({ id: 1 }))
    expect(await readPublic('pages', 'a'.repeat(201), loader)).toEqual({ id: 1 })
    expect(loader).toHaveBeenCalledTimes(1)
    expect(redis.commands).toEqual([])
    // the bound is 200: an id of 200 characters is cached
    await readPublic('pages', 'a'.repeat(200), loader)
    expect(sets()).toHaveLength(1)
  })

  it('a Redis error returns the loader value and logs the namespace and the error name only', async () => {
    redis.failWith = Object.assign(new Error(`connect failed ${URL_VALUE} ${TOKEN_VALUE}`), { name: 'UpstashError' })
    const value = { slug: 'flat-1', title: 'placeholder-value' }
    expect(await readPublic('listings', 'page:flat-1', async () => value)).toEqual(value)
    expect(errors).toHaveLength(1)
    const logged = JSON.stringify(errors)
    expect(logged).toContain('listings')
    expect(logged).toContain('UpstashError')
    for (const secret of [URL_VALUE, TOKEN_VALUE, 'placeholder-value', 'connect failed']) expect(logged).not.toContain(secret)
  })

  it('a timeout returns the loader value and logs no URL, token or value', async () => {
    redis.failWith = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    expect(await readPublic('locations', 'regions-cities', async () => [{ id: 7, name_al: 'placeholder-city' }])).toEqual([{ id: 7, name_al: 'placeholder-city' }])
    const logged = JSON.stringify(errors)
    expect(logged).toContain('TimeoutError')
    for (const secret of [URL_VALUE, TOKEN_VALUE, 'placeholder-city']) expect(logged).not.toContain(secret)
  })

  it('a failing SET after a miss still returns the loader value, which ran once', async () => {
    redis.failSetWith = Object.assign(new Error('write refused'), { name: 'UpstashError' })
    const loader = vi.fn(async () => ({ id: 1 }))
    expect(await readPublic('pages', 'about', loader)).toEqual({ id: 1 })
    expect(loader).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(errors)).toContain('UpstashError')
  })

  it('no Redis variables: the loader only, no client built', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    const loader = vi.fn(async () => ({ id: 1 }))
    expect(await readPublic('pages', 'about', loader)).toEqual({ id: 1 })
    expect(redis.commands).toEqual([])
    expect(redis.configs).toEqual([])
  })

  it('the Vercel Marketplace names KV_REST_API_URL and KV_REST_API_TOKEN are read when the Upstash names are unset', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    // other values than the Upstash pair of the other cases, so the module builds a new client for them
    process.env.KV_REST_API_URL = `${URL_VALUE}/kv`
    process.env.KV_REST_API_TOKEN = `${TOKEN_VALUE}-kv`
    await readPublic('pages', 'about', async () => ({ id: 1 }))
    expect(redis.configs).toHaveLength(1)
    expect(redis.configs[0]).toMatchObject({ url: `${URL_VALUE}/kv`, token: `${TOKEN_VALUE}-kv` })
  })

  it('the client is built with the telemetry off, no retry and a 300 ms timeout on each command', async () => {
    process.env.UPSTASH_REDIS_REST_TOKEN = `${TOKEN_VALUE}-config`
    await readPublic('pages', 'about', async () => ({ id: 1 }))
    expect(redis.configs).toHaveLength(1)
    const config = redis.configs[0] as { url: string; token: string; enableTelemetry: boolean; retry: boolean; signal: () => AbortSignal }
    expect(config).toMatchObject({ url: URL_VALUE, token: `${TOKEN_VALUE}-config`, enableTelemetry: false, retry: false })
    expect(typeof config.signal).toBe('function')
    const signal = config.signal()
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal.aborted).toBe(false)
    expect(config.signal()).not.toBe(signal)
  })
})

describe('Task 1157 AC1: expirePublic', () => {
  it('INCRs lero:local:gen:<namespace>, and the following read misses', async () => {
    await readPublic('pages', 'about', async () => ({ version: 1 }))
    await expirePublic('pages')
    expect(redis.commands).toContainEqual(['incr', 'lero:local:gen:pages'])
    const loader = vi.fn(async () => ({ version: 2 }))
    expect(await readPublic('pages', 'about', loader)).toEqual({ version: 2 })
    expect(loader).toHaveBeenCalledTimes(1)
    expect(sets().at(-1)).toEqual(['set', 'lero:local:pages:1:about', { version: 2 }, { ex: 3600 }])
  })

  it('a Redis error is logged without detail and swallowed', async () => {
    redis.failWith = Object.assign(new Error(`down ${TOKEN_VALUE}`), { name: 'UpstashError' })
    await expect(expirePublic('locations')).resolves.toBeUndefined()
    const logged = JSON.stringify(errors)
    expect(logged).toContain('locations')
    expect(logged).not.toContain(TOKEN_VALUE)
  })

  it('no Redis variables: nothing is sent', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    await expirePublic('listings')
    expect(redis.commands).toEqual([])
  })
})

describe('Task 1198 AC1-AC3: which command failed, how long it ran, whether it was the client\'s first', () => {
  const infos: unknown[][] = []
  let pair = 0
  const FAILURE = '[publicData] Redis unavailable, the database answers'
  const FIRST = '[publicData] first Redis command'

  beforeEach(() => {
    infos.length = 0
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => { infos.push(args) })
    vi.spyOn(performance, 'now').mockImplementation(() => redis.clock)
    // a pair no earlier case used, so the module builds a new client and its first command is the first again
    process.env.UPSTASH_REDIS_REST_TOKEN = `${TOKEN_VALUE}-1198-${pair++}`
  })

  it('AC1: a failed GET logs command get, the whole milliseconds it ran and first true, and no URL, token, key or value', async () => {
    redis.takes = 301.4
    redis.failWith = Object.assign(new Error(`connect failed ${URL_VALUE} ${TOKEN_VALUE}`), { name: 'TimeoutError' })
    const value = { slug: 'flat-1', title: 'placeholder-value' }
    expect(await readPublic('listings', 'page:flat-1', async () => value)).toEqual(value)
    expect(errors).toEqual([[FAILURE, { namespace: 'listings', error: 'TimeoutError', command: 'get', ms: 301, first: true }]])
    const logged = JSON.stringify([errors, infos])
    for (const secret of [URL_VALUE, TOKEN_VALUE, 'page:flat-1', 'lero:local', 'placeholder-value', 'connect failed']) expect(logged).not.toContain(secret)
  })

  it('AC1: a failed SET after a miss logs command set and first false', async () => {
    redis.takes = 40
    redis.failSetWith = Object.assign(new Error('write refused'), { name: 'UpstashError' })
    await readPublic('pages', 'about', async () => ({ id: 1 }))
    expect(errors).toEqual([[FAILURE, { namespace: 'pages', error: 'UpstashError', command: 'set', ms: 40, first: false }]])
  })

  it('AC1: a failed INCR in expirePublic logs command incr', async () => {
    redis.failWith = Object.assign(new Error('down'), { name: 'UpstashError' })
    await expirePublic('locations')
    expect(errors).toEqual([[FAILURE, { namespace: 'locations', error: 'UpstashError', command: 'incr', ms: 0, first: true }]])
  })

  it('AC1: ms is a whole number of at least 0 on the real clock', async () => {
    vi.mocked(performance.now).mockRestore()
    redis.failWith = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    await expirePublic('pages')
    const line = errors[0]?.[1] as { ms: number }
    expect(Number.isInteger(line.ms)).toBe(true)
    expect(line.ms).toBeGreaterThanOrEqual(0)
  })

  it('AC2: first is true for the first command a client sends and false for every later one', async () => {
    redis.failWith = Object.assign(new Error('down'), { name: 'UpstashError' })
    await expirePublic('pages')
    await expirePublic('pages')
    await expirePublic('pages')
    expect(errors.map((e) => (e[1] as { first: boolean }).first)).toEqual([true, false, false])
  })

  it('AC2: a client built for a new URL and token pair starts again at true', async () => {
    redis.failWith = Object.assign(new Error('down'), { name: 'UpstashError' })
    await expirePublic('pages')
    await expirePublic('pages')
    process.env.UPSTASH_REDIS_REST_TOKEN = `${TOKEN_VALUE}-1198-other`
    await expirePublic('pages')
    await expirePublic('pages')
    expect(errors.map((e) => (e[1] as { first: boolean }).first)).toEqual([true, false, true, false])
    expect(redis.configs).toHaveLength(2)
  })

  it('AC3: the first successful command writes one first-command line with command and ms, the later ones none', async () => {
    redis.takes = 120
    await readPublic('pages', 'about', async () => ({ id: 1 }))
    await readPublic('pages', 'about', async () => ({ id: 1 }))
    await expirePublic('pages')
    expect(infos).toEqual([[FIRST, { command: 'get', ms: 120 }]])
    expect(errors).toEqual([])
  })

  it('AC3: a first command that fails writes none; the first success after it writes one', async () => {
    redis.failWith = Object.assign(new Error('down'), { name: 'UpstashError' })
    await expirePublic('pages')
    expect(infos).toEqual([])
    redis.failWith = null
    redis.takes = 7
    await expirePublic('pages')
    await expirePublic('pages')
    expect(infos).toEqual([[FIRST, { command: 'incr', ms: 7 }]])
  })

  it('AC3: a client built for a new pair writes its own first-command line', async () => {
    await expirePublic('pages')
    process.env.UPSTASH_REDIS_REST_TOKEN = `${TOKEN_VALUE}-1198-other`
    await expirePublic('pages')
    expect(infos).toHaveLength(2)
  })
})
