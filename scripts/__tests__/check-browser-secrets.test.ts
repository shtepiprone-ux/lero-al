// @vitest-environment node
/**
 * Task 1129 — scripts/check-browser-secrets.mjs
 *
 * AC1 [SEC-1129-JUDGE] Given recorded units, the judgment fails on a secret (raw, percent, form, base64, base64url) in an Analytics or Speed Insights beacon, a client or server
 *     Sentry envelope (also gzip), the server log, or a request to another host or its `Referer`; it passes the same secret in a request to the site's or the Supabase origin;
 *     it fails a channel whose planted value was not found; a known-leak entry that no longer leaks fails.
 * AC2 [SEC-1129-RECEIVER] The receiver listens on `127.0.0.1` only, writes one line per POST with its decoded body and answers a preflight.
 * AC3 [SEC-1129-REPORT] The report of a failing run names channel, kind and host and holds no secret in any form; `ci.yml`'s artifact paths do not hold the capture file.
 * AC4 [SEC-1129-CI] In `ci.yml`, `NEXT_PUBLIC_SENTRY_DSN` is set on the click-shield build step only, to a loopback address; `SENTRY_SPOTLIGHT` on its server start only; the
 *     receiver starts before the server; the check step sets `SYNTHETIC_RUN_LOG` and is followed by the `if: always()` sweep.
 *
 * The judgment and the report are pure functions over recorded units, and the receiver is a real HTTP server on an ephemeral port, so every case runs without a build or a browser.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'

import {
  ADDRESS_CREDENTIAL_ENTRIES,
  KNOWN_LEAKS,
  RECEIVER_HOST,
  RECEIVER_PORT,
  formatReport,
  judge,
  startReceiver,
  unitsOfRequests,
  unitsOfServerLog,
  unitsOfTelemetry,
} from '../check-browser-secrets.mjs'
import { findSecret, secretForms } from '../../src/tests/integration/secretForms'

// js-yaml ships no type declarations; it is read through `require` with the one function the test uses typed here
const yaml = createRequire(import.meta.url)('js-yaml') as { load: (text: string) => unknown }
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const BASE = 'http://127.0.0.1:3000'
const SUPABASE = 'https://synthref.supabase.co'
const RECEIVER = `http://${RECEIVER_HOST}:${RECEIVER_PORT}`
const CONTEXT = { base: BASE, receiver: RECEIVER }
const ALLOWED = [BASE, SUPABASE]
// a value whose five forms all differ: `+`, `/`, `=`, a space and a non-ASCII letter
const SECRET = 'zzSecret+/= ë_0123456789abcdef'
const SECRETS = [{ kind: 'recovery token', value: SECRET }]
const PLANTED = { analytics: 'zzplantA1', 'speed-insights': 'zzplantA1', 'server-sentry': 'zzplantA1', 'client-sentry': 'zzplantB2', other: 'zzplantC3' }

type Rec = { method: string; url: string; headers: Record<string, string>; body: Buffer | string }

/** every planted value in its own channel, so a case judges only the secret it adds */
function plantedRequests(): Rec[] {
  return [
    { method: 'POST', url: `${BASE}/_vercel/insights/view`, headers: {}, body: JSON.stringify({ o: `${BASE}/en?zzplant=zzplantA1` }) },
    { method: 'POST', url: `${BASE}/_vercel/speed-insights/vitals`, headers: {}, body: JSON.stringify({ href: `${BASE}/en?zzplant=zzplantA1` }) },
    { method: 'GET', url: 'https://plant.invalid/?zzplantC3', headers: {}, body: '' },
  ]
}
const plantedTelemetry = () =>
  [
    JSON.stringify({ path: '/stream', headers: {}, body: '{"url":"/en?zzplant=zzplantA1"}' }),
    JSON.stringify({ path: '/api/1/envelope/?sentry_key=synthetic', headers: {}, body: 'Error: zzplant zzplantB2' }),
    '',
  ].join('\n')

