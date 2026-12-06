// @vitest-environment node
/**
 * Security (Task 923 R66 (j)): no credential leaves in an error report, a streamed span or a log.
 *  - SEC-X-SRV-SENTRY-SCRUB: synthetic markers in a token field, a nested password, a percent-encoded token_hash, a span URL, an `extra` refresh token and a log message are all
 *    removed from the scrubbed event and log; none of the three Sentry configurations collects default PII (Sentry 11: the `dataCollection` baseline, no `sendDefaultPii`), each one
 *    scrubs logs, streamed spans (`beforeSendSpan`) and events.
 *  - SEC-X-SRV-SENTRY-SPAN-SCRUB (Task 987 Revision 1): a streamed span (its name, its attributes at any depth, its links' attributes, the `http.request.header.<name>` header attributes) and
 *    the span data of an error event keep no credential.
 * `scrubSentryEvent`, `scrubSentrySpan` and `scrubSentryLog` are the real functions; the three configuration files are read as text (they are loaded by Sentry, not importable in a test).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SENTRY_DATA_COLLECTION, scrubSentryEvent, scrubSentryLog, scrubSentrySpan } from './sentryScrub'

const MARKERS = ['TOKEN-MARKER', 'PASSWORD-MARKER', 'HASH-MARKER', 'SPAN-URL-MARKER', 'SPAN-CODE-MARKER', 'REFRESH-MARKER', 'LOG-ACCESS-MARKER', 'EXC-CODE-MARKER', 'CRUMB-MARKER', 'LOG-AUTH-MARKER', 'NESTED-ARRAY-MARKER', 'MSG-MARKER']

const event = () => ({
  message: 'sign-in failed for ?access_token=MSG-MARKER',
  request: { url: 'https://lero.al/a?next=/x', headers: { 'user-agent': 'Mozilla' } as Record<string, unknown> },
  extra: { refresh_token: 'REFRESH-MARKER', note: 'kept', deep: { list: [{ inner: { Password: 'NESTED-ARRAY-MARKER' } }] } },
  contexts: { auth: { token: 'TOKEN-MARKER', flow: 'recovery' }, form: { a: { b: { c: { password: 'PASSWORD-MARKER' } } } } },
  exception: { values: [{ type: 'Error', value: 'callback failed at /auth/callback?code=EXC-CODE-MARKER&next=/sq' }] },
  spans: [{ description: 'GET https://lero.al/api/x?access_token=SPAN-URL-MARKER', data: { 'http.url': 'https://lero.al/auth/confirm?code=SPAN-CODE-MARKER&type=email', status: 200 } }],
  breadcrumbs: [
    { message: 'navigated', data: { to: '/auth/confirm?next=%2Fcabinet%26token_hash%3DHASH-MARKER', from: '/y' } },
    { message: 'fetch', data: { nested: { secret: 'CRUMB-MARKER' } } },
  ],
})

describe('sentryScrub', () => {
  it('[SEC-X-SRV-SENTRY-SCRUB] every credential shape is removed', () => {
    const scrubbed = scrubSentryEvent(event())
    const sent = JSON.stringify(scrubbed)
    for (const marker of MARKERS) expect(sent, `the event still holds ${marker}`).not.toContain(marker)
    // a log message and its attributes
    const log = scrubSentryLog({ level: 'error', message: 'refresh failed access_token=LOG-ACCESS-MARKER for a user', attributes: { authorization: 'Bearer LOG-AUTH-MARKER', json: '{"refresh_token":"REFRESH-MARKER"}', route: '/auth/callback' } })
    const sentLog = JSON.stringify(log)
    for (const marker of ['LOG-ACCESS-MARKER', 'LOG-AUTH-MARKER', 'REFRESH-MARKER']) expect(sentLog, `the log still holds ${marker}`).not.toContain(marker)
    // the control: what is not a credential stays, so the report is still useful
    expect(scrubbed.extra.note).toBe('kept')
    expect(scrubbed.contexts.auth.flow).toBe('recovery')
    expect(scrubbed.request.url).toBe('https://lero.al/a?next=/x')
    expect(scrubbed.exception.values[0].value).toContain('next=/sq')
    expect(scrubbed.spans[0].data.status).toBe(200)
    expect(scrubbed.breadcrumbs[0].data.from).toBe('/y')
    expect(log.attributes.route).toBe('/auth/callback')
    expect(log.level).toBe('error')
  })

  // Revision 1 (F6, F7): Sentry 11 streams spans and sends request headers as the span attributes `http.request.header.<name>` (`@sentry/core` utils/request.js, httpHeadersToSpanAttributes)
  it('[SEC-X-SRV-SENTRY-SPAN-SCRUB] a streamed span and an event span keep no credential, and what is not a credential stays', () => {
    const span = {
      trace_id: 'a'.repeat(32),
      span_id: 'b'.repeat(16),
      name: 'GET /auth/confirm?token_hash=NAME-MARKER&type=email',
      start_timestamp: 1,
      status: 'ok' as const,
      is_segment: true,
      attributes: {
        'url.full': 'https://lero.al/auth/confirm?code=URL-FULL-MARKER&type=email',
        'url.query': 'code=URL-QUERY-MARKER&type=email',
        'url.fragment': 'access_token=URL-FRAGMENT-MARKER',
        'http.request.header.authorization': 'Bearer HEADER-AUTH-MARKER',
        'http.request.header.cookie': ['sb-access-token=HEADER-COOKIE-MARKER'],
        'http.response.header.set-cookie': ['sb=HEADER-SETCOOKIE-MARKER'],
        'http.request.header.user-agent': 'Mozilla',
        'app.form': { step: { password: 'NESTED-MARKER' } },
        'http.status_code': 200,
      },
      links: [{ trace_id: 'c'.repeat(32), span_id: 'd'.repeat(16), attributes: { 'url.full': 'https://lero.al/a?code=LINK-MARKER&x=1', kept: 'link-kept' } }],
    }
    const out = scrubSentrySpan(span)
    const sent = JSON.stringify(out)
    for (const marker of ['NAME-MARKER', 'URL-FULL-MARKER', 'URL-QUERY-MARKER', 'URL-FRAGMENT-MARKER', 'HEADER-AUTH-MARKER', 'HEADER-COOKIE-MARKER', 'HEADER-SETCOOKIE-MARKER', 'NESTED-MARKER', 'LINK-MARKER']) {
      expect(sent, `the span still holds ${marker}`).not.toContain(marker)
    }
    // the control: what is not a credential stays, and the same span object is returned so that it can be used directly as beforeSendSpan
    expect(out).toBe(span)
    expect(out.name).toContain('type=email')
    expect(out.attributes['http.request.header.user-agent']).toBe('Mozilla')
    expect(out.attributes['http.status_code']).toBe(200)
    expect(out.attributes['url.full']).toContain('type=email')
    expect(out.links[0].attributes.kept).toBe('link-kept')
    expect(out.trace_id).toBe('a'.repeat(32))

    // an error event whose span data holds the header attribute
    const e = scrubSentryEvent({ spans: [{ data: { 'http.request.header.authorization': 'Bearer EVENT-HEADER-MARKER', 'http.request.header.accept': 'text/html' } }] } as never) as { spans: { data: Record<string, unknown> }[] }
    expect(JSON.stringify(e), 'the event still holds EVENT-HEADER-MARKER').not.toContain('EVENT-HEADER-MARKER')
    expect(e.spans[0].data['http.request.header.accept']).toBe('text/html')
  })

  it('[SEC-1112-SENTRY-USERINFO] an address keeps no userinfo in an event, a span or a log, and an e-mail address stays', () => {
    const address = 'https://user:SYNTHETIC@host/x'
    const mail = 'no account for someone@example.com'
    const e = scrubSentryEvent({ message: `failed ${address}`, request: { url: address }, extra: { note: mail }, breadcrumbs: [{ message: address, data: { to: address } }] } as never)
    expect(e).toEqual({ message: 'failed https://host/x', request: { url: 'https://host/x' }, extra: { note: mail }, breadcrumbs: [{ message: 'https://host/x', data: { to: 'https://host/x' } }] })
    const span = scrubSentrySpan({ name: `GET ${address}`, attributes: { 'url.full': address, mail } })
    expect(span).toEqual({ name: 'GET https://host/x', attributes: { 'url.full': 'https://host/x', mail } })
    const log = scrubSentryLog({ message: `fetch ${address}: ${mail}`, attributes: { url: address, mail } })
    expect(log).toEqual({ message: `fetch https://host/x: ${mail}`, attributes: { url: 'https://host/x', mail } })
    // an `@` inside the userinfo, encoded or not, and an encoded `/` beside it: the userinfo ends at the last `@` of the authority
    for (const hard of ['https://user:SYN%40THETIC@host/x', 'https://user:SYN@THETIC@host/x', 'https://user%40mail.example:SYNTHETIC@host/x', 'https://user%40mail.example:SYN%2FTHETIC@host/x', 'https%3A%2F%2Fuser%3ASYNTHETIC%40host%2Fx']) {
      expect(scrubSentryLog({ message: hard }).message, hard).toBe('https://host/x')
    }
    // the whole address encoded: with an encoded `/`, `?` or `#` in the password the userinfo is readable after one decoding, no longer after two; with a `&secret=` in the password the
    // userinfo has to go before the parameter rules, which would otherwise take its `@` away
    const nested = ['%252F', '%253F', '%2523', '%26secret%3D'].map((inner) => `https%3A%2F%2Fuser%3ASYN${inner}THETIC%40host%2Fx`)
    // and with a token beside it, which the second decoding still shows: what the first layer removed must not come back with it
    for (const layered of [...nested, `${nested[0]}%3Ftoken%3DSYNTOKEN`]) {
      const sent = JSON.stringify([
        scrubSentryEvent({ message: layered, request: { url: layered } } as never),
        scrubSentrySpan({ name: layered, attributes: { 'url.full': layered } }),
        scrubSentryLog({ message: layered, attributes: { url: layered } }),
      ])
      expect(sent, layered).not.toMatch(/SYN|THETIC/)
    }
    // Revision 1: a stray `%`, a malformed UTF-8 run, more than two layers, and more layers than are decoded (the whole text goes); a `%` with nothing behind it stays
    let nine = 'token_hash=SYNE'
    for (let i = 0; i < 9; i++) nine = encodeURIComponent(nine)
    const inputs = ['100% %26token_hash%3DSYNB', '100% https%3A%2F%2Fuser%3ASYNC%40host', '%FF%26token_hash%3DSYND', '/a?next=%252526token_hash%25253DSYNA', nine, '100% done']
    // O1112-3: a byte that is not valid UTF-8 becomes U+FFFD in the decoded layer
    expect(inputs.map((message) => scrubSentryLog({ message }).message)).toEqual(['100% &token_hash=[redacted]', '100% https://host', '\uFFFD&token_hash=[redacted]', '/a?next=&token_hash=[redacted]', '[redacted]', '100% done'])
    // O1112-4: a `;` is part of a parameter's value, so the whole value goes
    const semicolon = ['?password=ab;SECRETA', 'GET /x?token=ab;SECRETE&q=1 failed']
    expect(semicolon.map((message) => scrubSentryLog({ message }).message)).toEqual(['?password=[redacted]', 'GET /x?token=[redacted]&q=1 failed'])
    // Review 2: a protocol-relative address has no `:` before its `//`, and loses its userinfo too
    const relative = ['//user:SYNK@host/x', 'fetch failed: //user:SYNL@lero.al/api']
    expect(relative.map((message) => scrubSentryLog({ message }).message)).toEqual(['//host/x', 'fetch failed: //lero.al/api'])
  })

  // Revision 1: every credential name, in both cases, in every position, behind 0 to 9 layers of encoding and beside a text that does not decode
  it('[SEC-1112-SENTRY-PROPERTY] no generated credential leaves in an event, a span or a log', () => {
    // written here and never imported: a name that leaves the scrubber's own list has to fail
    const names = ['access_token', 'refresh_token', 'id_token', 'token', 'token_hash', 'code', 'code_verifier', 'apikey', 'api_key', 'password', 'new_password', 'secret', 'key']
    const freeText = (name: string, marker: string) => `${name}: ${marker}`
    const positions: ((name: string, marker: string) => string)[] = [
      (name, marker) => `https://lero.al/x?${name}=${marker}`,
      (name, marker) => `https://lero.al/x?a=1&${name}=${marker}`,
      (name, marker) => `https://lero.al/x?a=1;${name}=${marker}`,
      (name, marker) => `https://lero.al/x?next=${encodeURIComponent(`/y?${name}=${marker}`)}`,
      (name, marker) => `https://${name}:${marker}@lero.al/x`,
      (name, marker) => `//${name}:${marker}@lero.al/x`,
      freeText,
    ]
    const leaked: string[] = []
    let count = 0
    for (const name of names.flatMap((lower) => [lower, lower.toUpperCase()])) {
      for (const position of positions) {
        // O1112-3: `code` is not a free-text name (an error code is the report's diagnosis); as a parameter it is redacted
        if (position === freeText && name.toLowerCase() === 'code') continue
        for (let layers = 0; layers <= 9; layers++) {
          for (const beside of ['', '100% ', '%FF']) {
            const marker = `zzSYN${count++}zz`
            let text = position(name, marker)
            for (let i = 0; i < layers; i++) text = encodeURIComponent(text)
            text = beside + text
            const sent = JSON.stringify([
              scrubSentryEvent({ message: text, request: { url: text } } as never),
              scrubSentrySpan({ name: text, attributes: { 'url.full': text } }),
              scrubSentryLog({ message: text, attributes: { url: text } }),
            ])
            if (sent.includes(marker)) leaked.push(text)
          }
        }
      }
    }
    expect(count).toBe((13 * 7 - 1) * 2 * 10 * 3)
    expect(leaked[0], `${leaked.length} of ${count} inputs leak; the first: ${leaked[0]}`).toBeUndefined()
  })

  // Task 1133, O1133-1: a free-text credential loses its whole value, where its own syntax ends: a quote's closing quote, the end of the line after `:`, a space, `&` or `#` after `=`
  it('[SEC-1133-FREE-TEXT] a credential written as free text leaves no part of its value in an event, a span or a log', () => {
    const forms = [
      'Authorization: Bearer {M}',
      'authorization: Basic {M}',
      'password: "a {M}"',
      "password: 'a b {M}'",
      '{"password":"a\\" {M}"}',
      'secret: "unterminated {M}',
      'password: ab;{M}',
      'token: ab,{M}',
      'api_key: ab}{M}',
      'token: ab&{M}',
      'password: ab {M}',
      'login password=ab;{M}',
      'call with Bearer {M} failed',
    ]
    // every channel a text takes: an event's message and breadcrumb, a span's name and attribute, a log's message and attribute
    const channels = (text: string) => [
      (scrubSentryEvent({ message: text } as never) as { message: string }).message,
      scrubSentryEvent({ breadcrumbs: [{ message: text }] }).breadcrumbs[0].message,
      scrubSentrySpan({ name: text }).name,
      scrubSentrySpan({ attributes: { note: text } }).attributes.note,
      scrubSentryLog({ message: text }).message,
      scrubSentryLog({ attributes: { note: text } }).attributes.note,
    ]
    const leaked: string[] = []
    let count = 0
    for (const form of forms) {
      for (const written of [form, form.toUpperCase()]) {
        const marker = `zzSYN${count++}zz`
        const text = written.replace('{M}', marker)
        if (channels(text).some((out) => String(out).includes(marker))) leaked.push(text)
      }
    }
    expect(count).toBe(forms.length * 2)
    expect(leaked, `${leaked.length} of ${count} forms leak`).toEqual([])

    // what is not a credential stays as written, and a JSON value keeps its quotes
    const stays = ['error code: 23505', 'GET /x?token=[redacted]&q=1 failed', 'refresh failed access_token=[redacted] for a user']
    for (const text of stays) expect(channels(text), text).toEqual(Array(6).fill(text))
    expect(channels('password: zzSYNnextzz\nnext line kept'), 'the second line stays').toEqual(Array(6).fill('password: [redacted]\nnext line kept'))
    expect(channels('{"refresh_token":"zzSYNjsonzz"}')).toEqual(Array(6).fill('{"refresh_token":"[redacted]"}'))

    // an input of 200 000 characters per form: a run of backslashes, of `a`, of `"password"`, of `bearer `
    for (const form of forms) {
      for (const pad of ['\\', 'a', '"password"', 'bearer ']) {
        const marker = `zzSYN${count++}zz`
        const text = form.replace('{M}', marker) + pad.repeat(Math.ceil(200_000 / pad.length))
        expect(scrubSentryLog({ message: text }).message, form).not.toContain(marker)
      }
    }
  })

  it('a span without attributes, links or a name is returned as it is', () => {
    expect(scrubSentrySpan({})).toEqual({})
    expect(scrubSentrySpan({ attributes: {}, links: [{}] })).toEqual({ attributes: {}, links: [{}] })
  })

  it('a value under a credential key is replaced whatever its type, and an absent or null one is not invented', () => {
    const e = scrubSentryEvent({ extra: { token: 12345, password: { a: 1 }, code: ['x'], secret: null, apikey: undefined, Authorization: 'Bearer X', COOKIE: 'a=b', other: 7 } } as never) as { extra: Record<string, unknown> }
    expect(e.extra).toEqual({ token: '[redacted]', password: '[redacted]', code: '[redacted]', secret: null, apikey: undefined, Authorization: '[redacted]', COOKIE: '[redacted]', other: 7 })
  })

  it('a cyclic object and a very deep one are walked without a crash', () => {
    const cyclic: Record<string, unknown> = { a: 'b?token=CYCLE-MARKER' }
    cyclic.self = cyclic
    let deep: Record<string, unknown> = { password: 'DEEP-MARKER' }
    for (let i = 0; i < 60; i++) deep = { child: deep }
    const e = scrubSentryEvent({ extra: { cyclic, deep } } as never)
    expect(JSON.stringify((e as { extra: { cyclic: { a: string } } }).extra.cyclic.a)).toContain('token=[redacted]')
  })

  it('the data collection baseline collects no user data, cookies, bodies, database values or queue arguments', () => {
    const deny = ['forwarded', '-ip', 'remote-', 'via', '-user']
    expect(SENTRY_DATA_COLLECTION).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { deny }, response: { deny } },
      httpBodies: [],
      urlQueryParams: { deny },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
    })
  })

  // the client alone first drops an error that lies wholly in Google's One Tap script (Task 987 R1-6); everything else goes through the scrubber
  it.each([
    ['sentry.server.config.ts', /beforeSend:\s*\(event\)\s*=>\s*scrubSentryEvent\(event\)/],
    ['sentry.edge.config.ts', /beforeSend:\s*\(event\)\s*=>\s*scrubSentryEvent\(event\)/],
    ['src/instrumentation-client.ts', /beforeSend:\s*\(event\)\s*=>\s*\(isGoogleIdentityScriptError\(event\)\s*\?\s*null\s*:\s*scrubSentryEvent\(event\)\)/],
  ])('%s collects no default PII and scrubs events, spans and logs', (file, beforeSend) => {
    const text = readFileSync(join(process.cwd(), file), 'utf8').replace(/\/\/.*$/gm, '')
    // Sentry 11 removed `sendDefaultPii` and `enableLogs`: a configuration that still names one sets nothing
    expect(text).not.toMatch(/sendDefaultPii/)
    expect(text).not.toMatch(/enableLogs/)
    expect(text).toMatch(/dataCollection:\s*SENTRY_DATA_COLLECTION\b/)
    // Revision 1: spans are streamed (the default) and scrubbed by `beforeSendSpan`; `beforeSendTransaction` is deprecated ("will be removed in v12") and `traceLifecycle: 'static'` only kept it alive
    expect(text).not.toMatch(/traceLifecycle/)
    expect(text).not.toMatch(/beforeSendTransaction/)
    expect(text).toMatch(beforeSend)
    expect(text).toMatch(/beforeSendSpan:\s*\(span\)\s*=>\s*scrubSentrySpan\(span\)/)
    expect(text).toMatch(/beforeSendLog:\s*\(log\)\s*=>\s*scrubSentryLog\(log\)/)
  })
})
