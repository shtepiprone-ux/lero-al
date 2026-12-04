/**
 * Task 927 Amendment 11 (R56): Vercel's Analytics and Speed Insights run on every page of the root layout, the Google callback page included, where the ID token sits in the address
 * fragment until that page removes it. The real `withoutAuthCallback` is the `beforeSend` of both scripts.
 * What it protects: no event leaves for an `/auth` page, and no event carries a fragment (the ID token, or anything else after a `#`); every other field of an event stays as it was.
 */
import { expect, it } from 'vitest'
import { withoutAuthCallback } from '../beforeSend'

it('[SEC-927-FE-ANALYTICS-DROP] analytics drop every /auth event and strip the fragment from every other', () => {
  const callback = 'http://localhost:3000/auth/google/callback#id_token=zz.synthetic.idtoken&state=s1'
  const productionCallback = 'https://lero.al/auth/google/callback#id_token=zz.synthetic.idtoken&state=s1'

  // the callback page's events are dropped, for both scripts' event types
  expect(withoutAuthCallback({ type: 'pageview', url: callback })).toBeNull()
  expect(withoutAuthCallback({ type: 'event', url: productionCallback })).toBeNull()
  expect(withoutAuthCallback({ type: 'vital', url: callback, route: '/auth/google/callback' })).toBeNull()

  // another page's event keeps everything but the fragment
  const listing = { type: 'pageview', url: 'https://lero.al/en/listings?x=1#top' }
  const stripped = withoutAuthCallback(listing)
  expect(stripped).toEqual({ type: 'pageview', url: 'https://lero.al/en/listings?x=1' })
  expect(withoutAuthCallback({ type: 'vital', url: 'https://lero.al/en/listings#top', route: '/[locale]/listings' })).toEqual({ type: 'vital', url: 'https://lero.al/en/listings', route: '/[locale]/listings' })
  expect(listing.url, 'the event it was given is not changed').toBe('https://lero.al/en/listings?x=1#top')

  // an address without a fragment, and one that cannot be parsed, are returned unchanged
  const plain = { type: 'pageview', url: 'https://lero.al/en' }
  expect(withoutAuthCallback(plain)).toBe(plain)
  const unreadable = { type: 'pageview', url: 'not a url #zz.synthetic.idtoken' }
  expect(withoutAuthCallback(unreadable)).toBe(unreadable)

  // a path that only looks like /auth is not one
  expect(withoutAuthCallback({ type: 'pageview', url: 'https://lero.al/en/authors' })).toEqual({ type: 'pageview', url: 'https://lero.al/en/authors' })

  // no returned event carries the token
  const returned = [stripped, withoutAuthCallback({ type: 'pageview', url: 'https://lero.al/en/x#id_token=zz.synthetic.idtoken' })]
  expect(JSON.stringify(returned)).not.toContain('zz.synthetic.idtoken')
})

it('[SEC-1112-ANALYTICS-REDACT] [SEC-1112-ANALYTICS-USERINFO] analytics keep the page and send no credential query value and no userinfo', () => {
  const recovery = 'https://lero.al/uk/auth/reset-password?token_hash=zz.synthetic.recovery&type=recovery'
  const confirm = 'https://lero.al/sq/auth/confirm-email?token=zz.synthetic.confirm'
  const anyCase = 'https://lero.al/en/auth/reset-password?Token_Hash=zz.synthetic.recovery&type=recovery#top'

  // Revision 1: a credential inside another parameter's encoded value, or after a `;`
  const hidden = ['https://lero.al/uk/auth/login?next=%2Fuk%2Fauth%2Freset-password%3Ftoken_hash%3DSYNF', 'https://lero.al/uk/x?a=1;token=SYNG']
  expect(hidden.map((url) => withoutAuthCallback({ type: 'pageview', url })?.url).filter((url) => /SYN[FG]/.test(url ?? ''))).toEqual([])
  // O1112-4: a `;` is part of a parameter's value, so the whole value goes
  expect(withoutAuthCallback({ type: 'pageview', url: 'https://lero.al/uk/x?password=ab;SECRETA' })).toEqual({ type: 'pageview', url: 'https://lero.al/uk/x?password=[redacted]' })

  // [SEC-1112-ANALYTICS-REDACT] the page and `type=recovery` stay, the token does not, for a pageview and for a vital
  for (const type of ['pageview', 'vital']) {
    const given = { type, url: recovery }
    expect(withoutAuthCallback(given)).toEqual({ type, url: 'https://lero.al/uk/auth/reset-password?token_hash=[redacted]&type=recovery' })
    expect(given.url, 'the event it was given is not changed').toBe(recovery)
    expect(withoutAuthCallback({ type, url: confirm })).toEqual({ type, url: 'https://lero.al/sq/auth/confirm-email?token=[redacted]' })
    expect(withoutAuthCallback({ type, url: anyCase })).toEqual({ type, url: 'https://lero.al/en/auth/reset-password?Token_Hash=[redacted]&type=recovery' })
  }
  const clean = { type: 'pageview', url: 'https://lero.al/uk/auth/reset-password?type=recovery' }
  expect(withoutAuthCallback(clean)).toBe(clean)

  // [SEC-1112-ANALYTICS-USERINFO]
  expect(withoutAuthCallback({ type: 'pageview', url: 'https://user:secret@lero.al/en/listings?x=1' })).toEqual({ type: 'pageview', url: 'https://lero.al/en/listings?x=1' })
})

// Revision 1: every credential name, in both cases, in every position of an address
it('[SEC-1112-ANALYTICS-PROPERTY] no generated credential leaves in an analytics address', () => {
  // written here and never imported: a name that leaves the scrubber's own list has to fail
  const names = ['access_token', 'refresh_token', 'id_token', 'token', 'token_hash', 'code', 'code_verifier', 'apikey', 'api_key', 'password', 'new_password', 'secret', 'key']
  const nested = (layers: number) => (name: string, marker: string) => {
    let value = `/uk/y?${name}=${marker}`
    for (let i = 0; i < layers; i++) value = encodeURIComponent(value)
    return `https://lero.al/uk/x?next=${value}`
  }
  const positions: ((name: string, marker: string) => string)[] = [
    (name, marker) => `https://lero.al/uk/x?${name}=${marker}`,
    (name, marker) => `https://lero.al/uk/x?a=1&${name}=${marker}`,
    (name, marker) => `https://lero.al/uk/x?a=1;${name}=${marker}`,
    nested(1),
    nested(2),
    nested(3),
    (name, marker) => `https://${name}:${marker}@lero.al/uk/x`,
  ]
  const leaked: string[] = []
  let count = 0
  for (const name of names.flatMap((lower) => [lower, lower.toUpperCase()])) {
    for (const position of positions) {
      const marker = `zzSYN${count++}zz`
      const url = position(name, marker)
      const sent = withoutAuthCallback({ type: 'pageview', url })
      expect(sent, url).not.toBeNull()
      if (sent?.url.includes(marker)) leaked.push(url)
    }
  }
  expect(count).toBe(13 * 2 * 7)
  expect(leaked[0], `${leaked.length} of ${count} inputs leak; the first: ${leaked[0]}`).toBeUndefined()
})
