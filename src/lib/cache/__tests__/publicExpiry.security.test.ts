// @vitest-environment node
/**
 * Task 1157 AC3 (T2, T6): every writer of the four cached namespaces (`listings`, `pages`, `locations`, and `currencies` since Task 1183 AC7, right after
 * `updateTag(CURRENCIES_CACHE_TAG)`) calls `expirePublic` with its namespace once, after its successful
 * write (for the listing writers right after `updateTag(PUBLIC_LISTINGS_CACHE_TAG)`); a refused caller or a failed write calls none. `updateListing` expires a second time
 * after its last `listing_images` write (the new rows, or the old ones put back on `images_failed`); the writers the design missed (`setListingPremium`, the location
 * renames and removals whose names the cached listings embed, the popular-location switches) expire too. A source scan pins the six listing sites after the sitemap tag
 * to the functions `src/__tests__/security/publicListingsTag.test.ts` names.
 * Task 1157 AC4 (T5, T6) [SEC-T1157-SRV-TOKEN]: the Redis helper and the anon client are `server-only`, no `NEXT_PUBLIC_` name holds an Upstash or KV value, only
 * `publicData.ts` reads the token, and no `'use server'` file exports `readPublic` or `expirePublic`.
 *
 * The REAL actions and route run; the database is an in-memory double (`createFakeDb`), `expirePublic` and `updateTag` are recording doubles, and the permission,
 * account-deletion, upload and notification seams are doubles. Every value is a synthetic placeholder.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'
import { hasDirective } from '@/__tests__/security/directives'
import { PUBLIC_LISTINGS_CACHE_TAG } from '@/modules/listings/lib/cacheTags'

const h = vi.hoisted(() => ({
  events: [] as string[],
  allowed: true,
  user: null as { id: string; email: string } | null,
  deleteAccountResult: { ok: true } as { ok: boolean },
  failing: null as { table: string; op: 'insert' | 'update' | 'delete' } | null,
  /** Task 1200 AC7: the calls of `revalidatePath` and of the Redis double, in order, and the error the next `revalidatePath` throws */
  guest: [] as string[],
  revalidateThrows: null as Error | null,
}))
let db = createFakeDb()
const writes = () => db.log.filter((l) => l.op !== 'select').length

vi.mock('@/lib/cache/publicData', () => ({
  expirePublic: async (namespace: string) => { h.events.push(`expire:${namespace}${writes() > 0 || h.events.includes('deleteAccount') ? '' : ' BEFORE ANY WRITE'}`) },
}))
vi.mock('next/cache', () => ({
  updateTag: (tag: string) => { h.events.push(`tag:${tag}`) },
  revalidateTag: () => {},
  revalidatePath: (path: string, type?: string) => {
    h.guest.push(`revalidatePath:${path}:${type}`)
    if (h.revalidateThrows) throw h.revalidateThrows
  },
  unstable_cache: (fn: unknown) => fn,
}))
// Task 1200 AC7: the REAL `expirePublic` runs against a Redis double that records its `incr`
vi.mock('@upstash/redis', () => ({
  Redis: class {
    async incr(key: string) { h.guest.push(`incr:${key}`); return 1 }
  },
}))

