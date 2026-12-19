// @vitest-environment node
/**
 * Task 994 (AC3): POST /api/cabinet/companies — an agent adds a company (name, logo, city) and is linked to it at once.
 *  - SEC-994-COMPANY-ALLOW: an agent with a confirmed e-mail adds a company: a unique name is Active, a similar one Pending, the agent is linked, one notification says which;
 *  - SEC-994-COMPANY-DENY: a private person, staff, an unconfirmed e-mail, a signed-out caller and an agent over the limit are refused before anything is uploaded or written.
 * The route is called directly, as the browser can call it: the page's hidden button proves nothing.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

let db = createFakeDb()
let currentUser: { id: string; email_confirmed_at: string | null } | null = null
/** the answer the next insert into `companies` gets instead of a stored row */
let insertFailure: { code: string; message: string } | null = null
/** rows another request adds just after this insert (a concurrent burst) */
let concurrentRows: Record<string, unknown>[] = []

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => currentUser }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain = db.from(table) as unknown as Record<string, (...args: unknown[]) => unknown>
      if (table === 'companies') {
        const insert = chain.insert
        chain.insert = (values: unknown) => {
          if (insertFailure) return Promise.resolve({ data: null, error: insertFailure })
          const answer = insert(values)
          for (const row of concurrentRows) db.tables.companies.push({ ...row })
          return answer
        }
      }
      return chain
    },
  }),
}))

const uploads: { mime: string; folder: string }[] = []
let uploadDims = { width: 100, height: 100 }
let uploadFails = false
vi.mock('@/lib/cloudinaryUpload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/cloudinaryUpload')>()),
  uploadToCloudinary: vi.fn(async (_bytes: ArrayBuffer, mime: string, folder: string) => {
    if (uploadFails) throw new Error('cloud down')
    uploads.push({ mime, folder })
    return { url: `https://res.cloudinary.com/die7okukn/image/upload/v1/${folder}.png`, publicId: folder, ...uploadDims }
  }),
}))
const released: { publicId: string; reason: string }[] = []
vi.mock('@/lib/cloudinaryDelete', () => ({ deleteAsset: vi.fn(async (publicId: string, opts: { reason: string }) => { released.push({ publicId, reason: opts.reason }) }) }))
const notifications: Record<string, unknown>[] = []
vi.mock('@/modules/notifications/lib/createNotification', () => ({ createNotification: vi.fn(async (n: Record<string, unknown>) => { notifications.push(n) }) }))

import { POST } from '../route'

const pngOf = (width: number, height: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, width >> 8, width & 255, 0, 0, height >> 8, height & 255])
const PNG = pngOf(100, 100)
const HOUR = 60 * 60 * 1000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

const GOOD = { name: 'Nova Homes', locationId: '5' }

interface Parts {
  name?: string | null
  locationId?: string | null
  file?: Blob | null
  type?: string
  contentLength?: string | null
  /** form fields the route never reads (Task 994 Revision 1, R1-1: a company phone sent anyway) */
  extra?: Record<string, string>
}

/** the request a browser sends: a multipart body, with the length header a real server request always carries */
async function request(parts: Parts = {}) {
  const fd = new FormData()
  const p = { ...GOOD, ...parts }
  if (p.name !== null) fd.append('name', p.name)
  if (p.locationId !== null) fd.append('locationId', p.locationId)
  for (const [key, value] of Object.entries(parts.extra ?? {})) fd.append(key, value)
  const file = parts.file === undefined ? new Blob([PNG], { type: 'image/png' }) : parts.file
  if (file) fd.append('logo', new File([file], 'logo.png', { type: parts.type ?? file.type }))
  const wire = new Response(fd)
  const body = await wire.arrayBuffer()
  const headers: Record<string, string> = { 'content-type': wire.headers.get('content-type')! }
  if (parts.contentLength !== null) headers['content-length'] = parts.contentLength ?? String(body.byteLength)
  return new NextRequest('http://localhost/api/cabinet/companies', { method: 'POST', body, headers })
}
const call = async (parts: Parts = {}) => {
  const res = await POST(await request(parts))
  return { status: res.status, body: await res.json() as Record<string, unknown> }
}

