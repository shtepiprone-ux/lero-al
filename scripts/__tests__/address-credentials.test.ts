// @vitest-environment node
/**
 * Task 1147 — every place that takes a credential from an address is in the browser check (scripts/check-browser-secrets.mjs)
 *
 * AC1 [SEC-1147-INVENTORY] The files of `src` that read a credential from their address equal `ADDRESS_CREDENTIAL_ENTRIES[].file`; a `redirectTo` or `emailRedirectTo` given a string or
 *     template literal that is not aimed at `/auth/callback` fails; an entry whose `flow` is no flow of the check fails.
 *
 * The test reads `src` as text (tests excluded), so a page or route added later that reads `token`, `token_hash`, `code`, an access, refresh or ID token from its address, or the
 * fragment, fails here until the check lists it and a flow opens it.
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { ADDRESS_CREDENTIAL_ENTRIES } from '../check-browser-secrets.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = path.join(REPO, 'src')

/** the four alternatives of the Cause's search, as written there */
const ADDRESS_READERS = [
  /searchParams(\.get)?\(?['"]?(token|token_hash|code|access_token|refresh_token|id_token)/,
  /location\.hash/,
  /sp\.token/,
  /searchParams: Promise<\{[^}]*(token|code)/,
]

const isTest = (file: string) => /__tests__|\.test\./.test(file)

/** every `.ts` and `.tsx` file under `dir` that is not a test, as a path from the repository root with forward slashes */
function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(entry.name) && !isTest(full)) files.push(path.relative(REPO, full).split(path.sep).join('/'))
  }
  return files
}

/** a `redirectTo` or `emailRedirectTo` that is given a string or template literal (also as the first argument of a call): the literal's text */
const REDIRECT_LITERAL = /\b(?:redirectTo|emailRedirectTo)\b\s*[:=]\s*(?:[A-Za-z_$][\w$]*\()?\s*(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g
/** the literal aims at this site's `/auth/callback`: a bare path, or after the one of the two origin expressions the source uses (`${SITE_URL}`, `${trustedAppOrigin(null)}`); no other host or expression */
const AIMED_AT_CALLBACK = /^(?:\$\{(?:SITE_URL|trustedAppOrigin\(null\))\})?\/auth\/callback(?:[?#]|$)/

const redirectLiterals = (text: string) => [...text.matchAll(REDIRECT_LITERAL)].map((match) => match[2])
const aimedAtCallback = (literal: string) => AIMED_AT_CALLBACK.test(literal)

describe('[SEC-1147-INVENTORY] the address-credential entries of the browser check', () => {
  const files = sourceFiles(SRC)

  it('the files that read a credential from their address are the files of ADDRESS_CREDENTIAL_ENTRIES', () => {
    const found = files.filter((file) => ADDRESS_READERS.some((pattern) => pattern.test(readFileSync(path.join(REPO, file), 'utf8')))).sort()
    expect(found.length, 'the search finds files at all').toBeGreaterThan(0)
    expect(ADDRESS_CREDENTIAL_ENTRIES.map((entry) => entry.file).sort()).toEqual(found)
  })

  it('every entry names its parameter and a flow, and every file of an entry exists', () => {
    for (const entry of ADDRESS_CREDENTIAL_ENTRIES) {
      expect(['code', 'token_hash', 'token', 'fragment'], entry.file).toContain(entry.param)
      expect(files, entry.file).toContain(entry.file)
    }
  })

  it('every redirectTo and emailRedirectTo given a literal in src is aimed at /auth/callback', () => {
    const literals = files.flatMap((file) => redirectLiterals(readFileSync(path.join(REPO, file), 'utf8')).map((literal) => ({ file, literal })))
    expect(literals.length, 'the search finds the redirect literals at all').toBeGreaterThan(0)
    for (const { file, literal } of literals) expect(aimedAtCallback(literal), `${file}: ${literal}`).toBe(true)
  })

  it('every entry names a flow of the check (read as text: await flow(...))', () => {
    const script = readFileSync(path.join(REPO, 'scripts', 'check-browser-secrets.mjs'), 'utf8')
    const flows = [...script.matchAll(/await flow\('([^']+)'/g)].map((match) => match[1])
    expect(flows.length, 'the check has flows').toBeGreaterThan(0)
    for (const entry of ADDRESS_CREDENTIAL_ENTRIES) expect(flows, entry.file).toContain(entry.flow)
  })

  it('the redirect-literal search sees a literal aimed elsewhere, and the readers see each kind of address read', () => {
    expect(redirectLiterals('const redirectTo = `${SITE_URL}/sq/x`')).toEqual(['${SITE_URL}/sq/x'])
    expect(aimedAtCallback('${SITE_URL}/sq/x')).toBe(false)
    expect(redirectLiterals("{ emailRedirectTo: 'https://evil.example/x' }")).toEqual(['https://evil.example/x'])
    expect(aimedAtCallback('https://evil.example/x')).toBe(false)
    expect(redirectLiterals('redirectTo: trustedRedirectUrl(`${trustedAppOrigin(null)}/auth/callback?next=/sq`)')).toEqual(['${trustedAppOrigin(null)}/auth/callback?next=/sq'])
    expect(aimedAtCallback('${SITE_URL}/auth/callback?next=/sq/auth/verified')).toBe(true)
    expect(aimedAtCallback('${trustedAppOrigin(null)}/auth/callback?next=/sq/auth/reset-password')).toBe(true)
    expect(aimedAtCallback('/auth/callback')).toBe(true)
    // another site's `/auth/callback` is no target of this site (Revision 1, R1-1)
    expect(aimedAtCallback('https://evil.example/auth/callback?next=/sq')).toBe(false)
    expect(aimedAtCallback('${process.env.EVIL}/auth/callback')).toBe(false)
    expect(redirectLiterals('emailRedirectTo: string')).toEqual([])
    for (const text of ["searchParams.get('code')", 'window.location.hash', 'sp.token', 'searchParams: Promise<{ token_hash?: string }>']) {
      expect(ADDRESS_READERS.some((pattern) => pattern.test(text)), text).toBe(true)
    }
  })
})
