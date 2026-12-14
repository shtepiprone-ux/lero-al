import type { NextRequest } from 'next/server'

/**
 * Whether a form post comes from a page of this site (login CSRF: a form of another site may not spend a token of its own on a person's browser).
 * Sec-Fetch-Site is the primary signal, and the Origin header its fallback for a browser that sends no Fetch Metadata (OWASP CSRF Prevention Cheat Sheet,
 * "Fetch Metadata headers": "Sec-Fetch-Site — the primary signal for CSRF protection", "Allow same-origin"; same-site, cross-site and none are refused).
 * The token pages send no Referer (`Referrer-Policy: no-referrer`, src/lib/security/headers.ts), so their form carries `Origin: null` (Fetch Standard, "Origin
 * header": for "no-referrer", "Set serializedOrigin to `null`"); the literal null is never taken as this site (the cheat sheet: "do not allowlist the literal
 * null value").
 */
export function isSameOriginForm(request: NextRequest, origin: string): boolean {
  const site = request.headers.get('sec-fetch-site')
  if (site !== null) return site === 'same-origin'
  return request.headers.get('origin') === origin
}