function seed(person: Record<string, unknown> = {}, companies: Record<string, unknown>[] = []) {
  db = createFakeDb({
    users: [{ id: 'agent-1', role: 'agent', user_type: 'agent', status: 'active', suspended_until: null, deleted_at: null, company_id: null, ...person }],
    locations: [{ id: 5, type: 'city' }, { id: 6, type: 'village' }, { id: 7, type: 'region' }, { id: 8, type: 'district' }],
    companies,
  })
}
const confirmed = { id: 'agent-1', email_confirmed_at: '2026-12-01T00:00:00Z' }
const companyInserts = () => db.log.filter((l) => l.table === 'companies' && l.op === 'insert')
const companyWrites = () => db.log.filter((l) => l.table === 'companies' && l.op !== 'select')
const nothingHappened = () => {
  expect(uploads).toEqual([])
  expect(companyWrites()).toEqual([])
  expect(db.log.filter((l) => l.table === 'users' && l.op !== 'select')).toEqual([])
  expect(notifications).toEqual([])
}

beforeEach(() => {
  seed()
  currentUser = confirmed
  insertFailure = null
  concurrentRows = []
  uploads.length = 0
  released.length = 0
  notifications.length = 0
  uploadDims = { width: 100, height: 100 }
  uploadFails = false
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('[SEC-994-COMPANY-ALLOW] an agent adds a company', () => {
  it('a unique name is Active at once; the row is built from named fields, the agent is linked and gets the Active notification', async () => {
    seed({}, [{ id: 'c-old', name: 'Other Agency', status: 'verified', created_by: null }])
    const { status, body } = await call()
    expect(status).toBe(200)
    expect(body.status).toBe('active')
    const id = body.id as string
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(uploads).toEqual([{ mime: 'image/png', folder: `companies/${id}` }])
    const row = db.tables.companies.find((c) => c.id === id)!
    expect(row).toMatchObject({ name: 'Nova Homes', location_id: 5, created_by: 'agent-1', status: 'active' })
    expect(row.logo_url).toContain(`companies/${id}`)
    expect(Object.keys(companyInserts()[0].values as object).sort()).toEqual(['created_by', 'id', 'location_id', 'logo_url', 'name', 'status'])
    expect(db.tables.users[0].company_id).toBe(id)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({ userId: 'agent-1', type: 'company_status', templateId: 'company_added_active', templateParams: { companyName: 'Nova Homes' }, link: '/cabinet' })
  })

  it.each([
    ['a valid phone', '+355691234567'],
    ['a phone that is a link', 'javascript:alert(1)'],
    ['an empty phone', ''],
  ])('%s sent in the form is never read: the insert holds no phone key (Revision 1, R1-1)', async (_label, phone) => {
    const { status, body } = await call({ extra: { phone } })
    expect(status).toBe(200)
    const values = companyInserts()[0].values as Record<string, unknown>
    expect(Object.keys(values)).not.toContain('phone')
    expect(Object.keys(db.tables.companies.find((c) => c.id === body.id)!)).not.toContain('phone')
  })

  it.each([
    ['a longer name that starts with an existing one', 'Nova Homes Inc.', 'Nova Homes'],
    ['a shorter name that starts an existing one', 'Nova', 'Nova Homes Inc.'],
    ['the same words with other case and marks', 'NOVA-homes', 'Nova Homes'],
  ])('%s is Pending, whatever the status of the company it resembles, and the agent is told so', async (_label, name, existing) => {
    seed({}, [{ id: 'c-old', name: existing, status: 'archived', created_by: null }])
    const { status, body } = await call({ name })
    expect(status).toBe(200)
    expect(body.status).toBe('pending')
    expect(db.tables.companies.find((c) => c.id === body.id)).toMatchObject({ status: 'pending', created_by: 'agent-1' })
    expect(db.tables.users[0].company_id).toBe(body.id)
    expect(notifications[0]).toMatchObject({ templateId: 'company_added_pending', type: 'company_status' })
  })

  it('the similarity read pages through the whole table, so a similar name past the first page is found', async () => {
    seed({}, [
      ...Array.from({ length: 1000 }, (_, i) => ({ id: `c-${i}`, name: `Filler ${i}`, status: 'active', created_by: null })),
      { id: 'c-last', name: 'Nova Homes Group', status: 'suspended', created_by: null },
    ])
    expect((await call()).body.status).toBe('pending')
  })

  it('a village is a city too, and the name is stored trimmed', async () => {
    const { status } = await call({ name: '  Nova Homes  ', locationId: '6' })
    expect(status).toBe(200)
    expect(db.tables.companies[0]).toMatchObject({ name: 'Nova Homes', location_id: 6 })
  })

  it('companies the agent added more than 24 hours ago do not count against the limit', async () => {
    seed({}, [1, 2, 3, 4].map((n) => ({ id: `c-${n}`, name: `Old ${n}`, status: 'active', created_by: 'agent-1', created_at: ago(25 * HOUR) })))
    expect((await call()).status).toBe(200)
  })
})

describe('[SEC-994-COMPANY-DENY] who may add a company', () => {
  it.each([
    ['a private person', { role: 'user', user_type: 'private' }],
    ['a developer', { role: 'user', user_type: 'developer' }],
    ['a moderator', { role: 'moderator', user_type: 'private' }],
    ['an administrator', { role: 'admin', user_type: 'private' }],
    ['a blocked agent', { status: 'blocked' }],
  ])('%s gets 403 and nothing is uploaded or written', async (_label, person) => {
    seed(person)
    const { status } = await call()
    expect([401, 403]).toContain(status)
    nothingHappened()
  })

  it('an agent whose e-mail is not confirmed gets 403', async () => {
    currentUser = { id: 'agent-1', email_confirmed_at: null }
    expect((await call()).status).toBe(403)
    nothingHappened()
  })

  it('a signed-out caller gets 401 before the body is read', async () => {
    currentUser = null
    const req = await request()
    const read = vi.spyOn(req, 'formData')
    expect((await POST(req)).status).toBe(401)
    expect(read).not.toHaveBeenCalled()
    nothingHappened()
  })

  it('a failed read of the account answers 503 and writes nothing', async () => {
    const failing = db.from
    db.from = ((table: string) => {
      if (table === 'users') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'down' } }) }) }) }
      return failing(table)
    }) as never
    expect((await call()).status).toBe(503)
    nothingHappened()
  })

  it('the 4th company within 24 hours is refused with rate_limited before anything is uploaded', async () => {
    seed({}, [1, 2, 3].map((n) => ({ id: `c-${n}`, name: `Mine ${n}`, status: 'active', created_by: 'agent-1', created_at: ago(2 * HOUR) })))
    const { status, body } = await call()
    expect(status).toBe(429)
    expect(body.error).toBe('rate_limited')
    expect(uploads).toEqual([])
    expect(companyWrites()).toEqual([])
  })

  it('the count is taken again after the insert: a burst that got past the first count is removed, row and logo, and answered rate_limited', async () => {
    seed({}, [{ id: 'c-1', name: 'Mine 1', status: 'active', created_by: 'agent-1', created_at: ago(HOUR) }])
    concurrentRows = [2, 3].map((n) => ({ id: `burst-${n}`, name: `Burst ${n}`, status: 'active', created_by: 'agent-1', created_at: ago(1000) }))
    const { status, body } = await call()
    expect(status).toBe(429)
    expect(body.error).toBe('rate_limited')
    expect(uploads).toHaveLength(1)
    expect(db.tables.companies.map((c) => c.id)).not.toContain(companyInserts()[0] && (companyInserts()[0].values as { id: string }).id)
    expect(released).toEqual([{ publicId: uploads[0].folder, reason: 'company_logo_rolled_back' }])
    expect(db.tables.users[0].company_id).toBeNull()
    expect(notifications).toEqual([])
  })

  it('a body over 3 MB is answered 413 and the body is never read', async () => {
    const req = await request({ contentLength: String(3 * 1024 * 1024 + 1) })
    const read = vi.spyOn(req, 'formData')
    expect((await POST(req)).status).toBe(413)
    expect(read).not.toHaveBeenCalled()
    nothingHappened()
  })

  it.each([[null], ['abc'], ['-5']])('a request whose length is %j is refused 411 before the body is read', async (length) => {
    const req = await request({ contentLength: length })
    const read = vi.spyOn(req, 'formData')
    expect((await POST(req)).status).toBe(411)
    expect(read).not.toHaveBeenCalled()
    nothingHappened()
  })
})

