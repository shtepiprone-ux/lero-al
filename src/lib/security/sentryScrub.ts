/**
 * Removes credentials from an error report, a streamed span and a log before it leaves for Sentry (Task 923 Revision 7, finding S57; Task 923 R66 (j)).
 *
 * The three Sentry configurations used to set `sendDefaultPii: true`, which attaches the request's headers and cookies to every report. The cookies of a signed-in person
 * carry their Supabase access and refresh tokens, and the address of a sign-in / recovery link carries a one-time token; a report that holds them in a third party's
 * database is a way to take over an account. Since R66 (j) default PII is not collected in all three configurations (`sendDefaultPii: false`; since Sentry 11, which removed that
 * option, the `dataCollection` baseline `SENTRY_DATA_COLLECTION` below), and this module also walks the places where the
 * application itself puts data (`extra`, `contexts`, the exception values, the spans, the breadcrumbs, the tags and the log attributes) at any depth: a value under a key
 * that names a credential is replaced, and a text that holds a credential parameter is blanked, also when the text is percent-encoded.
 *
 * No id and no address of a person leaves either (Task 1259, O1259-3, O1259-4): a UUID and an e-mail address are replaced in every part of an event that carries the
 * application's data, in a span's name and attributes and in a log. A console breadcrumb, which holds what the server or the page logged before the failure, keeps the call's
 * first text and none of the values after it.
 */
import type { init } from '@sentry/nextjs'