function judgeWith({ requests = [] as Rec[], telemetry = '', log = '', knownLeaks = [] as { task: string; channel: string; kind: string; host: string }[], secrets = SECRETS } = {}) {
  const units = [
    ...unitsOfRequests([...plantedRequests(), ...requests], CONTEXT),
    ...unitsOfTelemetry(`${plantedTelemetry()}${telemetry}`, RECEIVER),
    ...unitsOfServerLog(log),
  ]
  return judge({ units, secrets, planted: PLANTED, allowedOrigins: ALLOWED, knownLeaks })
}

const forms = () => {
  const f = secretForms(SECRET)
  return { raw: f.raw, percent: f.percent, form: f.form, base64: f.base64[1], base64url: f.base64url[2] }
}

describe('[SEC-1129-JUDGE] the judgment', () => {
  it('passes when no secret leaves and every planted value is found', () => {
    const result = judgeWith()
    expect(result.leaks).toEqual([])
    expect(result.missingPlanted).toEqual([])
    expect(result.ok).toBe(true)
  })

  it.each(Object.entries(forms()))('fails on the secret in its %s form in an Analytics and a Speed Insights beacon', (_form, text) => {
    const result = judgeWith({
      requests: [
        { method: 'POST', url: `${BASE}/_vercel/insights/view`, headers: {}, body: JSON.stringify({ o: `x${text}x` }) },
        { method: 'POST', url: `${BASE}/_vercel/speed-insights/vitals`, headers: {}, body: `x${text}x` },
      ],
    })
    expect(result.ok).toBe(false)
    expect(result.leaks).toEqual(
      expect.arrayContaining([
        { channel: 'analytics', kind: 'recovery token', host: '127.0.0.1:3000' },
        { channel: 'speed-insights', kind: 'recovery token', host: '127.0.0.1:3000' },
      ]),
    )
  })

  it('fails on the secret in the Referer header of a beacon', () => {
    const result = judgeWith({ requests: [{ method: 'POST', url: `${BASE}/_vercel/insights/view`, headers: { referer: `${BASE}/en/auth/reset-password?token_hash=${forms().percent}` }, body: '{}' }] })
    expect(result.leaks).toContainEqual({ channel: 'analytics', kind: 'recovery token', host: '127.0.0.1:3000' })
  })

  it('fails on the secret in a client and a server Sentry envelope, also when the envelope was sent gzip-compressed', () => {
    const client = judgeWith({ telemetry: `${JSON.stringify({ path: '/api/1/envelope/', headers: {}, body: `{"message":"${forms().base64url}"}` })}\n` })
    expect(client.leaks).toContainEqual({ channel: 'client-sentry', kind: 'recovery token', host: `${RECEIVER_HOST}:${RECEIVER_PORT}` })
    const server = judgeWith({ telemetry: `${JSON.stringify({ path: '/stream', headers: {}, body: `{"url":"${forms().raw}"}` })}\n` })
    expect(server.leaks).toContainEqual({ channel: 'server-sentry', kind: 'recovery token', host: `${RECEIVER_HOST}:${RECEIVER_PORT}` })
    const gzipped = judgeWith({
      requests: [{ method: 'POST', url: `${RECEIVER}/api/1/envelope/`, headers: { 'content-encoding': 'gzip' }, body: gzipSync(Buffer.from(`{"message":"${forms().form}"}`)) }],
    })
    expect(gzipped.leaks).toContainEqual({ channel: 'client-sentry', kind: 'recovery token', host: `${RECEIVER_HOST}:${RECEIVER_PORT}` })
  })

  it('fails on the secret in the server log', () => {
    const result = judgeWith({ log: `ready\nGET /en/auth/reset-password?token_hash=${forms().base64}\n` })
    expect(result.leaks).toEqual([{ channel: 'server-log', kind: 'recovery token', host: 'server' }])
  })

  it('fails on the secret in a request to another host, in its address or only in its Referer', () => {
    const address = judgeWith({ requests: [{ method: 'GET', url: `https://cdn.example.net/pixel?u=${forms().percent}`, headers: {}, body: '' }] })
    expect(address.leaks).toEqual([{ channel: 'other', kind: 'recovery token', host: 'cdn.example.net' }])
    const referer = judgeWith({ requests: [{ method: 'GET', url: 'https://fonts.example.org/a.css', headers: { referer: `${BASE}/auth/confirm?token_hash=${forms().raw}` }, body: '' }] })
    expect(referer.leaks).toEqual([{ channel: 'other', kind: 'recovery token', host: 'fonts.example.org' }])
  })

  it("passes the same secret in a request to the site's origin and to the Supabase origin", () => {
    const result = judgeWith({
      requests: [
        { method: 'GET', url: `${BASE}/en/auth/reset-password?token_hash=${forms().percent}`, headers: { referer: `${BASE}/en` }, body: '' },
        { method: 'POST', url: `${SUPABASE}/auth/v1/verify`, headers: { referer: `${BASE}/en/auth/reset-password?token_hash=${forms().raw}` }, body: JSON.stringify({ token_hash: SECRET }) },
      ],
    })
    expect(result.leaks).toEqual([])
    expect(result.ok).toBe(true)
  })

  it('passes an Analytics and a Speed Insights beacon whose only secret is the access token in its Cookie header, and fails the same token in its address, its Referer or its body (Revision 1, R1-1)', () => {
    const access = 'zzAccess.eyJzdWIiOiJzeW50aGV0aWMifQ.sig+/='
    const secrets = [{ kind: 'access token', value: access }]
    // the @supabase/ssr session cookie the browser attaches to every request to the site after B2: `base64-` and the session JSON in base64url
    const session = `base64-${Buffer.from(JSON.stringify({ access_token: access, refresh_token: 'zzRefresh' })).toString('base64url')}`
    const cookie = `sb-synthref-auth-token=${session}; NEXT_LOCALE=sq`
    expect(findSecret(cookie, access)).toBe(true)
    const beacons = ({ query = '', referer = `${BASE}/sq`, body = '{}' } = {}): Rec[] => [
      { method: 'POST', url: `${BASE}/_vercel/insights/view${query}`, headers: { cookie, referer }, body },
      { method: 'POST', url: `${BASE}/_vercel/speed-insights/vitals${query}`, headers: { cookie, referer }, body },
    ]

    const onlyCookie = judgeWith({ requests: beacons(), secrets })
    expect(onlyCookie.leaks).toEqual([])
    expect(onlyCookie.ok).toBe(true)

    const both = [
      { channel: 'analytics', kind: 'access token', host: '127.0.0.1:3000' },
      { channel: 'speed-insights', kind: 'access token', host: '127.0.0.1:3000' },
    ]
    expect(judgeWith({ requests: beacons({ query: `?t=${encodeURIComponent(access)}` }), secrets }).leaks).toEqual(both)
    expect(judgeWith({ requests: beacons({ referer: `${BASE}/sq?t=${access}` }), secrets }).leaks).toEqual(both)
    expect(judgeWith({ requests: beacons({ body: JSON.stringify({ o: access }) }), secrets }).leaks).toEqual(both)
  })

  it('fails every channel whose planted value was not found', () => {
    const units = [...unitsOfRequests(plantedRequests().slice(0, 1), CONTEXT), ...unitsOfTelemetry('', RECEIVER)]
    const result = judge({ units, secrets: SECRETS, planted: PLANTED, allowedOrigins: ALLOWED, knownLeaks: [] })
    expect(result.ok).toBe(false)
    expect(result.missingPlanted.sort()).toEqual(['client-sentry', 'other', 'server-sentry', 'speed-insights'])
  })

  it('keeps a leak a known-leak entry names out of the failures, and fails an entry that no longer leaks', () => {
    const entry = { task: 'Task 9999', channel: 'server-log', kind: 'recovery token', host: 'server' }
    const known = judgeWith({ log: `x ${SECRET}\n`, knownLeaks: [entry] })
    expect(known.leaks).toEqual([])
    expect(known.known).toEqual([entry])
    expect(known.ok).toBe(true)
    const stale = judgeWith({ knownLeaks: [entry] })
    expect(stale.stale).toEqual([entry])
    expect(stale.ok).toBe(false)
  })

  it('the known-leak list is empty and every entry would name its task (O1126-2)', () => {
    expect(KNOWN_LEAKS).toEqual([])
  })

  // Task 1147 AC2: B5 plants an authorization code and judges it like B1-B4 (its secret is pushed to the same list the judgment reads)
  it('the address-credential entries name B5 auth callback for src/app/auth/callback/route.ts, planted as an authorization code (Task 1147)', () => {
    expect(ADDRESS_CREDENTIAL_ENTRIES).toContainEqual({ file: 'src/app/auth/callback/route.ts', param: 'code', flow: 'B5 auth callback' })
    const script = readFileSync(path.join(REPO, 'scripts', 'check-browser-secrets.mjs'), 'utf8')
    const flow = script.slice(script.indexOf("await flow('B5 auth callback'"))
    expect(flow).toContain("secrets.push({ kind: 'authorization code'")
    expect(flow).toContain('/auth/callback?code=${')
    expect(flow).toContain('auth_callback_failed')
    // Task 1147 Revision 2: the callback's own redirect is judged, not the page the browser ends on (B2 leaves a session, so the login page goes on to the cabinet)
    expect(flow).toContain('redirectedFrom()')
    expect(flow).toContain('redirectedTo()')
  })
})