/** a builder whose every call answers a database error */
const failChain: unknown = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? (r: (v: unknown) => void) => r({ data: null, error: { message: 'down', code: 'XX000' } }) : failChain), apply: () => failChain })
function from(table: string) {
  const chain = db.client.from(table) as Record<string, (...a: unknown[]) => unknown>
  // every write, and every write the double refuses, is recorded in call order beside the expiries
  for (const op of ['insert', 'update', 'upsert', 'delete'] as const) {
    const real = chain[op]
    chain[op] = (...a: unknown[]) => { h.events.push(`write:${table}:${op}`); return h.failing && h.failing.table === table && h.failing.op === op ? failChain : real(...a) }
  }
  if (h.failing && h.failing.table === table) return chain
  if (table === 'listings') {
    // the double does not report the rows a DELETE removed: `.delete().eq().select('id')` answers them here, as PostgREST does with `Prefer: return=representation`
    const realDelete = chain.delete.bind(chain)
    chain.delete = () => {
      const inner = realDelete() as { eq: (c: string, v: unknown) => unknown }
      return {
        eq: (column: string, value: unknown) => {
          const removed = db.tables.listings.filter((l) => l[column] === value).map((l) => ({ id: l.id }))
          inner.eq(column, value)
          return { select: async () => { await (inner as unknown as PromiseLike<unknown>); return { data: removed, error: null } } }
        },
      }
    }
  }
  return chain
}
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from,
    rpc: async (fn: string, args: { p_id?: number } = {}) => {
      if (fn !== 'set_default_currency') return { data: false, error: null }
      // the database function of setDefaultCurrency is one update of `currencies`: recorded as that write, and failed by failOn('currencies', 'update')
      const update = from('currencies').update({ is_default: true }) as unknown as { eq: (c: string, v: unknown) => PromiseLike<{ error: unknown }> }
      const { error } = await update.eq('id', args.p_id)
      return { data: null, error }
    },
  }),
}))
// a new or re-coded active currency needs a published rate: the rate source answers yes, so the write is reached
vi.mock('@/lib/getExchangeRateServer', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/getExchangeRateServer')>()), isRatePublished: async () => true }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from,
    // a Google sign-in a moment ago: the re-authentication of deleteOwnAccount passes for an account with no password
    auth: { getClaims: async () => ({ data: { claims: { amr: [{ method: 'oauth', timestamp: Math.floor(Date.now() / 1000) }] } }, error: null }) },
  }),
}))
vi.mock('@/lib/auth/permissions', () => ({
  hasPermission: async () => h.allowed,
  assertPermission: async () => { if (!h.allowed) throw new Error('forbidden') },
  roleHasPermission: async () => h.allowed,
}))
vi.mock('@/lib/auth/staff', () => ({
  checkStaff: async () => (h.allowed ? { ok: true, userId: 'staff-1', role: 'admin' } : { ok: false, reason: 'forbidden' }),
  checkActorRank: async () => (h.allowed ? { allowed: true, actorRole: 'admin' } : { allowed: false, actorRole: null }),
  getStaffRole: async () => (h.allowed ? 'admin' : null),
}))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => h.user }))
vi.mock('@/lib/auth/blockCheck', () => ({ getBlockedError: async () => null }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => ({ ok: true, userId: 'staff-1', role: 'admin' }) }))
vi.mock('@/lib/account/deleteAccount', () => ({ deleteAccount: async () => { h.events.push('deleteAccount'); return h.deleteAccountResult } }))
vi.mock('@/modules/notifications/lib/createNotification', () => ({ createNotification: async () => ({}) }))
vi.mock('@/modules/notifications/lib/emails/emailChange', () => ({ sendEmailChangeEmails: async () => undefined }))
vi.mock('@/modules/notifications/lib/emails/passwordChanged', () => ({ sendPasswordChangedEmail: async () => undefined }))
vi.mock('@/lib/media/listingPhoto', () => ({ deleteListingPhotos: async () => ({ errors: [] }), verifyListingPhotos: async () => true }))
vi.mock('@/modules/listings/validations', () => ({
  listingSchema: { safeParse: () => ({ success: true, data: { title: 'Placeholder', price: 1000, currency: 'EUR', property_type: 'apartment', listing_type: 'sale' } }) },
}))
vi.mock('@/lib/cloudinaryUpload', () => ({ uploadToCloudinary: async () => ({ url: 'https://res.cloudinary.com/x/image/upload/popular_locations/2/new.png', publicId: 'popular_locations/2/new' }), publicIdFromUrl: () => null }))
vi.mock('@/lib/cloudinaryDelete', () => ({ deleteAsset: async () => ({}) }))
vi.mock('@/lib/uploads/imageSniff', () => ({ declaredTypeMatchesBytes: () => true }))