const SENSITIVE_HEADERS = new Set(['cookie', 'set-cookie', 'authorization', 'proxy-authorization', 'x-api-key', 'apikey', 'x-supabase-auth', 'x-csrf-token'])
/** object keys whose value is a credential, wherever they sit in the report (compared in lower case) */
const SENSITIVE_KEYS = new Set(['token', 'access_token', 'refresh_token', 'token_hash', 'password', 'code', 'secret', 'authorization', 'cookie', 'apikey', 'id_token', 'new_password', 'api_key', 'code_verifier'])
/** a parameter's value ends at `&`, `#` or a space; a `;` is part of it, as `URLSearchParams` and Next.js read it (Task 1112, O1112-4) */
const SENSITIVE_PARAM = /((?:^|[?&#;])(?:access_token|refresh_token|id_token|token|token_hash|code|code_verifier|apikey|api_key|password|new_password|secret|key)=)[^&#\s]*/gi
/**
 * the credential names inside free text (a log line, an error message, JSON written into a string): `name=value`, `name: value`, `"name":"value"`. `code` is not one (Task 1112, O1112-3):
 * `error code: 23505` is the report's diagnosis. The whole value goes, where its own syntax ends (Task 1133, O1133-1): a quoted value (`"` or `'`) runs to its closing quote of the same kind,
 * a backslash-escaped quote included, or to the end of the text when none closes it, and the closing quote stays; an unquoted value after `:` (a header, a log field, YAML) runs to the end of its
 * line (RFC 9110 §5.5); one after `=` runs to the next whitespace, `&` or `#`, as `SENSITIVE_PARAM` does. Linear: each alternative has one quantifier over a class that excludes what ends it.
 * Groups: 1 the name, 2 `:` or `=` before a quoted value, 3 its opening quote, 4 `:` and 5 `=` before an unquoted one; the replacement keeps them and replaces the value.
 */
const FREE_TEXT_PARAM = /(["']?\b(?:access_token|refresh_token|id_token|token_hash|code_verifier|api_key|apikey|new_password|password|secret|authorization|token|key)["']?\s*)(?:([=:]\s*)(["'])(?:(?!\3)[^\\]|\\[\s\S])+|(:\s*)(?![\s"'])[^\r\n]+|(=\s*)(?!["'])[^\s&#]+)/gi
/** a `Bearer` credential with no name before it (RFC 6750 §2.1: `Bearer <token68>`), as `call with Bearer X failed` */
const BEARER_CREDENTIAL = /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi
/** Task 1112: the userinfo of an address (`https://user:password@host`), up to the last `@` before the host ends; it starts at the `//`, so a protocol-relative `//user:password@host` loses it too (Review 2) */
const USERINFO = /\/\/[^\s/?#]*@/g
const REDACTED = '[redacted]'
const MAX_DEPTH = 20
/** the layers of percent-encoding that are decoded and read; a text with more of them is not sent (Task 1112) */
const MAX_LAYERS = 8

const denied = () => ({ deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] })

/**
 * What the three Sentry configurations collect (Task 987). Sentry 11 removed `sendDefaultPii`, and an unset `dataCollection` collects cookies, request bodies, database values,
 * queue arguments and the IP address. This is the baseline that the Sentry 11 migration guide (MIGRATION.md, "If you want to keep the v10 default behavior") names for keeping the v10
 * default, which `sendDefaultPii: false` was; it is set in all three configurations.
 */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: denied(), response: denied() },
  httpBodies: [],
  urlQueryParams: denied(),
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
}

/**
 * the share of requests whose spans are recorded, in a production build and otherwise (Task 1238, O1238-4). A build made with `NEXT_PUBLIC_SENTRY_TRACE_ALL=1` records them all: only CI
 * makes one, for the check that looks for secrets in every span (`scripts/check-browser-secrets.mjs`, Revision 5). The value is fixed at build time; no request changes it.
 */
export const SENTRY_TRACES_SAMPLE_RATE = process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_SENTRY_TRACE_ALL !== '1' ? 0.1 : 1

type SentryIntegration = Extract<NonNullable<NonNullable<Parameters<typeof init>[0]>['integrations']>, unknown[]>[number]

/**
 * A caller of the site writes the `sentry-trace` and `baggage` headers, and the organisation they must name is public in the DSN. So the random number a request's sampling is
 * decided with is the server's own: the caller's is replaced before the decision (the SDK accepts a caller's `sample_rand` of 1, under which no rate falls).
 */
const OWN_SAMPLE_RAND: SentryIntegration = {
  name: 'OwnSampleRand',
  setup(client) {
    // registered after the SDK's own listener, which takes the numbers of a remote parent into a forked scope
    client.on('prepareSpanScope', (spanScope) => {
      if (spanScope.parentSpan) return
      spanScope.scope.setPropagationContext({ ...spanScope.scope.getPropagationContext(), sampleRand: Math.random() })
    })
  },
}

/**
 * The tracing of the two server-side configurations (Task 1238, O1238-4): the server alone decides what is recorded, a trace that does not name the project's organisation is
 * not continued, and no request the server makes carries a trace header.
 */
export const SENTRY_SERVER_TRACING = {
  tracesSampleRate: SENTRY_TRACES_SAMPLE_RATE,
  tracesSampler: () => SENTRY_TRACES_SAMPLE_RATE,
  integrations: [OWN_SAMPLE_RAND],
  strictTraceContinuation: true,
  tracePropagationTargets: [] as string[],
}

function blank(text: string): string {
  // Task 1112: userinfo first, because a parameter rule that matched inside it would take its `@` away and leave the part before the match
  return text.replace(USERINFO, '//').replace(SENSITIVE_PARAM, `$1${REDACTED}`).replace(FREE_TEXT_PARAM, `$1$2$3$4$5${REDACTED}`).replace(BEARER_CREDENTIAL, `$1${REDACTED}`)
}

/**
 * One layer of percent-encoding removed (Task 1112): every run of `%XX` is decoded on its own, so a `%` that starts no sequence stays and stops nothing. In a run that is not valid UTF-8 the
 * ASCII sequences (`%00`-`%7F`, where every delimiter and every letter of a credential name sits) are decoded and every other one becomes U+FFFD, so that a name behind it starts a word (O1112-3).
 */
function decodeLayer(text: string): string {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run)
    } catch {
      return run.replace(/%([0-9A-Fa-f]{2})/g, (_sequence, hex: string) => {
        const byte = parseInt(hex, 16)
        return byte < 0x80 ? String.fromCharCode(byte) : '\uFFFD'
      })
    }
  })
}

/**
 * The text with its credentials blanked: as it is, and with up to `MAX_LAYERS` layers of percent-encoding removed. A credential that is only visible once the text is decoded (`%26token_hash%3D…`)
 * replaces the text with that decoded, blanked layer. Every layer is blanked before the next decoding (Task 1112): a second decoding can hide what the first one showed (a `%252F` in a
 * password), and what was removed cannot come back. A text that still decodes after the last layer is replaced as a whole: what it holds has not been read.
 */
export function scrubCredentialText(text: string): string {
  let out = blank(text)
  let layer = out
  for (let i = 0; i < MAX_LAYERS; i++) {
    const next = decodeLayer(layer)
    if (next === layer) return out
    layer = blank(next)
    if (layer !== next) out = layer
  }
  return decodeLayer(layer) === layer ? out : REDACTED
}