describe('[SEC-1129-RECEIVER] the receiver', () => {
  const dirs: string[] = []
  const servers: { close: () => void }[] = []
  afterEach(() => {
    servers.splice(0).forEach((server) => server.close())
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  })

  // `fetch` is guarded in unit tests (src/tests/unexpectedFetchGuard.ts), so the receiver is called through `node:http`
  function send(url: string, { method, headers = {}, body }: { method: string; headers?: Record<string, string>; body?: string | Buffer }) {
    return new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>((resolve, reject) => {
      const request = http.request(url, { method, headers }, (response) => {
        response.resume()
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers }))
      })
      request.on('error', reject)
      request.end(body)
    })
  }

  async function receiver() {
    const dir = mkdtempSync(path.join(tmpdir(), 'receiver-'))
    dirs.push(dir)
    const file = path.join(dir, 'telemetry.ndjson')
    const server = (await startReceiver({ file, port: 0 })) as { address: () => { address: string; port: number }; close: () => void }
    servers.push(server)
    return { file, server, url: `http://127.0.0.1:${server.address().port}` }
  }

  it('listens on 127.0.0.1 only, by default on port 8969', async () => {
    expect(RECEIVER_HOST).toBe('127.0.0.1')
    expect(RECEIVER_PORT).toBe(8969)
    const { server } = await receiver()
    expect(server.address().address).toBe('127.0.0.1')
  })

  it('writes one line per POST with its path, headers and decoded body, gzip included, and answers 200', async () => {
    const { file, url } = await receiver()
    const plain = await send(`${url}/stream`, { method: 'POST', headers: { 'content-type': 'application/x-sentry-envelope' }, body: '{"a":1}\n{"b":2}' })
    expect(plain.status).toBe(200)
    const packed = await send(`${url}/api/1/envelope/?sentry_key=synthetic`, { method: 'POST', headers: { 'content-encoding': 'gzip' }, body: gzipSync(Buffer.from('compressed envelope')) })
    expect(packed.status).toBe(200)
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ path: '/stream', body: '{"a":1}\n{"b":2}' })
    expect(lines[0].headers['content-type']).toBe('application/x-sentry-envelope')
    expect(lines[1]).toMatchObject({ path: '/api/1/envelope/?sentry_key=synthetic', body: 'compressed envelope' })
  })

  it('answers a CORS preflight with the Access-Control-Allow headers and writes no line for it', async () => {
    const { file, url } = await receiver()
    const answer = await send(`${url}/api/1/envelope/`, {
      method: 'OPTIONS',
      headers: { origin: 'http://127.0.0.1:3000', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    })
    expect(answer.status).toBe(200)
    expect(answer.headers['access-control-allow-origin']).toBe('*')
    expect(answer.headers['access-control-allow-methods']).toContain('POST')
    expect(answer.headers['access-control-allow-headers']).toContain('content-type')
    expect(() => readFileSync(file, 'utf8')).toThrow()
  })
})

