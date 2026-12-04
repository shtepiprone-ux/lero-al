/**
 * What leaves the server while a flow runs (Task 1126): the five outbound channels, recorded as text units a test searches for synthetic secrets.
 *  - log: every `console.log/info/warn/error/debug` call, a string as it is and anything else the way `util.inspect` prints it;
 *  - Sentry: a REAL `@sentry/nextjs` client started by `sentry.server.config.ts` itself, with the options it passes; only the DSN (synthetic) and the transport (it keeps the
 *    envelopes) are replaced. Each flow runs inside a span and ends with a captured error, so its breadcrumbs and spans are sent. Each breadcrumb is a unit of its own;
 *  - fetch: the address, headers and body of every outbound request, which is passed on unchanged;
 *  - mail: `resend` is replaced by a sink (no e-mail leaves);
 *  - answer: the value a Server Action returns, or the status, headers and body of a Route Handler.
 * Import this module BEFORE the code under test, so that the `resend` mock is registered first.
 */
import { inspect } from 'node:util'
import * as Sentry from '@sentry/nextjs'
import { vi } from 'vitest'

export type Channel = 'log' | 'sentry' | 'fetch' | 'mail' | 'answer'

export interface Unit {
  flow: string
  channel: Channel
  /** the part of the channel the text comes from: `header:authorization`, `breadcrumb`, `html`, `to` ... */
  part: string
  text: string
  /** fetch only: where the request goes */
  url?: URL
  /** mail only: the recipient */
  mailTo?: string
}

export type SentMail = Record<string, unknown> & { to?: unknown; subject?: unknown; html?: unknown }

// ── mail: the `resend` sink ───────────────────────────────────────────────────

const mail = vi.hoisted(() => ({ sink: [] as Record<string, unknown>[], fail: false }))
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (payload: Record<string, unknown>) => {
        mail.sink.push(payload)
        return mail.fail ? { data: null, error: { statusCode: 500, message: 'synthetic failure' } } : { data: { id: 'synthetic-mail' }, error: null }
      },
    }
  },
}))

/** the next sends answer an error, as Resend does when it cannot deliver */
export function setMailFailure(fail: boolean): void {
  mail.fail = fail
}

// ── Sentry ────────────────────────────────────────────────────────────────────

const sentryRun = vi.hoisted(() => ({ passed: {} as Record<string, unknown>, envelopes: [] as unknown[] }))
vi.mock('@sentry/nextjs', async (importOriginal) => {
  const real = await importOriginal<typeof import('@sentry/nextjs')>()
  return {
    ...real,
    init: (options: Parameters<typeof real.init>[0]) => {
      sentryRun.passed = { ...options }
      return real.init({
        ...options,
        dsn: 'https://synthetic@o0.ingest.sentry.io/1',
        transport: () => ({
          send: async (envelope: unknown) => {
            sentryRun.envelopes.push(envelope)
            return {}
          },
          flush: async () => true,
        }),
      })
    },
  }
})

/** starts the real SDK the way the server does, by loading its configuration (once: a module runs once). Call it before the first capture. */
export async function startSentryCapture(): Promise<void> {
  await import('../../../sentry.server.config')
}

/** the options `sentry.server.config.ts` passed to `Sentry.init`; empty before `startSentryCapture` */
export function serverSentryOptions(): Record<string, unknown> {
  return sentryRun.passed
}

const asText = (payload: unknown) => (payload instanceof Uint8Array ? new TextDecoder().decode(payload) : typeof payload === 'string' ? payload : JSON.stringify(payload))

function sentryUnits(flow: string, sent: unknown[]): Unit[] {
  const units: Unit[] = []
  const add = (part: string, text: string) => units.push({ flow, channel: 'sentry', part, text })
  for (const envelope of sent) {
    const [header, items] = envelope as [unknown, [{ type?: string }, unknown][]]
    add('envelope-header', asText(header))
    for (const [itemHeader, payload] of items) {
      const type = itemHeader.type ?? 'item'
      add('item-header', asText(itemHeader))
      if (type === 'event' && payload && typeof payload === 'object') {
        const { breadcrumbs, ...event } = payload as { breadcrumbs?: unknown[] }
        for (const breadcrumb of breadcrumbs ?? []) add('breadcrumb', asText(breadcrumb))
        add('event', asText(event))
      } else add(type, asText(payload))
    }
  }
  return units
}

// ── log, fetch, answer ────────────────────────────────────────────────────────

const LEVELS = ['log', 'info', 'warn', 'error', 'debug'] as const

const print = (value: unknown) => (typeof value === 'string' ? value : inspect(value, { depth: 10, breakLength: Infinity, maxStringLength: Infinity, maxArrayLength: Infinity }))