describe('each missing or bad field answers its own code, and nothing is uploaded or written', () => {
  it.each([
    ['no name', { name: null }, 'name_too_short'],
    ['a one-letter name', { name: 'A' }, 'name_too_short'],
    ['a blank name', { name: '    ' }, 'name_too_short'],
    ['a 121-letter name', { name: 'a'.repeat(121) }, 'name_too_long'],
    ['no city', { locationId: null }, 'invalid_location'],
    ['a city that is no number', { locationId: 'tirana' }, 'invalid_location'],
    ['a city with a sign', { locationId: '-5' }, 'invalid_location'],
    ['a city number with ten digits', { locationId: '1234567890' }, 'invalid_location'],
    ['a city that does not exist', { locationId: '999' }, 'invalid_location'],
    ['a region', { locationId: '7' }, 'invalid_location'],
    ['a district', { locationId: '8' }, 'invalid_location'],
    ['no logo', { file: null }, 'no_file'],
    ['a logo declared as GIF', { file: new Blob([PNG], { type: 'image/gif' }) }, 'invalid_type'],
    ['an SVG logo', { file: new Blob(['<svg onload=alert(1)>'], { type: 'image/svg+xml' }) }, 'invalid_type'],
    ['a script declared as PNG', { file: new Blob(['<script>alert(1)</script>'], { type: 'image/png' }) }, 'invalid_type'],
    ['a PNG declared as JPEG', { file: new Blob([PNG], { type: 'image/jpeg' }) }, 'invalid_type'],
    ['an empty logo', { file: new Blob([], { type: 'image/png' }) }, 'file_empty'],
    ['a logo over 2 MB', { file: new Blob([PNG, new Uint8Array(2 * 1024 * 1024)], { type: 'image/png' }) }, 'file_too_large'],
    ['a logo wider than 256', { file: new Blob([pngOf(257, 100)], { type: 'image/png' }) }, 'invalid_dimensions'],
    ['a logo taller than 256', { file: new Blob([pngOf(100, 300)], { type: 'image/png' }) }, 'invalid_dimensions'],
  ])('%s -> %s', async (_label, parts, code) => {
    const { status, body } = await call(parts as Parts)
    expect(status).toBe(400)
    expect(body.error).toBe(code)
    nothingHappened()
  })

  it('a logo of exactly 256 x 256 is accepted', async () => {
    expect((await call({ file: new Blob([pngOf(256, 256)], { type: 'image/png' }) })).status).toBe(200)
  })
})