function scrubText(value: unknown): unknown {
  return typeof value === 'string' ? scrubCredentialText(value) : value
}

/** walks an object or array in place: a credential key gets the redaction, every text is scrubbed, anything else is left as it is */
function scrubDeep(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === 'string') return scrubText(value)
  if (value === null || typeof value !== 'object' || depth > MAX_DEPTH || seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = scrubDeep(value[i], seen, depth + 1)
    return value
  }
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    record[key] = isCredentialKey(key) && record[key] !== undefined && record[key] !== null ? REDACTED : scrubDeep(record[key], seen, depth + 1)
  }
  return value
}

/**
 * Sentry 11 sends a request or response header as the span attribute `http.request.header.<name>` / `http.response.header.<name>` (`@sentry/core` `httpHeadersToSpanAttributes`, lower-case
 * name). Such a key is judged as the header `<name>`: a credential header is redacted wherever the walk meets it, and a key that names a credential directly is redacted as before.
 */
const HEADER_ATTRIBUTE = /^http\.(?:request|response)\.header\.(.+)$/

function isCredentialKey(key: string): boolean {
  const lower = key.toLowerCase()
  if (SENSITIVE_KEYS.has(lower)) return true
  const header = HEADER_ATTRIBUTE.exec(lower)
  return header !== null && (SENSITIVE_HEADERS.has(header[1]) || SENSITIVE_KEYS.has(header[1]))
}

interface ReportLike {
  request?: {
    url?: string
    query_string?: unknown
    headers?: Record<string, unknown>
    cookies?: unknown
    data?: unknown
  }
  breadcrumbs?: Breadcrumb[]
}

interface Breadcrumb {
  category?: string
  data?: Record<string, unknown>
  message?: string
}

/** the ids of users and listings are UUIDs */
const RECORD_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
/**
 * an e-mail address, its `@` written as it is or percent-encoded any number of times (`%40`, `%2540`); letters and digits of any alphabet, the marks a letter can be written with
 * (`u` and a combining diaeresis) and `'` are part of it. A request address holds a domain's letters outside ASCII as the percent-encoded octets of their UTF-8 form (`b%C3%BCcher`), at any
 * depth too: the octets `80` to `ff` are part of the domain, and none of them is an ASCII sign, so an encoded `&`, `?` or `/` still ends the address. `_` is no part of a domain, so the name of a
 * server file that holds a package's (`node_modules_@scope_name…`) is no address. The last label starts with a letter or with the first octet of one (`c0` to `ff`), so `name@1.2.3` is a
 * package's version. A match starts only at the start of its run and an escape is read in one way only, so the time stays linear in the text
 */
