import 'server-only'
import { cache } from 'react'
import { revalidatePath } from 'next/cache'
import { Redis } from '@upstash/redis'
import { isSupabaseSessionCookie } from '@/lib/auth/sessionCookie'

/**
 * Task 1157: the rows every guest page reads for every visitor (a listing by its address, its similar listings, a CMS page, the location lists, and since Task 1183
 * the active currency list) are kept in Upstash Redis
 * for one hour, filled on a miss by the cookie-less anon client (a guest's row-level security view), and expired at once by the writers of their namespace, which move
 * the namespace to a new generation. With the Redis variables unset (CI, a clone) nothing here is used and every page reads the database as before.
 */

export type PublicNamespace = 'listings' | 'pages' | 'locations' | 'currencies'

/** owner decision O1157-3 (2026-12-08): an entry lives one hour */
const TTL_SECONDS = 3600
/** an id longer than this is never cached: entries exist only for real rows (T3) */
const MAX_ID_LENGTH = 200
/** a slow Redis is cut here and the page reads the database (T4) */
const TIMEOUT_MS = 300

let client: { key: string; redis: Redis } | null = null
/** Task 1198: whether the client has sent a command, and whether one has succeeded; both start again with a client of another URL and token pair */
let sent = false
let succeeded = false

/** the client of the configured pair (the Upstash names first, then the names of the Vercel Marketplace integration), or `null` when neither pair is set */
function getRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
  if (!url || !token) return null
  const key = `${url}\n${token}`
  if (client?.key !== key) {
    // owner decision O1157-6: the SDK telemetry is off; no retry and a fresh 300 ms timeout per command, then the database answers (T4)
    // Task 1211: `cache: 'default'` is "no cache setting" for Next.js (the docs of `fetch` `options.cache`: `auto no cache`): the SDK's own default `no-store` marks a page kept by ISR as dynamic (500)
    client = { key, redis: new Redis({ url, token, cache: 'default', enableTelemetry: false, retry: false, signal: () => AbortSignal.timeout(TIMEOUT_MS) }) }
    sent = false
    succeeded = false
  }
  return client.redis
}

const prefix = () => `lero:${process.env.VERCEL_ENV || 'local'}`
const generationKey = (namespace: PublicNamespace) => `${prefix()}:gen:${namespace}`

/** one log line per request: Redis down must not flood the log */
const requestLog = cache(() => ({ logged: false }))

type Command = 'get' | 'set' | 'incr'

/** a Redis command that failed: the error itself, the command, the whole milliseconds it ran and whether it was the client's first (Task 1198) */
class CommandFailure {
  constructor(readonly error: unknown, readonly command: Command, readonly ms: number, readonly first: boolean) {}
}

/**
 * Task 1198: runs one Redis command and times it. The first command of a client that succeeds writes its duration once; a failure is rethrown as a `CommandFailure`
 * for `logFailure`. The line holds the command's name and two numbers, never the key or the value.
 */
async function timed<T>(command: Command, send: () => Promise<T>): Promise<T> {
  const first = !sent
  sent = true
  const start = performance.now()
  try {
    const value = await send()
    if (!succeeded) {
      succeeded = true
      console.info('[publicData] first Redis command', { command, ms: Math.round(performance.now() - start) })
    }
    return value
  } catch (err) {
    throw new CommandFailure(err, command, Math.round(performance.now() - start), first)
  }
}

/** the namespace, the error's name, the command, its duration and whether it was the client's first command only: never the URL, the token, a key or a value (T5) */
function logFailure(namespace: PublicNamespace, failure: unknown): void {
  const state = requestLog()
  if (state.logged) return
  state.logged = true
  const { error, ...timing } = failure instanceof CommandFailure ? failure : { error: failure }
  console.error('[publicData] Redis unavailable, the database answers', { namespace, error: error instanceof Error ? error.name : typeof error, ...timing })
}

/**
 * Reads `id` of `namespace` from Redis; on a miss runs `loader` and keeps its result for an hour, unless it is `null` (a missing row is never stored). Any Redis error
 * or timeout returns `loader()`; a loader that throws stores nothing and the error reaches the caller.
 */
export async function readPublic<T>(namespace: PublicNamespace, id: string, loader: () => Promise<T | null>): Promise<T | null> {
  const redis = getRedis()
  if (!redis || id.length > MAX_ID_LENGTH) return loader()
  let key: string
  try {
    const generation = (await timed('get', () => redis.get<number>(generationKey(namespace)))) ?? 0
    key = `${prefix()}:${namespace}:${generation}:${id}`
    const hit = await timed('get', () => redis.get<T>(key))
    if (hit !== null && hit !== undefined) return hit
  } catch (err) {
    logFailure(namespace, err)
    return loader()
  }
  const value = await loader()
  if (value === null || value === undefined) return value
  try {
    await timed('set', () => redis.set(key, value, { ex: TTL_SECONDS }))
  } catch (err) {
    logFailure(namespace, err)
  }
  return value
}

/**
 * Moves `namespace` to a new generation, so every entry of the old one is missed from now on. Called by the writers after their write succeeded; an error is logged and swallowed.
 * Task 1200: first the cached HTML of the guest pages (`src/app/[locale]/guest`) is revalidated, with or without Redis, because it holds the rows of every namespace; the
 * destination path is given, not the address the proxy rewrites from (`revalidatePath.md`, "Using revalidatePath with rewrites"). A failure is logged by its name only.
 */
export async function expirePublic(namespace: PublicNamespace): Promise<void> {
  try {
    revalidatePath('/[locale]/guest', 'layout')
  } catch (err) {
    console.error('[publicData] guest pages not revalidated', { namespace, error: err instanceof Error ? err.name : typeof err })
  }
  const redis = getRedis()
  if (!redis) return
  try {
    await timed('incr', () => redis.incr(generationKey(namespace)))
  } catch (err) {
    logFailure(namespace, err)
  }
}

/**
 * May this request use the cache? Only when Redis is configured and the request carries no Supabase session cookie (T7): a signed-in account keeps its own
 * row-level security view. With the Redis variables unset it is `false` without reading the cookies, so every reader runs its code of before Task 1157.
 */
export async function isGuestRequest(): Promise<boolean> {
  if (!getRedis()) return false
  // loaded when asked, not with the module: Storybook bundles the writers that import this module, and its `next/headers` stub has no `cookies` (as `next/server` in
  // applyListingTransition.ts)
  const { cookies } = await import('next/headers')
  return !(await cookies()).getAll().some((c) => isSupabaseSessionCookie(c.name))
}
