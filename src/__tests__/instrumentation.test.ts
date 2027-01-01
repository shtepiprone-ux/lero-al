// @vitest-environment jsdom
/**
 * Start-up wiring (Task 923 Revision 7): which Sentry configuration loads in which runtime, and that every Sentry configuration removes credentials from what it
 * sends (finding S57). `i18n/request.ts` is here too: it builds a file path from the language, so only the four known languages may reach that path.
 * The environment is jsdom (it was node before Task 987 Revision 1): the Google One Tap cases below start the real Next.js client SDK, which needs `document` and `window`.
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type InitOptions = {
  dsn?: string; enabled?: boolean; sendDefaultPii?: boolean;tracesSampleRate?: number; enableLogs?: boolean; traceLifecycle?: string; dataCollection?: unknown
  beforeSend?: (e: Record<string, unknown>) => Record<string, unknown>
  beforeSendTransaction?: (e: Record<string, unknown>) => Record<string, unknown>
  beforeSendSpan?: (s: Record<string, unknown>) => Record<string, unknown>
  beforeSendLog?: (l: Record<string, unknown>) => Record<string, unknown>
}

// What the Sentry 11 migration guide (MIGRATION.md, "If you want to keep the v10 default behavior") names as the baseline equal to the v10 default `sendDefaultPii` off
const V10_DEFAULT = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] }, response: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] } },
  httpBodies: [],
  urlQueryParams: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
}
const inits: InitOptions[] = []
const captureRequestError = vi.fn()
const captureRouterTransitionStart = vi.fn()
// The Google One Tap cases set `bridge.real`: `init` then also starts the real Next.js client SDK with the same options and a transport that keeps the envelopes (Task 987 R1-6)
const bridge = vi.hoisted(() => ({ real: null as null | { init: (o: unknown) => unknown; captureException: (e: unknown) => unknown }, envelopes: [] as unknown[] }))
vi.mock('@sentry/nextjs', () => ({
  init: (o: InitOptions) => {
    inits.push(o)
    bridge.real?.init({ ...o, transport: () => ({ send: async (envelope: unknown) => { bridge.envelopes.push(envelope); return {} }, flush: async () => true }) })
  },
  captureRequestError,
  captureRouterTransitionStart,
}))
// For the `i18n/request` cases below: `getRequestConfig` hands its factory back. Vitest runs a `vi.mock` before every import, wherever it is written, so it is written here
vi.mock('next-intl/server', () => ({ getRequestConfig: (fn: unknown) => fn }))

const loaded: string[] = []

const ENV = { ...process.env }
beforeEach(() => { inits.length = 0; loaded.length = 0; vi.resetModules() })
afterEach(() => { vi.unstubAllEnvs(); process.env = { ...ENV } })

describe('instrumentation.register', () => {
  // only these tests replace the two configurations by recorders; the tests below load the real files
  beforeEach(() => {
    vi.doMock('../../sentry.server.config', () => { loaded.push('server'); return {} })
    vi.doMock('../../sentry.edge.config', () => { loaded.push('edge'); return {} })
  })
  afterEach(() => {
    vi.doUnmock('../../sentry.server.config')
    vi.doUnmock('../../sentry.edge.config')
  })

  it('loads the server configuration in the Node runtime and nothing else', async () => {
    process.env.NEXT_RUNTIME = 'nodejs'
    const { register } = await import('../instrumentation')
    await register()
    expect(loaded).toEqual(['server'])
  })

  it('loads the edge configuration in the edge runtime and nothing else', async () => {
    process.env.NEXT_RUNTIME = 'edge'
    const { register } = await import('../instrumentation')
    await register()
    expect(loaded).toEqual(['edge'])
  })

  it('loads nothing in any other runtime', async () => {
    process.env.NEXT_RUNTIME = 'browser'
    const { register } = await import('../instrumentation')
    await register()
    delete process.env.NEXT_RUNTIME
    await register()
    expect(loaded).toEqual([])
  })

  it('reports request errors through Sentry', async () => {
    const mod = await import('../instrumentation')
    expect(mod.onRequestError).toBe(captureRequestError)
  })

  // Task 1145 AC3: the log encoder is installed in the Node.js runtime before `sentry.server.config` loads (Sentry then wraps the encoder and gets the call's own arguments), and not in the edge runtime
  describe('[SEC-1145-ORDER] the log encoder and the Sentry configuration', () => {
    const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const
    const saved = {} as Record<(typeof METHODS)[number], unknown>
    const written: string[] = []
    beforeEach(() => {
      written.length = 0
      for (const method of METHODS) {
        saved[method] = console[method]
        ;(console as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => { written.push(`${method}:${args.length}:${String(args[0])}`) }
      }
    })
    afterEach(() => { for (const method of METHODS) (console as unknown as Record<string, unknown>)[method] = saved[method] })

    // what `console.error` writes at the moment the Sentry configuration of the runtime loads
    const writtenWhenConfigurationLoads = async (runtime: 'nodejs' | 'edge') => {
      const atLoad: string[] = []
      vi.doMock(`../../sentry.${runtime === 'nodejs' ? 'server' : 'edge'}.config`, () => {
        console.error('x\n[auth] forged')
        atLoad.push(...written)
        return {}
      })
      process.env.NEXT_RUNTIME = runtime
      const { register } = await import('../instrumentation')
      await register()
      return atLoad
    }

    it('in the Node.js runtime console.error is already the encoder when the Sentry server configuration runs', async () => {
      expect(await writtenWhenConfigurationLoads('nodejs')).toEqual(['error:1:x\\n[auth] forged'])
    })

    it('in the edge runtime the encoder is not installed', async () => {
      expect(await writtenWhenConfigurationLoads('edge')).toEqual(['error:1:x\n[auth] forged'])
    })
  })
})

const report = () => ({
  request: { cookies: { 'sb-access-token': 'SECRET' }, headers: { cookie: 'sb=SECRET', authorization: 'Bearer SECRET', 'user-agent': 'UA' }, url: 'https://lero.al/a?code=ONETIME&x=1', data: { password: 'hunter2' } },
})

// a streamed span as Sentry 11 hands it to `beforeSendSpan`: the request headers are attributes named `http.request.header.<name>`
const span = () => ({
  trace_id: 'a'.repeat(32),
  span_id: 'b'.repeat(16),
  name: 'GET /auth/callback?code=ONETIME&x=1',
  start_timestamp: 1,
  status: 'ok',
  is_segment: true,
  attributes: { 'http.request.header.authorization': 'Bearer SECRET', 'http.request.header.cookie': ['sb=SECRET'], 'http.request.header.user-agent': 'UA', 'url.full': 'https://lero.al/a?token=SECRET&x=1' },
  links: [{ trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16), attributes: { 'url.full': 'https://lero.al/a?code=SECRET' } }],
})

describe.each([
  ['sentry.server.config', () => import('../../sentry.server.config')],
  ['sentry.edge.config', () => import('../../sentry.edge.config')],
  ['instrumentation-client', () => import('../instrumentation-client')],
])('%s', (name, load) => {
  it('removes credentials from an error report', async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1'
    await load()
    expect(inits).toHaveLength(1)
    const out = JSON.stringify(inits[0].beforeSend!(report() as never))
    expect(out).not.toContain('SECRET')
    expect(out).not.toContain('ONETIME')
    expect(out).not.toContain('hunter2')
    expect(out).toContain('UA')
    expect(out).toContain('x=1')
  })

  // Owner, 2026-12-28: the dev server (`next dev` sets NODE_ENV to `development`) sends nothing to Sentry; every build sends as before
  it.each([['development', false], ['production', true], ['test', true]])('under NODE_ENV=%s the SDK is enabled: %s', async (mode, enabled) => {
    vi.stubEnv('NODE_ENV', mode)
    await load()
    expect(inits[0].enabled).toBe(enabled)
  })

  // Task 987 Revision 1: Sentry 11 streams spans and its `beforeSendSpan` is the hook that runs on every span
  it('removes credentials from a streamed span', async () => {
    await load()
    expect(typeof inits[0].beforeSendSpan).toBe('function')
    const out = JSON.stringify(inits[0].beforeSendSpan!(span() as never))
    expect(out).not.toContain('SECRET')
    expect(out).not.toContain('ONETIME')
    expect(out).toContain('UA')
    expect(out).toContain('x=1')
  })

  // Task 1190 Revision 7 R1 (Review 10 F9): GitHub sets GITHUB_ACTIONS to "true" in every job, where the server and edge configurations send nothing,
  // so this case runs outside GitHub Actions; only the client configuration reads NEXT_PUBLIC_SENTRY_DSN
  it('has a DSN', async () => {
    delete process.env.GITHUB_ACTIONS
    if (name === 'instrumentation-client') process.env.NEXT_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1'
    await load()
    expect(String(inits[0].dsn)).toMatch(/^https:\/\/[0-9a-z]+@.+\.ingest\.(de\.)?sentry\.io\/\d+$/)
  })

  // Task 923 R66 (j) set `sendDefaultPii: false` in all three configurations (S57). Sentry 11 removed that option, so a configuration that kept it would set nothing, and an unset
  // `dataCollection` collects cookies, request bodies and the IP address: each configuration sets the v10 baseline instead
  it('does not collect personal data such as the IP address, cookies or bodies by default (S57, R66 (j))', async () => {
    await load()
    expect(inits[0].dataCollection).toEqual(V10_DEFAULT)
    expect(inits[0]).not.toHaveProperty('sendDefaultPii')
  })

  // Sentry 11 streams spans by default and ignores `beforeSendTransaction` then; the option is deprecated ("will be removed in v12") and `traceLifecycle: 'static'` only kept it alive
  it('streams spans (the default) and sets neither the deprecated beforeSendTransaction nor traceLifecycle', async () => {
    await load()
    expect(inits[0]).not.toHaveProperty('beforeSendTransaction')
    expect(inits[0]).not.toHaveProperty('traceLifecycle')
  })

  // Sentry 11 removed `enableLogs`; the log hook stays
  it('scrubs a log and no longer sets the removed enableLogs option', async () => {
    await load()
    expect(inits[0]).not.toHaveProperty('enableLogs')
    const out = JSON.stringify(inits[0].beforeSendLog!({ message: 'refresh failed access_token=SECRET', attributes: { authorization: 'Bearer SECRET', route: '/auth/callback' } }))
    expect(out).not.toContain('SECRET')
    expect(out).toContain('/auth/callback')
  })
})

// Task 1190 Revision 5 R4, Revision 7 R1 (Review 10 F9): CI's built server sends no event to production Sentry; GitHub sets GITHUB_ACTIONS to "true" in every job
describe.each([
  ['sentry.server.config', () => import('../../sentry.server.config')],
  ['sentry.edge.config', () => import('../../sentry.edge.config')],
])('%s under GitHub Actions', (_name, load) => {
  it('has no DSN, so CI sends nothing', async () => {
    process.env.GITHUB_ACTIONS = 'true'
    await load()
    expect(inits).toHaveLength(1)
    expect(inits[0].dsn).toBeUndefined()
  })
})

// 2026-12-27: the client key 7fcf7dd0… was removed in Sentry on 2026-04-21, and Sentry answered every report of the server with 403 ("event submission rejected with_reason: ProjectId")
describe.each([
  ['sentry.server.config', () => import('../../sentry.server.config')],
  ['sentry.edge.config', () => import('../../sentry.edge.config')],
])('%s outside GitHub Actions', (_name, load) => {
  it('sends to the project with a client key that is not the removed one', async () => {
    delete process.env.GITHUB_ACTIONS
    await load()
    const dsn = new URL(String(inits[0].dsn))
    expect(dsn.pathname).toBe('/4511243349131344')
    expect(dsn.username).toMatch(/^[0-9a-f]{32}$/)
    expect(dsn.username.startsWith('7fcf7dd0')).toBe(false)
  })
})

describe('instrumentation-client', () => {
  // Task 1213 (AC5): the hook still reports to Sentry with the same two arguments, and now also tells the page, by one event on `window` that carries no address
  it('hands router transitions to Sentry and tells the page', async () => {
    captureRouterTransitionStart.mockClear()
    const heard: Event[] = []
    const listen = (event: Event) => { heard.push(event) }
    window.addEventListener('lero:navigation-start', listen)
    try {
      const mod = await import('../instrumentation-client')
      mod.onRouterTransitionStart('/uk/listings?city=tirana', 'push')
    } finally {
      window.removeEventListener('lero:navigation-start', listen)
    }
    expect(captureRouterTransitionStart).toHaveBeenCalledTimes(1)
    expect(captureRouterTransitionStart).toHaveBeenCalledWith('/uk/listings?city=tirana', 'push')
    expect(captureRouterTransitionStart.mock.calls[0]).toHaveLength(2)
    expect(heard).toHaveLength(1)
    expect(heard[0].type).toBe('lero:navigation-start')
    expect(heard[0]).not.toHaveProperty('detail')
    expect(JSON.stringify(heard[0])).not.toContain('tirana')
  })
})

// Task 987 R1-6 (Sentry issue LERO-AL-2J): `Error: pa` thrown inside Google's One Tap script was reported as our code, because the client rewrites every frame address to `app://<path>`.
// The real client SDK runs here (its frame normalization and its event processors in their real order); fake timers keep its timers out of the pending-timer guard.
describe('instrumentation-client: an error thrown inside Google\'s One Tap script', () => {
  const GOOGLE = 'https://accounts.google.com/gsi/client'
  const OURS = 'https://lero.al/_next/static/chunks/app/page.js'
  const stackOf = (message: string, ...addresses: string[]) => {
    const error = new Error(message)
    error.stack = `Error: ${message}\n${addresses.map((address, i) => `    at fn${i} (${address}:${10 + i}:20)`).join('\n')}`
    return error
  }
  // the events that reached the transport: [message, frame filenames] each
  const sentEvents = () =>
    bridge.envelopes.flatMap((envelope) => (envelope as [unknown, [{ type?: string }, { exception?: { values?: { value?: string; stacktrace?: { frames?: { filename?: string }[] } }[] } }][]])[1])
      .filter(([header]) => header.type === 'event')
      .map(([, event]) => [event.exception?.values?.[0]?.value, event.exception?.values?.[0]?.stacktrace?.frames?.map((frame) => frame.filename)])

  const capture = async (...errors: Error[]) => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1'
    const real = createRequire(import.meta.url)(join(process.cwd(), 'node_modules/@sentry/nextjs/build/cjs/client/index.js'))
    bridge.real = real
    await import('../instrumentation-client')
    for (const error of errors) real.captureException(error)
    await vi.advanceTimersByTimeAsync(100)
    return sentEvents()
  }

  beforeEach(() => { bridge.envelopes.length = 0; vi.useFakeTimers() })
  afterEach(() => { bridge.real = null; vi.useRealTimers() })

  it('an error of our code reaches the transport with its frames rewritten to app:///<path>, so the real client runs (the control of the next cases)', async () => {
    const sent = await capture(stackOf('own failure', OURS))
    expect(sent).toEqual([['own failure', ['app:///_next/static/chunks/app/page.js']]])
  })

  // the real SDK with the configuration's own options: under `next dev` the error of the control above stays on the machine
  it('nothing reaches the transport under the dev server', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect(await capture(stackOf('own failure', OURS))).toEqual([])
  })

  it.each([[GOOGLE], [`${GOOGLE}?hl=sq`]])('is not sent when every frame lies in the script (%s)', async (address) => {
    expect(await capture(stackOf('pa', address, address))).toEqual([])
  })

  it('is sent when a frame of our code calls into the script', async () => {
    const sent = await capture(stackOf('called from ours', GOOGLE, OURS))
    expect(sent).toHaveLength(1)
    expect(sent[0][0]).toBe('called from ours')
    // the script's frame reached the filter as `app:///gsi/client` (the rewrite of the issue), next to a frame of our code
    expect(sent[0][1]).toEqual(['app:///_next/static/chunks/app/page.js', 'app:///gsi/client'])
  })

  it('a script frame written with the query of the loader URL (?hl=) is rewritten the same way and kept next to our code', async () => {
    const sent = await capture(stackOf('called from ours with hl', `${GOOGLE}?hl=sq`, OURS))
    expect(sent).toHaveLength(1)
    expect(sent[0][1]).toEqual(['app:///_next/static/chunks/app/page.js', 'app:///gsi/client?hl=sq'])
  })

  it('is sent when the script calls back into our code', async () => {
    const sent = await capture(stackOf('thrown in ours', OURS, GOOGLE))
    expect(sent).toHaveLength(1)
    expect(sent[0][0]).toBe('thrown in ours')
  })

  // 2026-12-27 (Sentry issue LERO-AL-2T): the script's own XHR handler threw, and Sentry's two wrappers of that handler were the outer frames of the stack, in our bundle.
  // Sentry's `wrap` sets the mechanism through an event processor of the scope (`@sentry/browser` helpers.js); the cases do the same. Innermost frame first, as a browser writes it.
  describe('called back through the XHR wrappers of Sentry', () => {
    const SDK = 'https://lero.al/_next/static/immutable/chunks/sdk.js'
    const WRAP: [string, string] = ['XMLHttpRequest.n', SDK]
    const TRAP: [string, string] = ['Object.apply', SDK]
    const SCRIPT: [string, string] = ['XMLHttpRequest.<anonymous>', GOOGLE]
    const XHR = 'auto.browser.browserapierrors.xhr.onreadystatechange'
    const captureWrapped = async (type: string, ...frames: [string, string][]) => {
      await capture()
      const real = bridge.real as unknown as {
        withScope: (run: (scope: { addEventProcessor: (process: (event: { exception: { values: { mechanism?: unknown }[] } }) => unknown) => void }) => void) => void
        captureException: (error: unknown) => unknown
      }
      const error = new Error('pa')
      error.stack = `Error: pa\n${frames.map(([name, address], i) => `    at ${name} (${address}:${10 + i}:20)`).join('\n')}`
      real.withScope((scope) => {
        scope.addEventProcessor((event) => { event.exception.values[0].mechanism = { type, handled: false }; return event })
        real.captureException(error)
      })
      await vi.advanceTimersByTimeAsync(100)
      return sentEvents()
    }

    it('is not sent when every other frame lies in the script', async () => {
      expect(await captureWrapped(XHR, ['_.gl', GOOGLE], SCRIPT, TRAP, WRAP)).toEqual([])
    })

    it('is not sent when the SDK has already removed its outer wrapper (a build with full function names)', async () => {
      expect(await captureWrapped(XHR, SCRIPT, TRAP)).toEqual([])
    })

    it.each<[string, string, [string, string][]]>([
      ['an XHR handler of ours calls into the script', XHR, [SCRIPT, ['ourHandler', OURS], TRAP, WRAP]],
      ['the script calls back into our code', XHR, [['ours', OURS], SCRIPT, TRAP, WRAP]],
      ['no `apply` frame shows the wrappers', XHR, [SCRIPT, ['ourHandler', OURS], WRAP]],
      ['the wrappers hold no frame of the script', XHR, [TRAP, WRAP]],
      ['the error did not come through the XHR wrapper', 'auto.browser.global_handlers.onerror', [SCRIPT, TRAP, WRAP]],
    ])('is sent when %s', async (_case, type, frames) => {
      const sent = await captureWrapped(type, ...frames)
      expect(sent).toHaveLength(1)
      expect(sent[0][1]).toHaveLength(frames.length)
    })
  })

  it('an error of our code alone is sent and still scrubbed', async () => {
    const sent = await capture(stackOf('failed at /auth/callback?code=ONETIME&next=/sq', OURS))
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(sent)).not.toContain('ONETIME')
  })
})

describe('i18n/request', () => {
  const config = async (requestLocale: Promise<string | undefined>) => {
    const mod = await import('../i18n/request')
    return (mod.default as unknown as (a: { requestLocale: Promise<string | undefined> }) => Promise<{ locale: string; messages: Record<string, unknown> }>)({ requestLocale })
  }

  it.each(['sq', 'en', 'uk', 'it'])('the language %s loads its own messages', async (locale) => {
    const res = await config(Promise.resolve(locale))
    expect(res.locale).toBe(locale)
    expect(Object.keys(res.messages).length).toBeGreaterThan(10)
  })

  it.each([[undefined], [''], ['xx'], ['EN'], ['../../package'], ['../secrets'], ['sq/../en'], ['en.json'], ['__proto__']])('the language %j is replaced by the default and never reaches the file path', async (locale) => {
    const res = await config(Promise.resolve(locale))
    expect(res.locale).toBe('sq')
    expect(res.messages).toBeDefined()
  })
})
