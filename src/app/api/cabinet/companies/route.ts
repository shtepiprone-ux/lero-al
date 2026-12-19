import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUser } from '@/lib/auth/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { uploadToCloudinary, readImageSize } from '@/lib/cloudinaryUpload'
import { deleteAsset } from '@/lib/cloudinaryDelete'
import { declaredTypeMatchesBytes } from '@/lib/uploads/imageSniff'
import { isE164 } from '@/lib/security/inputs'
import { createNotification } from '@/modules/notifications/lib/createNotification'
import { isSimilarCompanyName } from '@/modules/companies/lib/companyName'

// ── Route handler ───────────────────────────────────────────────────────────
//
// POST /api/cabinet/companies   (Task 994, S1: the logo is up to 2 MB, so this is a route handler and not a Server Action)
//
// Body (multipart/form-data): name, phone (E.164), locationId (a city or village), logo (JPEG, PNG or WEBP, at most 2 MB and 256×256)
//
// Who may call it: a signed-in AGENT whose e-mail is confirmed, nobody else. The order is the cheap checks first (OWASP Denial_of_Service): who the caller is, the
// length header (413 before the body is read), each field, the count of the last 24 hours, and only then the upload. A company is Active when its name is unique and
// Pending when it is similar to any company of any status (O949-3); the agent who adds it is linked to it at once and told the status by a notification.

const VALID_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_LOGO_BYTES = 2 * 1024 * 1024
const MAX_LOGO_SIDE = 256
/** the whole body: the logo, the three short fields and the multipart framing */
const MAX_BODY_BYTES = 3 * 1024 * 1024
/** at most this many companies a person adds in a sliding 24 hours */
const COMPANY_LIMIT = 3
const WINDOW_MS = 24 * 60 * 60 * 1000
const NAME_PAGE = 1000

type Db = ReturnType<typeof createAdminClient>

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status })
}

/** companies the person created in the last 24 hours; `null` when the count cannot be read (the caller refuses, never allows) */
async function recentCompanyCount(db: Db, userId: string): Promise<number | null> {
  const since = new Date(Date.now() - WINDOW_MS).toISOString()
  const { count, error } = await db.from('companies').select('id', { count: 'exact', head: true }).eq('created_by', userId).gte('created_at', since)
  if (error || count === null || count === undefined) return null
  return count
}

/** is the name similar to ANY company, of any status? The names are read page by page, so no page limit hides one; a failed read is `null` */
async function similarToAnyCompany(db: Db, name: string): Promise<boolean | null> {
  for (let from = 0; ; from += NAME_PAGE) {
    const { data, error } = await db.from('companies').select('name').order('id').range(from, from + NAME_PAGE - 1)
    if (error || !data) return null
    if (data.some(row => typeof row.name === 'string' && isSimilarCompanyName(name, row.name))) return true
    if (data.length < NAME_PAGE) return false
  }
}

/** the company and its logo are removed again (a failure after the upload, or a burst over the limit); a failure here is logged, the answer to the person is the original one */
async function rollBack(db: Db, companyId: string | null, publicId: string) {
  if (companyId) {
    const { error } = await db.from('companies').delete().eq('id', companyId)
    if (error) console.error('[cabinet/companies] rollback: the company row could not be removed', { code: error.code })
  }
  try {
    await deleteAsset(publicId, { reason: 'company_logo_rolled_back' })
  } catch (err) {
    console.error('[cabinet/companies] rollback: the logo could not be removed', err instanceof Error ? err.message : String(err))
  }
}