import * as admin from '@/modules/admin/actions/index'
import { deleteOwnAccount } from '@/modules/cabinet/actions/index'
import { applyListingTransitionByStatus } from '@/modules/listings/actions/applyListingTransition'
import { deleteListingAction } from '@/modules/listings/actions/deleteListing'
import { updateListing } from '@/modules/listings/actions/updateListing'
import { POST as uploadPopularLocationPhoto } from '@/app/api/upload-popular-location-photo/route'
import { setLocationFeatured, setLocationUnfeatured } from '@/modules/locations/actions/popularLocationActions'
import { createCurrency, deleteCurrency, setDefaultCurrency, toggleCurrencyActive, updateCurrency } from '@/modules/admin/actions/currencies'
import { CURRENCIES_CACHE_TAG } from '@/lib/getExchangeRateServer'

const PAGE_CONTENT = { sq: { title: 'Rreth', body: '<p>Placeholder</p>' }, en: { title: 'About', body: '<p>Placeholder</p>' } } as never
const LISTING_TAG = `tag:${PUBLIC_LISTINGS_CACHE_TAG}`

beforeEach(() => {
  db = createFakeDb({
    listings: [
      { id: 'l-1', slug: 'flat-1', title: 'Flat', user_id: 'owner-1', status: 'pending', price: 1000, price_old: null, currency: 'EUR' },
      { id: 'l-2', slug: 'flat-2', title: 'Flat 2', user_id: 'owner-1', status: 'inactive', price: 1000, price_old: null, currency: 'EUR' },
    ],
    listing_images: [{ id: 'img-1', listing_id: 'l-2', url: 'https://res.cloudinary.com/x/image/upload/listings/owner-1/old.jpg', is_cover: true, order: 0 }],
    pages: [{ id: 1, slug: 'about', title: 'About', is_published: true, content: PAGE_CONTENT }],
    site_footer: [],
    locations: [{ id: 2, type: 'city', name_al: 'City', slug: 'city', image_url: null, is_featured: false }],
    property_types: [],
    currencies: [{ id: 1, code: 'ALL', is_active: true, is_default: true }, { id: 2, code: 'EUR', is_active: true, is_default: false }],
    users: [],
  })
  h.events.length = 0
  h.guest.length = 0
  h.revalidateThrows = null
  h.allowed = true
  h.user = { id: 'owner-1', email: 'owner@example.test' }
  h.deleteAccountResult = { ok: true }
  h.failing = null
  vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'lero-cloud')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => { vi.unstubAllEnvs() })

