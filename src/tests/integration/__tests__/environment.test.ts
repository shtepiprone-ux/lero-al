// @vitest-environment node
/**
 * Task 1229 Revision 2 — `loadIntegrationEnv()` (`src/tests/integration/environment.ts`) takes its three values from one source.
 *
 * Before: each name came from the process environment or, when missing there, from `.env.local`, whose project serves production. A run that named `lero-al-ci`'s
 * URL and forgot one key sent production's key to `lero-al-ci`, and the ref check read only the URL.
 *  - AC6 `[SEC-1229-ENV-MIX]`: one or two of the three names set in the environment → the suite refuses to start, naming the names and no value; all three set → the
 *    environment's values only; none set → the file's values, as on `main`; none set and no file → the "missing" error.
 *
 * The real `.env.local` is never read: the working folder is a temporary one that holds a decoy file with made-up values (checklist A12.2), the names are set with
 * `vi.stubEnv` and put back with `vi.unstubAllEnvs`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadIntegrationEnv } from '../environment'

const NAMES = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const
type Name = (typeof NAMES)[number]

const FILE_VALUES: Record<Name, string> = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://decoyfile.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'decoy-file-anon-0001',
  SUPABASE_SERVICE_ROLE_KEY: 'decoy-file-service-0002',
}
const ENV_VALUES: Record<Name, string> = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://decoyenv.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'decoy-env-anon-0003',
  SUPABASE_SERVICE_ROLE_KEY: 'decoy-env-service-0004',
}
const ALL_SIX_VALUES = [...Object.values(FILE_VALUES), ...Object.values(ENV_VALUES)]

// The six ways to set one or two of the three names.
const MIXED: Name[][] = [
  [NAMES[0]],
  [NAMES[1]],
  [NAMES[2]],
  [NAMES[0], NAMES[1]],
  [NAMES[0], NAMES[2]],
  [NAMES[1], NAMES[2]],
]

let withFile: string
let withoutFile: string

beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), 'task1229-env-'))
  withFile = join(root, 'with-file')
  withoutFile = join(root, 'without-file')
  mkdirSync(withFile)
  mkdirSync(withoutFile)
  writeFileSync(join(withFile, '.env.local'), NAMES.map(name => `${name}=${FILE_VALUES[name]}`).join('\n') + '\n')
})

afterAll(() => {
  rmSync(join(withFile, '..'), { recursive: true, force: true })
})

beforeEach(() => {
  // Nothing of the real environment reaches a case: the three names are empty (the suite reads an empty name as not set) and the declarations are set per case.
  for (const name of NAMES) vi.stubEnv(name, '')
  vi.stubEnv('SECURITY_TEST_TARGET', 'development')
  vi.stubEnv('SECURITY_TEST_PROJECT_REF', undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function setCwd(folder: string): void {
  vi.spyOn(process, 'cwd').mockReturnValue(folder)
}

describe('[SEC-1229-ENV-MIX] loadIntegrationEnv takes the three values from one source', () => {
  it('isolation: with no name in the environment it reads the decoy file of the temporary folder, never the real .env.local', () => {
    setCwd(withFile)
    vi.stubEnv('SECURITY_TEST_PROJECT_REF', 'decoyfile')
    const env = loadIntegrationEnv()
    expect(env).toEqual({
      url: FILE_VALUES.NEXT_PUBLIC_SUPABASE_URL,
      anonKey: FILE_VALUES.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      serviceKey: FILE_VALUES.SUPABASE_SERVICE_ROLE_KEY,
      projectRef: 'decoyfile',
    })
  })

  it.each(MIXED.map(set => [set.join(' + '), set] as const))('refuses to start when only %s is set in the environment, and prints no value', (_label, set) => {
    setCwd(withFile)
    for (const name of set) vi.stubEnv(name, ENV_VALUES[name])
    const others = NAMES.filter(name => !set.includes(name))

    let message = ''
    try {
      loadIntegrationEnv()
    } catch (error) {
      message = (error as Error).message
    }

    expect(message).toContain('Integration suite cannot start')
    expect(message).toContain(`${set.join(', ')} are set in the environment and ${others.join(', ')} are not`)
    for (const value of ALL_SIX_VALUES) expect(message).not.toContain(value)
  })

  it('takes all three values from the environment when all three are set, none from the file', () => {
    setCwd(withFile)
    for (const name of NAMES) vi.stubEnv(name, ENV_VALUES[name])
    vi.stubEnv('SECURITY_TEST_PROJECT_REF', 'decoyenv')
    expect(loadIntegrationEnv()).toEqual({
      url: ENV_VALUES.NEXT_PUBLIC_SUPABASE_URL,
      anonKey: ENV_VALUES.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      serviceKey: ENV_VALUES.SUPABASE_SERVICE_ROLE_KEY,
      projectRef: 'decoyenv',
    })
  })

  it('takes the file when none is set: the three values of the decoy file', () => {
    setCwd(withFile)
    vi.stubEnv('SECURITY_TEST_PROJECT_REF', 'decoyfile')
    const env = loadIntegrationEnv()
    expect(env.url).toBe(FILE_VALUES.NEXT_PUBLIC_SUPABASE_URL)
    expect(env.anonKey).toBe(FILE_VALUES.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    expect(env.serviceKey).toBe(FILE_VALUES.SUPABASE_SERVICE_ROLE_KEY)
  })

  it('empty input: no name in the environment and no file gives the "missing" error of main, naming the three names', () => {
    setCwd(withoutFile)
    expect(() => loadIntegrationEnv()).toThrow(`Integration suite cannot start: missing ${NAMES.join(', ')} (names only; values are never printed).`)
  })
})