export async function POST(req: NextRequest) {
  // 1. who: a signed-in agent with a confirmed e-mail (401 signed out, 403 anyone else); nothing of the body is touched before this
  const viewer = await requireViewer()
  if (!viewer.ok) return viewer.reason === 'lookup_failed' ? fail('lookup_failed', 503) : fail('unauthenticated', 401)
  if (viewer.role !== 'agent') return fail('forbidden', 403)
  const authUser = await getUser()
  if (!authUser?.email_confirmed_at) return fail('email_unconfirmed', 403)

  // 2. the size, from the header, before the body is read (S18); a request that states no length cannot be bounded and is refused
  const declaredLength = req.headers.get('content-length')
  if (declaredLength === null || !/^[0-9]{1,12}$/.test(declaredLength)) return fail('length_required', 411)
  if (Number(declaredLength) > MAX_BODY_BYTES) return fail('payload_too_large', 413)

  let formData: FormData
  try {
    formData = await req.formData()
  } catch {
    return fail('invalid_form', 400)
  }

  // 3. each field, with its own code
  const rawName = formData.get('name')
  const name = typeof rawName === 'string' ? rawName.trim() : ''
  if (name.length < 2) return fail('name_too_short', 400)
  if (name.length > 120) return fail('name_too_long', 400)

  const phone = formData.get('phone')
  if (!isE164(phone)) return fail('invalid_phone', 400)

  const rawLocation = formData.get('locationId')
  if (typeof rawLocation !== 'string' || !/^[0-9]{1,9}$/.test(rawLocation)) return fail('invalid_location', 400)
  const locationId = Number(rawLocation)

  const file = formData.get('logo')
  if (!file || typeof file === 'string') return fail('no_file', 400)
  if (!VALID_TYPES.includes(file.type)) return fail('invalid_type', 400)
  if (file.size > MAX_LOGO_BYTES) return fail('file_too_large', 400)
  const bytes = await file.arrayBuffer()
  if (bytes.byteLength === 0) return fail('file_empty', 400)
  if (!declaredTypeMatchesBytes(file.type, bytes)) return fail('invalid_type', 400)
  const size = readImageSize(bytes)
  if (!size) return fail('invalid_type', 400)
  if (size.width > MAX_LOGO_SIDE || size.height > MAX_LOGO_SIDE) return fail('invalid_dimensions', 400)

  const db = createAdminClient()

  // the city is one the cabinet offers (S19): a city or a village row
  const { data: location, error: locationError } = await db.from('locations').select('id, type').eq('id', locationId).maybeSingle()
  if (locationError) return fail('lookup_failed', 503)
  if (!location || (location.type !== 'city' && location.type !== 'village')) return fail('invalid_location', 400)

  // 4. the limit, counted before anything is uploaded (S17)
  const before = await recentCompanyCount(db, viewer.userId)
  if (before === null) return fail('lookup_failed', 503)
  if (before >= COMPANY_LIMIT) return fail('rate_limited', 429)

  const similar = await similarToAnyCompany(db, name)
  if (similar === null) return fail('lookup_failed', 503)

  // 5. the logo, to the folder of the new company; the id is the server's own
  const companyId = crypto.randomUUID()
  let logoUrl: string
  let publicId: string
  try {
    const uploaded = await uploadToCloudinary(bytes, file.type, `companies/${companyId}`)
    logoUrl = uploaded.url
    publicId = uploaded.publicId
    if ((uploaded.width && uploaded.width > MAX_LOGO_SIDE) || (uploaded.height && uploaded.height > MAX_LOGO_SIDE)) {
      await rollBack(db, null, publicId)
      return fail('invalid_dimensions', 400)
    }
  } catch (e) {
    console.error('[cabinet/companies] Cloudinary failed:', e instanceof Error ? e.message : String(e))
    return fail('upload_failed', 500)
  }

  // 6. the row, from named fields and constants: the creator is the session's person, the status is decided here
  const status = similar ? 'pending' : 'active'
  const { error: insertError } = await db.from('companies').insert({
    id: companyId,
    name,
    logo_url: logoUrl,
    phone,
    location_id: locationId,
    created_by: viewer.userId,
    status,
  })
  if (insertError) {
    await rollBack(db, null, publicId)
    if (insertError.code === '23505') return fail('name_taken', 409)
    console.error('[cabinet/companies] insert failed', { code: insertError.code })
    return fail('save_failed', 500)
  }

  // 7. the count again, now that the row exists: a burst that passed the first count together is removed (above the limit)
  const after = await recentCompanyCount(db, viewer.userId)
  if (after === null || after > COMPANY_LIMIT) {
    await rollBack(db, companyId, publicId)
    return after === null ? fail('lookup_failed', 503) : fail('rate_limited', 429)
  }

  // 8. the agent is linked to the company as to a pick from the list ("as a pick from the list"), and told its status
  const { error: linkError } = await db.from('users').update({ company_id: companyId }).eq('id', viewer.userId).eq('role', 'agent')
  if (linkError) {
    console.error('[cabinet/companies] link failed', { code: linkError.code })
    await rollBack(db, companyId, publicId)
    return fail('save_failed', 500)
  }

  await createNotification({
    userId: viewer.userId,
    type: 'company_status',
    templateId: similar ? 'company_added_pending' : 'company_added_active',
    templateParams: { companyName: name },
    title: similar ? 'Kompania është në shqyrtim' : 'Kompania u shtua',
    body: similar ? `Kompania “${name}” u shtua dhe pret shqyrtimin.` : `Kompania “${name}” u shtua dhe është aktive.`,
    link: '/cabinet',
  })

  return NextResponse.json({ id: companyId, status })
}