/** runs a writer three ways: a success expires the namespace once after its write; a refused caller and a failed write expire nothing */
interface Case {
  name: string
  /** the expiries a success makes, in order */
  expires: string[]
  run: () => Promise<unknown>
  refuse: () => void
  fail: () => void
  /** the listing writers expire right after `updateTag(PUBLIC_LISTINGS_CACHE_TAG)` */
  afterTag?: boolean
  /** the result a success answers, when it is not a plain success (updateListing reports a failed gallery write after the row was written) */
  result?: unknown
  /** more to hold after a success */
  check?: () => void
}
/** updateListing: the second expiry follows the last write of `listing_images`, so no guest read between them stays cached */
const afterLastImageWrite = () => {
  const lastImageWrite = h.events.map((e, i) => (e.startsWith('write:listing_images:') ? i : -1)).reduce((a, b) => Math.max(a, b), -1)
  expect(lastImageWrite, 'the gallery was written').toBeGreaterThanOrEqual(0)
  expect(h.events.lastIndexOf('expire:listings'), 'the second expiry after the last listing_images write').toBeGreaterThan(lastImageWrite)
}
const CLOUD = 'lero-cloud'
/** a photo in the folder of the listing owner (`isValidImagePayload`) */
const NEW_IMAGE = [{ url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/owner-1/listings/new.jpg`, is_cover: true, order: 0 }]
const settle = async (run: () => Promise<unknown>) => { try { return await run() } catch (e) { return e } }
const upload = () => {
  const form = new FormData()
  form.set('photo', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])], 'p.png', { type: 'image/png' }))
  form.set('locationId', '2')
  return uploadPopularLocationPhoto(new Request('http://localhost/api/upload-popular-location-photo', { method: 'POST', body: form }) as never)
}
const refuseStaff = () => { h.allowed = false }
const refuseSignedOut = () => { h.user = null }
const failOn = (table: string, op: 'insert' | 'update' | 'delete') => () => { h.failing = { table, op } }
/** the currency writers expire right after `updateTag(CURRENCIES_CACHE_TAG)` */
const afterCurrencyTag = () => {
  const tagAt = h.events.indexOf(`tag:${CURRENCIES_CACHE_TAG}`)
  expect(tagAt, 'the currencies tag expired').toBeGreaterThanOrEqual(0)
  expect(h.events.indexOf('expire:currencies'), 'right after updateTag(CURRENCIES_CACHE_TAG)').toBe(tagAt + 1)
}
const CURRENCY = { code: 'CHF', symbol: 'Fr', name_sq: 'Franga', name_en: 'Franc', name_uk: 'Frank', name_it: 'Franco' }

const CASES: Case[] = [
  // listings
  { name: 'admin deleteListing', expires: ['listings'], afterTag: true, run: () => admin.deleteListing('l-1'), refuse: refuseStaff, fail: failOn('listings', 'delete') },
  { name: 'admin hardDeleteUser', expires: ['listings'], afterTag: true, run: () => admin.hardDeleteUser('user-9'), refuse: refuseStaff, fail: () => { h.deleteAccountResult = { ok: false } } },
  { name: 'cabinet deleteOwnAccount', expires: ['listings'], afterTag: true, run: () => deleteOwnAccount({}), refuse: refuseSignedOut, fail: () => { h.deleteAccountResult = { ok: false } } },
  {
    name: 'applyListingTransition writeListingStatus', expires: ['listings'], afterTag: true,
    // refused: a signed-in stranger with no staff role (not the owner)
    run: () => applyListingTransitionByStatus('l-1', 'active', h.allowed ? { userId: 'staff-1', role: 'admin', source: 'admin_panel' } : { userId: 'stranger-1', role: null, source: 'cabinet' }),
    refuse: refuseStaff,
    fail: failOn('listings', 'update'),
  },
  { name: 'deleteListingAction', expires: ['listings'], afterTag: true, run: () => deleteListingAction('l-1'), refuse: refuseSignedOut, fail: failOn('listings', 'delete') },
  { name: 'updateListing', expires: ['listings', 'listings'], afterTag: true, run: () => updateListing('l-2', { images: NEW_IMAGE } as never), refuse: refuseSignedOut, fail: failOn('listings', 'update'), check: afterLastImageWrite },
  {
    name: 'updateListing with an emptied gallery', expires: ['listings', 'listings'], afterTag: true,
    run: () => updateListing('l-2', { images: [] } as never), refuse: refuseSignedOut, fail: failOn('listings', 'update'), check: afterLastImageWrite,
  },
  {
    // the new image rows cannot be written: the old rows are put back and the action answers images_failed, after the row itself was written
    name: 'updateListing whose new images fail', expires: ['listings', 'listings'], afterTag: true, result: { error: 'images_failed' },
    run: async () => { h.failing ??= { table: 'listing_images', op: 'insert' }; return updateListing('l-2', { images: NEW_IMAGE } as never) },
    refuse: refuseSignedOut, fail: failOn('listings', 'update'), check: afterLastImageWrite,
  },
  { name: 'setListingPremium', expires: ['listings'], run: () => admin.setListingPremium('l-1', true), refuse: refuseStaff, fail: failOn('listings', 'update') },
  // pages
  { name: 'createPage', expires: ['pages'], run: () => admin.createPage({ title: 'New', slug: 'new-page', content: PAGE_CONTENT, is_published: true }), refuse: refuseStaff, fail: failOn('pages', 'insert') },
  { name: 'updatePage', expires: ['pages'], run: () => admin.updatePage(1, { title: 'Changed' }), refuse: refuseStaff, fail: failOn('pages', 'update') },
  { name: 'deletePage', expires: ['pages'], run: () => admin.deletePage(1), refuse: refuseStaff, fail: failOn('pages', 'delete') },
  // locations
  { name: 'createLocation', expires: ['locations'], run: () => admin.createLocation({ name_al: 'New', type: 'city', slug: 'new' }), refuse: refuseStaff, fail: failOn('locations', 'insert') },
  { name: 'updateLocation', expires: ['locations', 'listings'], run: () => admin.updateLocation(2, { name_al: 'Changed' }), refuse: refuseStaff, fail: failOn('locations', 'update') },
  { name: 'toggleLocationFeatured', expires: ['locations'], run: () => admin.toggleLocationFeatured(2, true), refuse: refuseStaff, fail: failOn('locations', 'update') },
  { name: 'deleteLocation', expires: ['locations', 'listings'], run: () => admin.deleteLocation(2), refuse: refuseStaff, fail: failOn('locations', 'delete') },
  { name: 'addLocation', expires: ['locations'], run: () => admin.addLocation({ name_al: 'Added', region_id: 1 }), refuse: refuseStaff, fail: failOn('locations', 'insert') },
  { name: 'POST /api/upload-popular-location-photo', expires: ['locations'], run: upload, refuse: refuseStaff, fail: failOn('locations', 'update') },
  { name: 'setLocationFeatured', expires: ['locations'], run: () => setLocationFeatured(2, 1), refuse: refuseStaff, fail: failOn('locations', 'update') },
  { name: 'setLocationUnfeatured', expires: ['locations'], run: () => setLocationUnfeatured(2), refuse: refuseStaff, fail: failOn('locations', 'update') },
  // currencies (Task 1183 AC7)
  { name: 'createCurrency', expires: ['currencies'], run: () => createCurrency(CURRENCY), refuse: refuseStaff, fail: failOn('currencies', 'insert'), check: afterCurrencyTag },
  { name: 'updateCurrency', expires: ['currencies'], run: () => updateCurrency(2, { ...CURRENCY, code: 'EUR' }), refuse: refuseStaff, fail: failOn('currencies', 'update'), check: afterCurrencyTag },
  { name: 'toggleCurrencyActive', expires: ['currencies'], run: () => toggleCurrencyActive(2, false), refuse: refuseStaff, fail: failOn('currencies', 'update'), check: afterCurrencyTag },
  { name: 'setDefaultCurrency', expires: ['currencies'], run: () => setDefaultCurrency(2), refuse: refuseStaff, fail: failOn('currencies', 'update'), check: afterCurrencyTag },
  { name: 'deleteCurrency', expires: ['currencies'], run: () => deleteCurrency(2), refuse: refuseStaff, fail: failOn('currencies', 'delete'), check: afterCurrencyTag },
]

describe('Task 1157 AC3: every writer expires its namespace once, after its successful write only', () => {
  for (const c of CASES) {
    it(`${c.name}: a success expires ${c.expires.join(' and ')}, after the write`, async () => {
      const result = await settle(c.run)
      if (c.result) expect(result).toEqual(c.result)
      else expect(result instanceof Error ? result.message : result, 'the write succeeded').not.toMatchObject({ error: expect.anything() })
      expect(h.events.filter((e) => e.startsWith('expire:')), 'once each, after a write').toEqual(c.expires.map((ns) => `expire:${ns}`))
      if (c.afterTag) {
        const tagAt = h.events.indexOf(LISTING_TAG)
        expect(tagAt, 'the sitemap tag expired').toBeGreaterThanOrEqual(0)
        expect(h.events.indexOf('expire:listings'), 'right after updateTag(PUBLIC_LISTINGS_CACHE_TAG)').toBe(tagAt + 1)
      }
      c.check?.()
    })

    it(`${c.name}: a refused caller expires nothing`, async () => {
      c.refuse()
      await settle(c.run)
      expect(h.events.filter((e) => e.startsWith('expire:'))).toEqual([])
    })

    it(`${c.name}: a failed write expires nothing`, async () => {
      c.fail()
      await settle(c.run)
      expect(h.events.filter((e) => e.startsWith('expire:'))).toEqual([])
    })
  }
})

// ── source scans ─────────────────────────────────────────────────────────────

const ROOT = process.cwd()
const rel = (p: string) => relative(ROOT, p).split('\\').join('/')
function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name === 'node_modules' || name === '__tests__') continue; walk(p, acc) } else acc.push(p)
  }
  return acc
}
const product = walk(join(ROOT, 'src')).filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec|stories)\.tsx?$/.test(f) && !rel(f).startsWith('src/tests/'))
  .map((f) => ({ file: rel(f), text: readFileSync(f, 'utf8') }))

/** per named function of a file: the namespaces its `expirePublic('<ns>')` calls name, in order */
function expireSites(): string[] {
  const out: string[] = []
  for (const { file, text } of product) {
    if (!/expirePublic/.test(text)) continue
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const visit = (n: ts.Node, fn: string | null) => {
      let here = fn
      if (ts.isFunctionDeclaration(n) && n.name) here = n.name.text
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'expirePublic') {
        const arg = n.arguments[0]
        out.push(`${file}:${here ?? '<module>'}:${arg && ts.isStringLiteralLike(arg) ? arg.text : arg?.getText(sf)}`)
      }
      ts.forEachChild(n, (child) => visit(child, here))
    }
    visit(sf, null)
  }
  return out.sort()
}

describe('Task 1157 AC3: the expiry sites', () => {
  it('the listing sites are the six functions of publicListingsTag.test.ts that expire PUBLIC_LISTINGS_CACHE_TAG, and the writers the design missed', () => {
    const guard = readFileSync(join(ROOT, 'src/__tests__/security/publicListingsTag.test.ts'), 'utf8')
    const block = /const CHANGERS[^=]*=\s*\[([\s\S]*?)\n\]/.exec(guard)?.[1] ?? ''
    const changers = [...block.matchAll(/\['(src\/[^']+)', '(\w+)'\]/g)].map((m) => `${m[1]}:${m[2]}:listings`)
    expect(changers).toHaveLength(6)
    const missed = ['setListingPremium', 'updateLocation', 'deleteLocation'].map((fn) => `src/modules/admin/actions/index.ts:${fn}:listings`)
    expect([...new Set(expireSites().filter((s) => s.endsWith(':listings')))].sort()).toEqual([...changers, ...missed].sort())
  })

  it('every expiry site is one of the named writers, with a literal namespace', () => {
    expect(expireSites()).toEqual([
      'src/app/api/upload-popular-location-photo/route.ts:POST:locations',
      'src/modules/admin/actions/currencies.ts:createCurrency:currencies',
      'src/modules/admin/actions/currencies.ts:deleteCurrency:currencies',
      'src/modules/admin/actions/currencies.ts:setDefaultCurrency:currencies',
      'src/modules/admin/actions/currencies.ts:toggleCurrencyActive:currencies',
      'src/modules/admin/actions/currencies.ts:updateCurrency:currencies',
      'src/modules/admin/actions/index.ts:addLocation:locations',
      'src/modules/admin/actions/index.ts:createLocation:locations',
      'src/modules/admin/actions/index.ts:createPage:pages',
      'src/modules/admin/actions/index.ts:deleteListing:listings',
      'src/modules/admin/actions/index.ts:deleteLocation:listings',
      'src/modules/admin/actions/index.ts:deleteLocation:locations',
      'src/modules/admin/actions/index.ts:deletePage:pages',
      'src/modules/admin/actions/index.ts:hardDeleteUser:listings',
      'src/modules/admin/actions/index.ts:setListingPremium:listings',
      'src/modules/admin/actions/index.ts:toggleLocationFeatured:locations',
      'src/modules/admin/actions/index.ts:updateLocation:listings',
      'src/modules/admin/actions/index.ts:updateLocation:locations',
      'src/modules/admin/actions/index.ts:updatePage:pages',
      'src/modules/cabinet/actions/index.ts:deleteOwnAccount:listings',
      'src/modules/listings/actions/applyListingTransition.ts:writeListingStatus:listings',
      'src/modules/listings/actions/deleteListing.ts:deleteListingAction:listings',
      'src/modules/listings/actions/updateListing.ts:updateListing:listings',
      'src/modules/listings/actions/updateListing.ts:updateListing:listings',
      'src/modules/listings/actions/updateListing.ts:updateListing:listings',
      'src/modules/locations/actions/popularLocationActions.ts:setLocationFeatured:locations',
      'src/modules/locations/actions/popularLocationActions.ts:setLocationUnfeatured:locations',
    ])
  })
})

describe('Task 1157 AC4 [SEC-T1157-SRV-TOKEN]: the token stays on the server and the helper is no entry point', () => {
  it('publicData.ts and anon.ts import server-only first', () => {
    for (const file of ['src/lib/cache/publicData.ts', 'src/lib/supabase/anon.ts']) {
      expect(readFileSync(join(ROOT, file), 'utf8'), file).toMatch(/^import 'server-only'\n/)
    }
  })

  it('no NEXT_PUBLIC_ name holds UPSTASH or KV_ in the product code', () => {
    expect(product.filter(({ text }) => /NEXT_PUBLIC_\w*(UPSTASH|KV_)/.test(text)).map((f) => f.file)).toEqual([])
  })

  it('only publicData.ts reads the Redis URL and token', () => {
    const readers = product.filter(({ text }) => /UPSTASH_REDIS_REST_(URL|TOKEN)|KV_REST_API_(URL|TOKEN)/.test(text)).map((f) => f.file)
    expect(readers).toEqual(['src/lib/cache/publicData.ts'])
  })

  it('no \'use server\' file exports readPublic or expirePublic', () => {
    const offenders = product.filter(({ text }) => hasDirective(text, 'use server') && /export\s*(\{[^}]*\b(readPublic|expirePublic)\b[^}]*\}|(async\s+)?function\s+(readPublic|expirePublic)\b|const\s+(readPublic|expirePublic)\b|\*\s*from\s*'@\/lib\/cache\/publicData')/.test(text))
    expect(offenders.map((f) => f.file)).toEqual([])
    expect(hasDirective(readFileSync(join(ROOT, 'src/lib/cache/publicData.ts'), 'utf8'), 'use server')).toBe(false)
  })
})

// ── Task 1200 AC7 (T5): the real `expirePublic` also revalidates the cached guest tree ──────────────────────────────────────────────────────────────────────────────

describe('Task 1200 AC7 (T5): expirePublic revalidates the guest tree, with and without Redis', () => {
  const NAMESPACES = ['listings', 'pages', 'locations', 'currencies'] as const
  const revalidations = () => h.guest.filter((e) => e.startsWith('revalidatePath:'))

  async function realExpirePublic() {
    return (await vi.importActual<typeof import('@/lib/cache/publicData')>('@/lib/cache/publicData')).expirePublic
  }

  it.each(NAMESPACES)('with Redis: expirePublic(%s) revalidates /[locale]/guest as a layout once, before it moves the generation', async (ns) => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://placeholder-redis.example.test')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'placeholder-token')
    await (await realExpirePublic())(ns)
    expect(h.guest).toEqual(['revalidatePath:/[locale]/guest:layout', expect.stringMatching(new RegExp(`^incr:lero:.*:gen:${ns}$`))])
  })

  it.each(NAMESPACES)('without Redis: expirePublic(%s) still revalidates /[locale]/guest as a layout once', async (ns) => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    vi.stubEnv('KV_REST_API_URL', '')
    vi.stubEnv('KV_REST_API_TOKEN', '')
    await (await realExpirePublic())(ns)
    expect(h.guest).toEqual(['revalidatePath:/[locale]/guest:layout'])
  })

  it.each([['with', 'https://placeholder-redis.example.test'], ['without', '']])('%s Redis: a throwing revalidatePath is logged by its name only and does not throw; the namespace is still expired', async (_label, url) => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', url)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', url ? 'placeholder-token' : '')
    vi.stubEnv('KV_REST_API_URL', '')
    vi.stubEnv('KV_REST_API_TOKEN', '')
    const failure = new Error('placeholder-secret-message')
    failure.name = 'RevalidateFailure'
    h.revalidateThrows = failure
    vi.mocked(console.error).mockClear()
    await expect((await realExpirePublic())('listings')).resolves.toBeUndefined()
    expect(revalidations()).toHaveLength(1)
    expect(h.guest.some((e) => e.startsWith('incr:')), 'Redis is still moved to a new generation').toBe(Boolean(url))
    const lines = vi.mocked(console.error).mock.calls
    expect(lines.length, 'the failure is logged').toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(lines)).toContain('RevalidateFailure')
    expect(JSON.stringify(lines)).not.toContain('placeholder-secret-message')
  })
})
