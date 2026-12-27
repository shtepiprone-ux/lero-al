// @vitest-environment node
/**
 * What the server's tracing lets a caller decide, and what leaves with a request of the server (Task 1238 AC12, O1238-4).
 * The REAL `@sentry/nextjs` server SDK, started by each of the two server-side configurations with the options they pass, in a production build's mode; only the DSN
 * (synthetic, of the project's organisation) and the transport (it keeps the envelopes in memory) are replaced, so nothing leaves the machine. The servers listen on 127.0.0.1.
 */
import { createServer, type IncomingHttpHeaders, type RequestListener, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import * as Sentry from '@sentry/nextjs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

/** the organisation of the project's DSN, which every page's DSN shows: a caller can name it */
const ORG = '4511243338973184'

const sent = vi.hoisted(() => ({ envelopes: [] as unknown[] }))
vi.mock('@sentry/nextjs', async (importOriginal) => {
  const real = await importOriginal<typeof import('@sentry/nextjs')>()
  return {
    ...real,
    init: (options: Parameters<typeof real.init>[0]) =>
      real.init({
        ...options,
        dsn: 'https://synthetic@o4511243338973184.ingest.de.sentry.io/1',
        transport: () => ({
          send: async (envelope: unknown) => { sent.envelopes.push(envelope); return {} },
          flush: async () => true,
        }),
      }),
  }
})

// Node's global `fetch` is the stub of `src/tests/setup.ts`. Node's own `fetch` is undici, and so is this one: both publish the channel the SDK listens on.
const load = createRequire(import.meta.url)
const { fetch: nodeFetch } = load('undici') as { fetch: typeof fetch }
/** Next.js reads an incoming trace through the OpenTelemetry API before it opens the request's span (`tracer.withPropagatedContext`) */
const otel = load('@opentelemetry/api') as typeof import('@opentelemetry/api')

const listen = (handler: RequestListener) =>
  new Promise<{ server: Server; port: number }>((resolve) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }))
  })
const stop = (server: Server) => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()) })

/** a request with exactly these headers: a raw socket, which no instrumentation adds to */
const call = (port: number, headers: Record<string, string>) =>
  new Promise<void>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n${Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`)
    })
    socket.on('data', () => {})
    socket.on('end', () => resolve())
    socket.on('error', reject)
  })

const TRACE = '0123456789abcdef0123456789abcdef'
/** the headers of a caller that asks to continue its trace */
const incoming = ({ sampled, rand, org = ORG }: { sampled: boolean; rand: string; org?: string | null }) => ({
  'sentry-trace': `${TRACE}-0123456789abcdef-${sampled ? 1 : 0}`,
  baggage: [`sentry-trace_id=${TRACE}`, `sentry-sample_rand=${rand}`, `sentry-sampled=${sampled}`, ...(org ? [`sentry-org_id=${org}`] : [])].join(','),
})

interface Span { recorded: boolean; traceId: string }

beforeAll(() => { vi.stubEnv('NODE_ENV', 'production') })
afterEach(async () => {
  vi.restoreAllMocks()
  // ends the SDK's timer of the request sessions, so nothing is left to run
  await Sentry.flush()
})
afterAll(async () => {
  await Sentry.close()
  vi.unstubAllEnvs()
})

// Revision 5: CI's browser-secrets check looks for a planted page in the spans, so the one build it judges records every request; the site keeps one in ten
describe('the share of requests a production build records', () => {
  afterEach(() => { vi.stubEnv('NEXT_PUBLIC_SENTRY_TRACE_ALL', undefined) })

  it.each<[string | undefined, number]>([
    ['1', 1],
    [undefined, 0.1],
    ['', 0.1],
    ['0', 0.1],
    ['true', 0.1],
    ['1.0', 0.1],
  ])('[SEC-1238-TRACE-RATE] NEXT_PUBLIC_SENTRY_TRACE_ALL=%j gives the rate %d', async (value, rate) => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_TRACE_ALL', value)
    vi.resetModules()
    const { SENTRY_SERVER_TRACING, SENTRY_TRACES_SAMPLE_RATE } = await import('@/lib/security/sentryScrub')
    expect(process.env.NODE_ENV).toBe('production')
    expect([SENTRY_TRACES_SAMPLE_RATE, SENTRY_SERVER_TRACING.tracesSampleRate, SENTRY_SERVER_TRACING.tracesSampler()]).toEqual([rate, rate, rate])
  })
})

describe.each([
  ['sentry.server.config', () => import('../../../sentry.server.config')],
  ['sentry.edge.config', () => import('../../../sentry.edge.config')],
])('the tracing that %s starts', (_name, configure) => {
  let server: Server
  let port: number
  let received: IncomingHttpHeaders[] = []
  /** what became of the request's span: opened the way Next.js opens it, and as the application's own code opens one */
  let spans: { request: Span; own: Span }[] = []

  beforeAll(async () => {
    vi.resetModules()
    await configure()
    ;({ server, port } = await listen((request, response) => {
      received.push(request.headers)
      const seen = (): Span => Sentry.startSpan({ name: 'handled', forceTransaction: true }, (span) => ({ recorded: span.isRecording(), traceId: span.spanContext().traceId }))
      spans.push({ request: otel.context.with(otel.propagation.extract(otel.ROOT_CONTEXT, request.headers), seen), own: seen() })
      response.end()
    }))
  })
  afterAll(async () => { await stop(server) })

  it('[SEC-1238-TRACE-OUT-DENY] a request the server makes carries no trace header to another host', async () => {
    received = []
    await Sentry.startSpan({ name: 'server work' }, async () => { await (await nodeFetch(`http://127.0.0.1:${port}/`, { headers: { connection: 'close' } })).text() })
    expect(received).toHaveLength(1)
    expect(Object.keys(received[0]).filter((name) => name === 'sentry-trace' || name === 'baggage')).toEqual([])
  })

  /** one request with these headers while the server's own random number is `draw` */
  const answer = async (headers: Record<string, string>, draw: number) => {
    spans = []
    vi.spyOn(Math, 'random').mockReturnValue(draw)
    await call(port, headers)
    expect(spans).toHaveLength(1)
    return spans[0]
  }

  it.each<[string, { sampled: boolean; rand: string }, number, boolean]>([
    ['asks to be recorded, with a small number of its own, and the server draws over the rate', { sampled: true, rand: '0.000001' }, 0.5, false],
    ['asks not to be recorded, and the server draws under the rate', { sampled: false, rand: '0.999999' }, 0.05, true],
    ['sends the number 1, under which no rate falls, and the server draws under the rate', { sampled: true, rand: '1' }, 0.05, true],
  ])('[SEC-1238-TRACE-SAMPLE-DENY] the server alone decides what is recorded: a caller of the project\'s organisation %s', async (_what, headers, draw, recorded) => {
    const { request, own } = await answer(incoming(headers), draw)
    expect([request.recorded, own.recorded]).toEqual([recorded, recorded])
    // the control: this caller's trace is the one continued, so its headers were read
    expect([request.traceId, own.traceId]).toEqual([TRACE, TRACE])
  })

  it('[SEC-1238-TRACE-SAMPLE-DENY] a trace that does not name the project\'s organisation is not continued', async () => {
    const { request, own } = await answer(incoming({ sampled: true, rand: '0.000001', org: null }), 0.5)
    expect([request.traceId, own.traceId]).not.toContain(TRACE)
    expect([request.recorded, own.recorded]).toEqual([false, false])
  })
})