describe('a failure after the upload leaves no company and no logo', () => {
  it('a failed insert deletes the logo and answers 500', async () => {
    insertFailure = { code: 'XX000', message: 'boom' }
    const { status, body } = await call()
    expect(status).toBe(500)
    expect(body.error).toBe('save_failed')
    expect(released).toEqual([{ publicId: uploads[0].folder, reason: 'company_logo_rolled_back' }])
    expect(db.tables.companies).toEqual([])
    expect(db.tables.users[0].company_id).toBeNull()
    expect(notifications).toEqual([])
  })

  it('a taken name (23505) deletes the logo and answers name_taken', async () => {
    insertFailure = { code: '23505', message: 'duplicate key' }
    const { status, body } = await call()
    expect(status).toBe(409)
    expect(body.error).toBe('name_taken')
    expect(released).toHaveLength(1)
    expect(db.tables.companies).toEqual([])
  })

  it('a logo that is larger than its header said (the cloud reports 400 x 400) is deleted and refused', async () => {
    uploadDims = { width: 400, height: 400 }
    const { status, body } = await call()
    expect(status).toBe(400)
    expect(body.error).toBe('invalid_dimensions')
    expect(released).toHaveLength(1)
    expect(companyWrites()).toEqual([])
  })

  it('a failed upload answers 500 upload_failed and writes nothing', async () => {
    uploadFails = true
    const { status, body } = await call()
    expect(status).toBe(500)
    expect(body.error).toBe('upload_failed')
    expect(companyWrites()).toEqual([])
    expect(released).toEqual([])
  })

  it('a failed link of the agent removes the company and its logo too', async () => {
    const real = db.from
    db.from = ((table: string) => {
      const chain = real(table) as unknown as Record<string, (...args: unknown[]) => unknown>
      if (table === 'users') {
        const update = chain.update
        chain.update = () => { update({}); return { eq: () => ({ eq: () => Promise.resolve({ data: null, error: { message: 'boom', code: 'XX000' } }) }) } }
      }
      return chain
    }) as never
    const { status, body } = await call()
    expect(status).toBe(500)
    expect(body.error).toBe('save_failed')
    expect(db.tables.companies).toEqual([])
    expect(released).toHaveLength(1)
    expect(notifications).toEqual([])
  })

  it('a failed read of the company names answers 503 and uploads nothing', async () => {
    const real = db.from
    db.from = ((table: string) => {
      if (table === 'companies') {
        const chain = real(table) as unknown as Record<string, (...args: unknown[]) => unknown>
        const select = chain.select
        chain.select = (cols?: unknown, opts?: unknown) => (cols === 'name' ?{ order: () => ({ range: () => Promise.resolve({ data: null, error: { message: 'down' } }) }) } : select(cols, opts))
        return chain
      }
      return real(table)
    }) as never
    expect((await call()).status).toBe(503)
    expect(uploads).toEqual([])
    expect(companyWrites()).toEqual([])
  })
})
