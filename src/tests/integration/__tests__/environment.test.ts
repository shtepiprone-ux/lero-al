// @vitest-environment node
/**
 * Task 1188 AC1 — `loadIntegrationEnv` (`src/tests/integration/environment.ts`) accepts the local Docker Supabase stack only at
 * `http://127.0.0.1:54321` (`supabase/config.jsonc` `api.port`) under `SECURITY_TEST_TARGET=local`, and the hosted branch is unchanged.
 * T1: the local branch must never point the suites that create and delete users at another host, port, scheme or credential.
 * The three variables come from the process environment; the working directory is an empty temporary folder, so no `.env.local` is read.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadIntegrationEnv } from '../environment'

const NAMES = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SECURITY_TEST_TARGET', 'SECURITY_TEST_PROJECT_REF'] as const
const PLANTED_PASSWORD = 'plantedPw1188'
const HOSTED_REF = 'abcdefghijklmnopqrst'

let saved: Record<string, string | undefined>
let folder: string

function target(name: string, url: string, ref?: string): void {
  process.env.SECURITY_TEST_TARGET = name
  process.env.NEXT_PUBLIC_SUPABASE_URL = url
  if (ref === undefined) delete process.env.SECURITY_TEST_PROJECT_REF
  else process.env.SECURITY_TEST_PROJECT_REF = ref
}

beforeEach(() => {
  saved = Object.fromEntries(NAMES.map(name => [name, process.env[name]]))
  folder = mkdtempSync(join(tmpdir(), 'task1188-env-'))
  vi.spyOn(process, 'cwd').mockReturnValue(folder)
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service'
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name]
    else process.env[name] = saved[name]
  }
  rmSync(folder, { recursive: true, force: true })
})

describe('Task 1188 AC1: SECURITY_TEST_TARGET=local', () => {
  it('[1188-LOCAL-ACCEPT] accepts http://127.0.0.1:54321 with the project ref "local"', () => {
    target('local', 'http://127.0.0.1:54321')
    expect(loadIntegrationEnv()).toEqual({
      url: 'http://127.0.0.1:54321',
      anonKey: 'synthetic-anon',
      serviceKey: 'synthetic-service',
      projectRef: 'local',
    })
  })

  it.each([
    ['https://127.0.0.1:54321', 'another scheme'],
    ['http://localhost:54321', 'another host name'],
    ['http://127.0.0.1:54322', 'another port'],
    [`http://a:${PLANTED_PASSWORD}@127.0.0.1:54321`, 'a credential in the URL'],
    ['http://127.0.0.1:54321/x', 'a path'],
    [`https://${HOSTED_REF}.supabase.co`, 'a hosted project'],
  ])('[SEC-1188-LOCAL-ONLY] refuses %s (%s), without the URL in the message', (url) => {
    target('local', url, HOSTED_REF)
    let message = ''
    try { loadIntegrationEnv() } catch (error) { message = (error as Error).message }
    expect(message).toMatch(/SECURITY_TEST_TARGET=local accepts only the local Supabase stack at http:\/\/127\.0\.0\.1:54321/)
    expect(message).not.toContain(PLANTED_PASSWORD)
  })
})

describe('Task 1188 AC1: the hosted branch is unchanged', () => {
  it('[1188-HOSTED-REF] still refuses a ref that is not the configured project', () => {
    target('development', `https://${HOSTED_REF}.supabase.co`, 'zzzzzzzzzzzzzzzzzzzz')
    expect(() => loadIntegrationEnv()).toThrow(/Refusing to run: set SECURITY_TEST_PROJECT_REF/)
  })

  it('[1188-HOSTED-ACCEPT] still accepts the declared hosted project', () => {
    target('development', `https://${HOSTED_REF}.supabase.co`, HOSTED_REF)
    expect(loadIntegrationEnv().projectRef).toBe(HOSTED_REF)
  })

  it('[1188-HOSTED-NOT-LOCAL] the development target still refuses the local URL', () => {
    target('development', 'http://127.0.0.1:54321', 'local')
    expect(() => loadIntegrationEnv()).toThrow(/not a hosted \*\.supabase\.co project/)
  })
})