const EMAIL_ADDRESS = /(?<![\p{L}\p{M}\p{N}_.+%'-])[\p{L}\p{M}\p{N}_.+%'-]+(?:@|%(?:25)*40)(?:(?:[\p{L}\p{M}\p{N}-]|%(?:25)*[89a-f][0-9a-f])+\.)+(?:\p{L}|%(?:25)*[c-f][0-9a-f])(?:[\p{L}\p{M}\p{N}-]|%(?:25)*[89a-f][0-9a-f])*/giu
/** stands where an object holds itself */
const CIRCULAR = '[circular]'

/** a console call's breadcrumb holds every value that was logged, in `data.arguments` and written into `message`: only the call's first argument stays, when it is a text */
function lineWithoutValues(crumb: Breadcrumb): Breadcrumb {
  const values = crumb.category === 'console' ? crumb.data?.arguments : undefined
  if (!Array.isArray(values)) return crumb
  const data = { ...crumb.data }
  delete data.arguments
  const line: Breadcrumb = { ...crumb, data }
  if (typeof values[0] === 'string') line.message = values[0]
  else delete line.message
  return line
}

/**
 * a copy with every id and e-mail address replaced, in keys and texts at any depth. An object is copied once: met again it gets the same copy, met inside itself the text `[circular]`,
 * so the copy never refers to itself and can be written as JSON, and the time stays linear in the number of keys
 */
function withoutPersonalValues(value: unknown, depth: number, copies = new Map<object, unknown>()): unknown {
  if (typeof value === 'string') return value.replace(RECORD_ID, '[id]').replace(EMAIL_ADDRESS, '[email]')
  if (value === null || typeof value !== 'object') return value
  if (depth > MAX_DEPTH) return REDACTED
  if (copies.has(value)) return copies.get(value)
  copies.set(value, CIRCULAR)
  const copy = Array.isArray(value)
    ? value.map((item) => withoutPersonalValues(item, depth + 1, copies))
    : Object.fromEntries(Object.entries(value).map(([key, item]) => [withoutPersonalValues(key, depth, copies), withoutPersonalValues(item, depth + 1, copies)]))
  copies.set(value, copy)
  return copy
}

/** the same for the named parts of a record; an absent part is not added */
function removePersonalValues(record: Record<string, unknown>, parts: readonly string[]): void {
  for (const part of parts) if (record[part] !== undefined) record[part] = withoutPersonalValues(record[part], 0)
}

/** the parts of an event in which an id or an e-mail address can stand. The report's own ids are not among them, nor `debug_meta`: the id of a source map has the form of a UUID */
const PERSONAL_PARTS = ['message', 'logentry', 'transaction', 'request', 'user', 'extra', 'contexts', 'exception', 'spans', 'tags', 'fingerprint', 'breadcrumbs'] as const

/** the parts of an event that carry the application's own data; each one is walked at any depth */
const DEEP_PARTS = ['extra', 'contexts', 'exception', 'spans', 'tags', 'breadcrumbs'] as const

export function scrubSentryEvent<T extends ReportLike>(event: T): T {
  const request = event.request
  if (request) {
    delete request.cookies
    // a request body may hold a password or a token; it is not needed to find the fault
    delete request.data
    if (request.headers) {
      for (const name of Object.keys(request.headers)) {
        if (SENSITIVE_HEADERS.has(name.toLowerCase())) delete request.headers[name]
        else request.headers[name] = scrubText(request.headers[name])
      }
    }
    if (typeof request.url === 'string') request.url = scrubText(request.url) as string
    if (typeof request.query_string === 'string') request.query_string = scrubText(request.query_string)
    else if (request.query_string && typeof request.query_string === 'object') delete request.query_string
  }
  const record = event as unknown as Record<string, unknown>
  const seen = new WeakSet<object>()
  for (const part of DEEP_PARTS) if (record[part] !== undefined) record[part] = scrubDeep(record[part], seen, 0)
  for (const textPart of ['message', 'transaction'] as const) if (typeof record[textPart] === 'string') record[textPart] = scrubText(record[textPart])
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(lineWithoutValues)
  removePersonalValues(record, PERSONAL_PARTS)
  return event
}

interface LogLike {
  message?: unknown
  attributes?: Record<string, unknown>
}

/** the same for a log that is about to be sent (`beforeSendLog`): its message and its attributes */
export function scrubSentryLog<T extends LogLike>(log: T): T {
  const record = log as unknown as Record<string, unknown>
  const seen = new WeakSet<object>()
  // a message written with `logger.fmt` arrives as a `String` object, which is read as its text
  if (typeof record.message === 'string' || record.message instanceof String) record.message = scrubText(String(record.message))
  if (record.attributes && typeof record.attributes === 'object') record.attributes = scrubDeep(record.attributes, seen, 0)
  removePersonalValues(record, ['message', 'attributes'])
  return log
}

interface SpanLike {
  name?: unknown
  attributes?: Record<string, unknown>
  links?: { attributes?: Record<string, unknown> }[]
}

/**
 * The same for a streamed span that is about to be sent (`beforeSendSpan`, Task 987 Revision 1): Sentry 11 streams spans and ignores `beforeSendTransaction` then (MIGRATION.md,
 * "Replacing `beforeSendTransaction`"). The span's name, its attributes at any depth and the attributes of its links are scrubbed; the identifiers, the timestamps and the status stay.
 */
export function scrubSentrySpan<T extends SpanLike>(span: T): T {
  const record = span as unknown as Record<string, unknown>
  const seen = new WeakSet<object>()
  if (typeof record.name === 'string') record.name = scrubText(record.name)
  if (record.attributes && typeof record.attributes === 'object') record.attributes = scrubDeep(record.attributes, seen, 0)
  if (Array.isArray(record.links)) {
    for (const link of record.links as Record<string, unknown>[]) {
      if (link && typeof link === 'object' && link.attributes && typeof link.attributes === 'object') link.attributes = withoutPersonalValues(scrubDeep(link.attributes, seen, 0), 0)
    }
  }
  removePersonalValues(record, ['name', 'attributes'])
  return span
}