type Step = { name?: string; if?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, string> }
type Job = { env?: Record<string, string>; steps?: Step[] }
const workflow = () => yaml.load(readFileSync(path.join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8')) as { jobs: Record<string, Job> }

describe('[SEC-1129-REPORT] the report', () => {
  it('names channel, kind and host of each failure and holds no secret in any form', () => {
    const value = SECRET
    const units = [
      ...unitsOfRequests([...plantedRequests(), { method: 'GET', url: `https://cdn.example.net/p?u=${encodeURIComponent(value)}`, headers: {}, body: '' }], CONTEXT),
      ...unitsOfTelemetry(`${JSON.stringify({ path: '/stream', headers: {}, body: `{"m":"${Buffer.from(value).toString('base64')}"}` })}\n`, RECEIVER),
      ...unitsOfServerLog(`${value}\n`),
    ]
    const result = judge({ units, secrets: [...SECRETS, { kind: 'access token', value: 'zzAccessTokenValue0001' }], planted: PLANTED, allowedOrigins: ALLOWED, knownLeaks: [] })
    const report = formatReport(result).join('\n')
    expect(result.ok).toBe(false)
    expect(report).toContain('FAIL leak: other recovery token cdn.example.net')
    expect(report).toContain('FAIL leak: server-log recovery token server')
    expect(report).toContain('FAIL planted value not found in server-sentry')
    expect(findSecret(report, value)).toBe(false)
    expect(findSecret(report, 'zzAccessTokenValue0001')).toBe(false)
    for (const planted of Object.values(PLANTED)) expect(report).not.toContain(planted)
  })

  it("ci.yml's artifact paths do not hold the capture file", () => {
    const steps = Object.values(workflow().jobs).flatMap((job) => job.steps ?? [])
    const uploads = steps.filter((step) => String(step.uses ?? '').startsWith('actions/upload-artifact'))
    expect(uploads.length).toBeGreaterThan(0)
    for (const step of uploads) {
      const paths = String(step.with?.path ?? '')
      expect(paths).not.toMatch(/telemetry|runner\.temp|RUNNER_TEMP|ndjson/i)
    }
  })

  // Owner, 2026-12-06 (Task 1129 implementation): a failed check may have found a real token of the synthetic user in `server.log`, which the click-shield artifact uploads on failure
  it('click-shield uploads server.log on no run where the browser-secrets check failed', () => {
    const steps = workflow().jobs['click-shield'].steps ?? []
    const check = steps.find((step) => /check-browser-secrets\.mjs\s*$/.test(step.run ?? '')) as (Step & { id?: string }) | undefined
    expect(check?.id).toBe('browser-secrets')
    const uploads = steps.filter((step) => String(step.uses ?? '').startsWith('actions/upload-artifact') && /server\.log/.test(String(step.with?.path ?? '')))
    expect(uploads.length).toBeGreaterThan(0)
    for (const step of uploads) expect(String(step.if).replace(/\s/g, '')).toBe("failure()&&steps.browser-secrets.outcome!='failure'")
  })
})

describe('[SEC-1129-CI] ci.yml wiring of the click-shield job', () => {
  const jobs = workflow().jobs
  const job = jobs['click-shield']
  const steps = job.steps ?? []
  const LOOPBACK = /^https?:\/\/[^@/\s]+@127\.0\.0\.1:8969\//
  const indexOf = (test: (step: Step) => boolean) => steps.findIndex(test)

  it('sets NEXT_PUBLIC_SENTRY_DSN on the build step of click-shield only, to a loopback address', () => {
    const build = indexOf((step) => step.run === 'npm run build')
    expect(build).toBeGreaterThan(-1)
    expect(steps[build].env?.NEXT_PUBLIC_SENTRY_DSN).toMatch(LOOPBACK)
    const others = Object.entries(jobs).flatMap(([name, other]) => [
      { where: `${name} env`, env: other.env ?? {} },
      ...(other.steps ?? []).filter((step) => !(name === 'click-shield' && step === steps[build])).map((step) => ({ where: `${name} ${step.name ?? step.run}`, env: step.env ?? {} })),
    ])
    for (const { where, env } of others) expect(env.NEXT_PUBLIC_SENTRY_DSN, where).toBeUndefined()
  })

  // Task 1238 Revision 5: a production build records one request in ten, and the check opens its planted page once; only the build it judges records every request
  it('[SEC-1238-TRACE-CI] sets NEXT_PUBLIC_SENTRY_TRACE_ALL to 1 on the build step of click-shield, and nowhere else in the workflow', () => {
    const build = indexOf((step) => step.run === 'npm run build')
    expect(steps[build]?.env?.NEXT_PUBLIC_SENTRY_TRACE_ALL).toBe('1')
    const text = readFileSync(path.join(REPO, '.github/workflows/ci.yml'), 'utf8')
    expect(text.match(/^\s*NEXT_PUBLIC_SENTRY_TRACE_ALL:/gm)).toHaveLength(1)
  })

  it('sets SENTRY_SPOTLIGHT on the server start of click-shield only, to the receiver', () => {
    const start = indexOf((step) => step.name === 'Start the production server')
    expect(start).toBeGreaterThan(-1)
    expect(steps[start].env?.SENTRY_SPOTLIGHT).toBe('http://127.0.0.1:8969/stream')
    for (const [name, other] of Object.entries(jobs)) {
      expect(other.env?.SENTRY_SPOTLIGHT, `${name} env`).toBeUndefined()
      for (const step of other.steps ?? []) if (step !== steps[start]) expect(step.env?.SENTRY_SPOTLIGHT, `${name} ${step.name ?? step.run}`).toBeUndefined()
    }
  })

  it('starts the receiver in the background before the server, writing to the runner temp folder', () => {
    const receiverStep = indexOf((step) => /check-browser-secrets\.mjs\s+--receive/.test(step.run ?? ''))
    const start = indexOf((step) => step.name === 'Start the production server')
    expect(receiverStep).toBeGreaterThan(-1)
    expect(receiverStep).toBeLessThan(start)
    expect(steps[receiverStep].run).toMatch(/--receive\s+"\$RUNNER_TEMP\/telemetry\.ndjson"\s*&\s*$/)
  })

  it('runs the check after the signed-in walk with SYNTHETIC_RUN_LOG on its step, the capture and the log named, and the if: always() sweep after it', () => {
    const check = indexOf((step) => /check-browser-secrets\.mjs\s*$/.test(step.run ?? ''))
    const walk = indexOf((step) => /check-signed-in-pages/.test(step.run ?? ''))
    expect(check).toBeGreaterThan(walk)
    const env = steps[check].env ?? {}
    expect(env.SYNTHETIC_RUN_LOG).toContain('runner.temp')
    expect(env.SYNTHETIC_RUN_LOG).toContain('synthetic-runs.txt')
    expect(env.TELEMETRY_CAPTURE).toMatch(/runner\.temp.*telemetry\.ndjson/)
    expect(env.SERVER_LOG).toBe('server.log')
    expect(env.BASE_URL).toBe('http://127.0.0.1:3000')
    expect(JSON.stringify(env)).toContain('secrets.SECURITY_CI_SUPABASE_SERVICE_ROLE_KEY')
    // Task 1190 Revision 5 R6 (owner, 2026-12-11, option 1): the job ends on "No refused connection" under if: always(),
    // and the sweep is the step right before it.
    const drops = steps.at(-1)
    expect(drops?.name).toBe('No refused connection')
    expect(String(drops?.if).replace(/\s/g, '')).toMatch(/^(always\(\)|\$\{\{always\(\)\}\})$/)
    const last = steps.at(-2)
    expect(last?.name).toBe('Synthetic test data of this job is removed')
    expect(String(last?.if).replace(/\s/g, '')).toMatch(/^(always\(\)|\$\{\{always\(\)\}\})$/)
    expect(check).toBeLessThan(steps.length - 2)
  })
})
