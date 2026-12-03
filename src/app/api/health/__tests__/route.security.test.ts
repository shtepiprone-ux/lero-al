// @vitest-environment node
/**
 * Security (Task 1101): GET /api/health answers the uptime monitor without rendering the home page.
 * T1: the answer tells nothing about the deployment (exactly {"status":"ok"}); T2: the route does no I/O a flood could
 * exhaust; T3: no shared cache keeps a stale "up" answer (Cache-Control: no-store).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => { throw new Error('the health route must not reach Supabase') }),
}))
vi.mock('@/modules/admin/lib/settings', () => new Proxy({}, {
  get: (_target, key) => (key === 'then' ? undefined : () => { throw new Error('the health route must not read settings') }),
}))

import { GET } from '../route'

afterEach(() => { vi.unstubAllGlobals() })

describe('GET /api/health', () => {
  it('[SEC-1101-HEALTH-ANSWER] answers 200 JSON {"status":"ok"} with Cache-Control: no-store', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.text()).toBe('{"status":"ok"}')
  })

  it('[SEC-1101-HEALTH-NO-IO] takes no argument and answers the same body when Supabase, settings and fetch throw', async () => {
    const fetchMock = vi.fn(() => { throw new Error('the health route must not call fetch') })
    vi.stubGlobal('fetch', fetchMock)
    expect(GET.length).toBe(0)
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['status'])
    expect(body).toEqual({ status: 'ok' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
