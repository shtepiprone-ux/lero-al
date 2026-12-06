/**
 * The search for a synthetic secret in recorded text (Task 1126), moved out of `outboundCapture.ts` by Task 1129: that module imports `vitest`, and the browser check
 * `scripts/check-browser-secrets.mjs` runs under plain Node. `outboundCapture.ts` re-exports both functions.
 */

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
