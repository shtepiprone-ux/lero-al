/**
 * Task 1189 AC3 (threats T1, T2): the proxy reads the site's default locale as `anon`, through `public.site_default_locale()`,
 * with only the `apikey` header (https://supabase.com/docs/guides/api/api-keys: "Send publishable and secret keys on the
 * `apikey` header, not on `Authorization: Bearer`."). The function answers the stored value, and `anon` is still refused a
 * direct read of `site_settings`, whose grants the task does not change.
 *  - SEC-1189-LOCALE-ALLOW: `GET rpc/site_default_locale` with the public key on `apikey` answers 200 and the stored value (a string, or null where none is stored);
 *  - SEC-1189-SETTINGS-DENY: `GET site_settings` with the same key is refused with 42501 (no SELECT grant for `anon`).
 * Reads only; no row is written. Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/tests/integration/siteDefaultLocale.integration.test.ts
 */
import { createClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadIntegrationEnv, type IntegrationEnv } from '@/tests/integration/environment'

let env: IntegrationEnv

beforeAll(() => {
  env = loadIntegrationEnv()
})

/** one GET of the Data API with one key on `apikey` and no other header, as the proxy sends it */
async function get(path: string, key: string) {
  const response = await fetch(`${env.url}/rest/v1/${path}`, { headers: { apikey: key }, cache: 'no-store' })
  return { status: response.status, body: (await response.json()) as unknown }
}

describe('public.site_default_locale() (Task 1189 AC3)', () => {
  it('[SEC-1189-LOCALE-ALLOW] anon gets the stored default_locale through the function, with the apikey header only', async () => {
    // the stored value, read by the client the other suites use on the service key: it sends either key form as Supabase expects ("Pass the secret key to
    // `createClient` only in code that never reaches a user's device", the same page), so this read holds on the legacy key and on the new secret key alike
    const admin = createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const stored = await admin.from('site_settings').select('value').eq('key', 'default_locale').maybeSingle()
    expect(stored.error, 'the stored row is read').toBeNull()
    const expected = (stored.data as { value: string } | null)?.value ?? null

    const answer = await get('rpc/site_default_locale', env.anonKey)
    expect(answer.status).toBe(200)
    expect(answer.body === null || typeof answer.body === 'string', 'a string or null').toBe(true)
    expect(answer.body).toBe(expected)
  })

  it('[SEC-1189-SETTINGS-DENY] anon is still refused a direct read of site_settings', async () => {
    const answer = await get('site_settings?key=eq.default_locale&select=value', env.anonKey)
    expect(answer.status).toBe(401)
    expect((answer.body as { code?: string }).code).toBe('42501')
  })
})