/** reads a request without consuming what is passed on */
async function requestUnits(flow: string, input: RequestInfo | URL, init: RequestInit | undefined): Promise<Unit[]> {
  const request = input instanceof Request ? input : null
  const url = new URL(request ? request.url : String(input))
  const headers = new Headers(init?.headers ?? request?.headers)
  let body = ''
  if (init?.body instanceof ReadableStream) throw new Error('capture: a streamed request body cannot be read')
  if (init?.body !== undefined && init.body !== null) body = await new Response(init.body).text()
  else if (request) body = await request.clone().text()
  const unit = (part: string, text: string): Unit => ({ flow, channel: 'fetch', part, text, url })
  return [unit('url', url.href), ...[...headers].map(([name, value]) => unit(`header:${name}`, value)), unit('body', body)]
}

async function answerUnits(flow: string, answer: unknown): Promise<Unit[]> {
  const unit = (part: string, text: string): Unit => ({ flow, channel: 'answer', part, text })
  if (!(answer instanceof Response)) return [unit('value', print(answer))]
  return [
    unit('status', String(answer.status)),
    ...[...answer.headers].map(([name, value]) => unit(`header:${name}`, value)),
    unit('body', await answer.clone().text()),
  ]
}

// ── one flow ──────────────────────────────────────────────────────────────────

export interface Captured<T> {
  answer: T
  units: Unit[]
  mails: SentMail[]
}

/**
 * Runs `run` and records the five channels. The Sentry capture and every channel named in `expects` must have recorded something, or the flow fails: a capture that
 * records nothing would let every secret pass.
 */
export async function capture<T>(flow: string, expects: Channel[], run: () => Promise<T>): Promise<Captured<T>> {
  const logs: Unit[] = []
  const requests: Unit[] = []
  const unread: string[] = []
  const mailsBefore = mail.sink.length
  const sentBefore = sentryRun.envelopes.length
  const spies = LEVELS.map((level) => {
    // what is there now is Sentry's own console wrapper: calling it keeps the breadcrumb
    const original = console[level]
    return vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push({ flow, channel: 'log', part: level, text: args.map(print).join(' ') })
      original.apply(console, args)
    })
  })
  const send = globalThis.fetch
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      requests.push(...(await requestUnits(flow, input, init)))
    } catch (error) {
      unread.push((error as Error).message)
    }
    return send(input, init)
  }

  let answer: T
  try {
    answer = await Sentry.withIsolationScope(async (scope) => {
      scope.clearBreadcrumbs()
      const result = await Sentry.startSpan({ name: flow, op: 'synthetic.flow' }, run)
      // the message names the flow: two identical errors in a row would be dropped as duplicates
      Sentry.captureException(new Error(`flow end: ${flow}`))
      return result
    })
    await Sentry.flush(10_000)
  } finally {
    globalThis.fetch = send
    spies.forEach((spy) => spy.mockRestore())
  }
  if (unread.length) throw new Error(`${flow}: a request was not read (${unread.join('; ')})`)

  const mails = mail.sink.slice(mailsBefore) as SentMail[]
  const sentry = sentryUnits(flow, sentryRun.envelopes.slice(sentBefore))
  const mailUnits = mails.flatMap((payload) => {
    const { to, subject, html, ...rest } = payload
    const unit = (part: string, text: string): Unit => ({ flow, channel: 'mail', part, text, mailTo: String(to) })
    return [unit('to', String(to)), unit('subject', String(subject)), unit('html', String(html)), unit('rest', print(rest))]
  })
  const units = [...logs, ...sentry, ...requests, ...mailUnits, ...(await answerUnits(flow, answer))]

  if (!sentry.some((unit) => unit.part === 'event' && unit.text.includes(`flow end: ${flow}`))) throw new Error(`${flow}: the sentry capture recorded nothing`)
  for (const channel of expects) {
    if (channel !== 'sentry' && !units.some((unit) => unit.channel === channel)) throw new Error(`${flow}: the ${channel} capture recorded nothing`)
  }
  return { answer, units, mails }
}

// ── the search ────────────────────────────────────────────────────────────────

/**
 * The forms a secret is looked for in: raw, percent-encoded (`encodeURIComponent`, and the form encoding of `URLSearchParams`), base64 and base64url. The base64 forms are
 * those of the three byte offsets, cut to the characters that depend on the secret alone, so a secret inside a larger encoded text (a cookie, a JWT) is found too.
 */
export function secretForms(secret: string): { raw: string; percent: string; form: string; base64: string[]; base64url: string[] } {
  const bytes = Buffer.from(secret, 'utf8')
  const base64 = [0, 1, 2].map((offset) => {
    const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64')
    return encoded.slice(Math.ceil((offset * 8) / 6), Math.floor(((offset + bytes.length) * 8) / 6))
  })
  return {
    raw: secret,
    percent: encodeURIComponent(secret),
    form: new URLSearchParams([['', secret]]).toString().slice(1),
    base64,
    base64url: base64.map((text) => text.replace(/\+/g, '-').replace(/\//g, '_')),
  }
}

export function findSecret(text: string, secret: string): boolean {
  const { raw, percent, form, base64, base64url } = secretForms(secret)
  return [raw, percent, form, ...base64, ...base64url].some((needle) => text.includes(needle))
}
