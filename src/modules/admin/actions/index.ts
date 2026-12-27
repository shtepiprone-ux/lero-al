'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { getUser } from '@/lib/auth/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { checkActorRank, checkStaff } from '@/lib/auth/staff'
import { revalidatePath, updateTag } from 'next/cache'
import type { ListingStatus, UserRole, UserType, PageContent, FooterLink } from '@/types/database'
import { normalizeInternalPath } from '@/lib/footer-route-allowlist'
import { validateSlug } from '@/lib/slug-validator'
import { applyListingTransitionByStatus } from '@/modules/listings/actions/applyListingTransition'
import { PUBLIC_LISTINGS_CACHE_TAG } from '@/modules/listings/lib/cacheTags'
import { expirePublic } from '@/lib/cache/publicData'
import { routing } from '@/i18n/routing'
import { assertPermission, hasPermission, roleHasPermission } from '@/lib/auth/permissions'
import type { AccessKey } from '@/lib/auth/adminPages'
import { createNotification } from '@/modules/notifications/lib/createNotification'
import { isListedCompanyStatus } from '@/modules/companies/lib/companyStatus'
import { orContains } from '@/lib/postgrest/escape'
import { safeExternalUrl } from '@/lib/security/safeUrl'
import { isCmsBodyEmpty } from '@/modules/cms/lib/isCmsBodyEmpty'
import { validSettingValue } from '@/modules/admin/lib/settingKeys'
import { SITE_SETTINGS_CACHE_TAG } from '@/modules/admin/lib/settings'
import { isE164, isProfileCompanyFieldWithinBound, isProfileNameWithinBound, MAX_PROFILE_WEBSITE_LENGTH } from '@/lib/security/inputs'
import { isTrustedImageUrl } from '@/lib/uploads/imageUrl'
import { syncAccountAccess } from '@/lib/auth/accountAccess'
import { deleteListingPhotos } from '@/lib/media/listingPhoto'
import { deleteAccount } from '@/lib/account/deleteAccount'
import { trustedAppOrigin, trustedRedirectUrl } from '@/lib/auth/trustedOrigin'

// ── Actor resolution ──────────────────────────────────────────────────────────
//
// Resolves the authenticated admin actor for transition gateway calls.
// Returns userId + role for the TransitionActorContext.

async function resolveAdminActor(permission?: AccessKey) {
  // one guard for every staff action (Task 923 R71 (k)): a blocked, deactivated, deleted or missing account of any role is refused here too. Every action that admits a
  // moderator names its key (Task 923 R75): an administrator holds every key, a moderator only the keys that were switched on.
  const staff = await checkStaff({ permission })
  if (!staff.ok) throw new Error(staff.reason)
  return { userId: staff.userId, role: staff.role as string, source: 'admin_panel' as const }
}

async function assertAdminAccess(permission: AccessKey) {
  await resolveAdminActor(permission)
}

/**
 * Rank check (Task 923 Revision 7, finding S44). Staff actions on a user account used to look only at the permission, never at WHO the account belongs to: a
 * moderator who holds "delete users" could block, deactivate or delete an administrator, and one who holds "change roles" could make themselves one. An
 * administrator account can only be acted on, or created, by an administrator.
 *
 * Fails closed (Task 923 R66 (a)): a failed read, or no row for the target, means the target's rank is unknown, and an unknown rank is no permission. The read used to
 * ignore its error, so an empty answer counted as "not an administrator".
 */
// The rule itself lives in `@/lib/auth/staff` (`checkActorRank`) so the upload route that replaces another account's avatar applies the same one (Task 923 R66 (o)).
const rankCheck = checkActorRank

async function actorMayActOn(actorId: string, targetId: string): Promise<boolean> {
  return (await rankCheck(actorId, targetId)).allowed
}

// ── Listings ────────────────────────────────────────────────────────────────
//
// Thin adapter — no business logic, no transition validation, no DB writes.
// All status mutation authority is delegated to applyListingTransitionByStatus().

export async function updateListingStatus(
  listingId: string,
  toStatus: ListingStatus,
): Promise<{ error?: string }> {
  const actor = await resolveAdminActor('listings.moderate')
  const result = await applyListingTransitionByStatus(listingId, toStatus, actor)
  if (!result.ok) {
    if (result.reason !== 'not_found') {
      console.error('updateListingStatus: transition failed', { result, listingId, toStatus })
    }
    return { error: result.reason }
  }
  revalidatePath('/[locale]/admin/listings', 'page')
  return {}
}

export type SetListingPremiumResult =
  | { ok: true }
  | { error: 'forbidden' | 'db_missing_column' | 'not_found' | 'transient' | 'date_in_past' }

export async function setListingPremium(
  listingId: string,
  isPremium: boolean,
  premiumUntil?: string | null,
): Promise<SetListingPremiumResult> {
  try {
    await assertPermission('listings.set_premium')
  } catch {
    return { error: 'forbidden' }
  }

  // Server-side guard: reject timestamps already in the past
  if (premiumUntil && new Date(premiumUntil) < new Date()) {
    return { error: 'date_in_past' }
  }

  const db = createAdminClient()

  // Fetch slug BEFORE the write so we can revalidate the detail page.
  const { data: listing } = await db
    .from('listings')
    .select('slug')
    .eq('id', listingId)
    .single()

  if (!listing) {
    return { error: 'not_found' }
  }

  const update: Record<string, unknown> = { is_premium: isPremium }
  if (premiumUntil !== undefined) update['premium_until'] = premiumUntil
  const { error } = await db.from('listings').update(update).eq('id', listingId)
  if (error) {
    console.error('setListingPremium failed', { error, listingId })
    // PostgreSQL 42703 = column does not exist (premium_until migration not yet run)
    if ((error as { code?: string }).code === '42703') {
      return { error: 'db_missing_column' }
    }
    return { error: 'transient' }
  }
  // Task 1157: the guest pages' cached listings carry is_premium
  await expirePublic('listings')

  revalidatePath('/[locale]/admin/listings', 'page')
  revalidatePath('/[locale]/admin/badges', 'page')

  // is_premium affects the listing card (premium badge + sort order is_premium desc)
  // and the detail page badge — both must be invalidated across all locales.
  for (const locale of routing.locales) {
    revalidatePath(`/${locale}/listings`, 'page')
    revalidatePath(`/${locale}/listings/${listing.slug}`, 'page')
  }

  return { ok: true }
}

export async function toggleListingPremium(id: string, isPremium: boolean): Promise<SetListingPremiumResult> {
  return setListingPremium(id, isPremium)
}

export async function deleteListing(listingId: string): Promise<{ error?: string }> {
  await assertPermission('listings.delete')
  const db = createAdminClient()

  // The listing's images are read first (they go with the listing), so the files can be released after it is gone (Task 923 R71 (g)). A failed read refuses:
  // without it the files could never be found again.
  const { data: images, error: imagesError } = await db.from('listing_images').select('url').eq('listing_id', listingId)
  if (imagesError) {
    console.error('deleteListing: image read failed', { code: imagesError.code, listingId })
    return { error: 'delete_failed' }
  }

  const { data: deleted, error } = await db.from('listings').delete().eq('id', listingId).select('id')
  if (error || deleted?.length !== 1) {
    // Task 923 R71 (c): the failure is reported, never an empty success; nothing deleted is no success either, and nothing is released or refreshed for it
    console.error('deleteListing failed', { code: error?.code, rows: deleted?.length ?? 0, listingId })
    return { error: 'delete_failed' }
  }

  // The files of the deleted listing are released through the one deletion wrapper (a file that something else still references is kept by it): a Cloudinary asset, or both
  // objects of an R2 photo and then their CDN purge (Task 1038). A failure here is logged, not returned: the listing is already gone.
  const cleanup = await deleteListingPhotos((images ?? []).map((i) => i.url), 'listing_deleted_by_staff').catch((err) => ({ errors: [err] }))
  for (const err of cleanup.errors) console.error('[deleteListing] image cleanup failed:', err)

  // Task 964 R1-2: the deleted listing leaves the sitemap files at once (only after the one row was deleted)
  updateTag(PUBLIC_LISTINGS_CACHE_TAG)
  // Task 1157: the guest pages' cached listings expire with it
  await expirePublic('listings')
  revalidatePath('/[locale]/admin/listings', 'page')
  for (const locale of routing.locales) {
    revalidatePath(`/${locale}/listings`, 'page')
  }
  return {}
}

// ── Users ────────────────────────────────────────────────────────────────────

export async function updateUserProfile(
  userId: string,
  data: { name?: string; phone?: string; company_name?: string }
): Promise<{ error?: string }> {
  const actor = await resolveAdminActor('users.edit')
  // Task 923 Revision 7, finding S44: `data` used to be written as it came. Its type allows three fields, but a caller can send any column (`role`, `is_verified`,
  // `status` …), so a moderator could make themselves an administrator through this action. Only the three text fields are copied.
  const patch: Record<string, string> = {}
  for (const key of ['name', 'phone', 'company_name'] as const) {
    const value = (data as Record<string, unknown> | null)?.[key]
    if (typeof value !== 'string') continue
    if (key === 'phone' && value !== '' && !isE164(value)) return { error: 'invalid_phone' }
    // Task 923 R100: a name is stored trimmed and at most as long as the `users` CHECK of hardening v8b allows; the database's own message never reaches the screen
    if (key === 'name' && !isProfileNameWithinBound(value)) return { error: 'name_too_long' }
    // Task 956 F8: the company name is stored as sent and held to the `users` CHECK of hardening v8b, with its own field error (never the generic `update_failed`)
    if (key === 'company_name' && !isProfileCompanyFieldWithinBound(value)) return { error: 'company_name_too_long' }
    patch[key] = key === 'name' ? value.trim() : value
  }
  if (Object.keys(patch).length === 0) return {}
  if (!(await actorMayActOn(actor.userId, userId))) return { error: 'forbidden' }
  const db = createAdminClient()
  const { error } = await db.from('users').update(patch).eq('id', userId)
  if (error) {
    // Task 923 R71 (c): a refused write is reported, never an empty success
    console.error('updateUserProfile failed', { error, userId })
    return { error: 'update_failed' }
  }
  revalidatePath('/[locale]/admin/users', 'page')
  return {}
}

// The notification a verification sends (Task 998): the Albanian fallback of the `agent_verified` template; its texts are the same as `notifications.agent_verified_*` in messages/sq.json.
const VERIFIED_NOTIFY_SQ = {
  title: 'Llogaria juaj u verifikua',
  body: 'Ekipi ynë e verifikoi llogarinë tuaj. Tani profili juaj shfaq shenjën e verifikimit.',
}

export async function toggleUserVerified(userId: string, isVerified: boolean): Promise<{ error?: string }> {
  const actor = await resolveAdminActor('users.verify')
  if (typeof isVerified !== 'boolean') return { error: 'validation' }
  if (!(await actorMayActOn(actor.userId, userId))) return { error: 'forbidden' }
  const db = createAdminClient()
  // Task 998: the update matches the OPPOSITE stored value and returns the row it changed, so a repeat or a second concurrent call changes nothing (no row) and writes
  // nothing more: only the call that really changed the value writes the change-log row and the notification
  const { data: changed, error } = await db.from('users').update({ is_verified: isVerified }).eq('id', userId).eq('is_verified', !isVerified).select('id')
  if (error) {
    // Task 923 R71 (c): a refused write is reported, never an empty success
    console.error('toggleUserVerified failed', { error, userId })
    return { error: 'update_failed' }
  }
  if (changed && changed.length > 0) {
    // the actor comes from the session (`checkStaff`), never from the input; a failed insert is RETURNED, not thrown, and is logged with the ids (as in updateUserProfileFull)
    const { error: logError } = await db.from('user_change_log').insert({
      user_id: userId,
      changed_by: actor.userId,
      field_name: 'is_verified',
      old_value: String(!isVerified),
      new_value: String(isVerified),
    })
    if (logError) console.error('toggleUserVerified: user_change_log insert failed', { userId, changedBy: actor.userId, code: logError.code })
    if (isVerified) {
      // the title and the body are the fixed Albanian fallback (the same texts as `notifications.agent_verified_*` in messages/sq.json); the caller supplies no text
      try {
        await createNotification({
          userId,
          type: 'agent_verified',
          templateId: 'agent_verified',
          templateParams: {},
          title: VERIFIED_NOTIFY_SQ.title,
          body: VERIFIED_NOTIFY_SQ.body,
        })
      } catch (err) {
        // the change stands: the person is just not told
        console.error('toggleUserVerified: notification failed', { userId, changedBy: actor.userId, type: 'agent_verified', message: err instanceof Error ? err.message : 'unknown' })
      }
    }
  }
  revalidatePath('/[locale]/admin/users', 'page')
  return {}
}

// ── Locations ────────────────────────────────────────────────────────────────

const LOCATION_CREATE_FIELDS = ['name_al', 'name_en', 'name_uk', 'name_it', 'type', 'slug', 'parent_id', 'image_url', 'is_featured', 'display_order'] as const
const LOCATION_UPDATE_FIELDS = ['name_al', 'name_en', 'name_uk', 'name_it', 'type', 'slug', 'image_url', 'is_featured', 'display_order'] as const

/** Copies only the named fields (Task 923 Revision 7, finding S44): a Server Action receives whatever the caller sent, not only what its type allows. */
function pickFields(source: unknown, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!source || typeof source !== 'object') return out
  for (const field of fields) if (Object.hasOwn(source, field)) out[field] = (source as Record<string, unknown>)[field]
  return out
}

export async function createLocation(data: {
  name_al: string; name_en?: string; name_uk?: string | null; name_it?: string | null; type: string; slug: string; parent_id?: number | null;
  image_url?: string | null; is_featured?: boolean; display_order?: number
}): Promise<{ error?: string }> {
  await assertPermission('locations.manage')
  const db = createAdminClient()
  const { error } = await db.from('locations').insert(pickFields(data, LOCATION_CREATE_FIELDS))
  if (error) { console.error('createLocation failed', { error }); return { error: 'create_failed' } }
  await expirePublic('locations')
  revalidatePath('/[locale]/admin/locations', 'page')
  return {}
}

export async function updateLocation(
  id: number,
  data: { name_al?: string; name_en?: string; name_uk?: string | null; name_it?: string | null; type?: string; slug?: string; image_url?: string | null; is_featured?: boolean; display_order?: number }
): Promise<{ error?: string }> {
  await assertPermission('locations.manage')
  const db = createAdminClient()
  const { error } = await db.from('locations').update(pickFields(data, LOCATION_UPDATE_FIELDS)).eq('id', id)
  if (error) { console.error('updateLocation failed', { error, id }); return { error: 'update_failed' } }
  await expirePublic('locations')
  // Task 1157: the guest pages' cached listings embed the location's names
  await expirePublic('listings')
  revalidatePath('/[locale]/admin/locations', 'page')
  return {}
}

export async function toggleLocationFeatured(id: number, isFeatured: boolean): Promise<{ error?: string }> {
  await assertPermission('locations.manage')
  const db = createAdminClient()
  const { error } = await db.from('locations').update({ is_featured: isFeatured }).eq('id', id)
  if (error) { console.error('toggleLocationFeatured failed', { error, id }); return { error: 'update_failed' } }
  await expirePublic('locations')
  revalidatePath('/[locale]/admin/locations', 'page')
  return {}
}

export async function deleteLocation(id: number): Promise<{ error?: string }> {
  await assertPermission('locations.manage')
  const db = createAdminClient()
  const { error } = await db.from('locations').delete().eq('id', id)
  if (error) { console.error('deleteLocation failed', { error, id }); return { error: 'delete_failed' } }
  await expirePublic('locations')
  // Task 1157: the guest pages' cached listings embed the location's names
  await expirePublic('listings')
  revalidatePath('/[locale]/admin/locations', 'page')
  return {}
}

// ── Site settings ────────────────────────────────────────────────────────────

// The settings the admin form offers (Task 923 Revision 7, finding S44): a setting outside the list is refused instead of being added to the table. Task 989: the list
// and the check of each value live in `@/modules/admin/lib/settingKeys` (`SETTINGS_FORM_KEYS`); the contacts and the footer switches are saved by `saveFooterShared`.
export async function saveSettings(entries: Record<string, string>): Promise<{ error?: string }> {
  await assertPermission('settings.manage')
  if (!entries || typeof entries !== 'object') return { error: 'validation' }
  for (const [key, value] of Object.entries(entries)) {
    if (!validSettingValue(key, value)) return { error: 'validation' }
  }
  const db = createAdminClient()
  const rows = Object.entries(entries).map(([key, value]) => ({
    key,
    value,
    updated_at: new Date().toISOString(),
  }))
  const { error } = await db
    .from('site_settings')
    .upsert(rows, { onConflict: 'key' })
  if (error) {
    console.error('saveSettings failed', { error })
    return { error: 'save_failed' }
  }
  updateTag(SITE_SETTINGS_CACHE_TAG)
  // Always revalidate the settings page so the admin sees fresh values.
  revalidatePath('/[locale]/admin/settings', 'page')
  // Any setting change may affect layout (header, footer, SEO metadata) —
  // revalidate the full layout for both public and admin surfaces.
  revalidatePath('/', 'layout')
  revalidatePath('/[locale]/admin', 'layout')
  return {}
}

// ── CMS pages ─────────────────────────────────────────────────────────────────

export async function createPage(data: {
  title: string; slug: string; content: PageContent; is_published: boolean
}): Promise<{ error?: string }> {
  await assertPermission('legal.manage')
  const slugResult = validateSlug(data.slug)
  if (!slugResult.ok) return { error: slugResult.reason }
  // R5: a page cannot publish with an empty Albanian body. `data.content` is required on
  // create, so the effective content is always the supplied one — no stored-row read needed.
  if (data.is_published === true && isCmsBodyEmpty(data.content.sq.body)) {
    return { error: 'sq_body_required' }
  }
  const db = createAdminClient()
  const { data: existing } = await db.from('pages').select('id').eq('slug', data.slug).maybeSingle()
  if (existing) return { error: 'slug_already_used' }
  const { error } = await db.from('pages').insert({
    title: data.content.sq.title || data.title,
    slug: data.slug,
    content: data.content,
    is_published: data.is_published,
  })
  if (error) { console.error('createPage failed', { error }); return { error: 'save_error' } }
  await expirePublic('pages')
  revalidatePath('/[locale]/admin/pages', 'page')
  return {}
}

/**
 * Task 990: the languages whose footer holds an enabled link to the page `id` (its stored address), or `transient` when the page or the footer cannot be read
 * (fail closed). The four `site_footer` rows are read with their three lists (Task 989: the social list is one list stored in each row). Called only after
 * `assertPermission('legal.manage')`: a service-role read.
 */
async function footerLocalesLinking(db: ReturnType<typeof createAdminClient>, id: number, storedSlug?: string): Promise<{ locales: string[] } | 'transient'> {
  let slug = storedSlug
  if (slug === undefined) {
    const { data: page, error: pageError } = await db.from('pages').select('id, slug').eq('id', id).maybeSingle()
    if (pageError) { console.error('footerLocalesLinking: page read failed', { error: pageError, id }); return 'transient' }
    if (!page) return { locales: [] }
    slug = page.slug as string
  }
  const { data: rows, error } = await db.from('site_footer').select('locale, nav_links, info_links, social_links')
  if (error) { console.error('footerLocalesLinking: footer read failed', { error }); return 'transient' }
  const address = `/${slug}`
  const locales: string[] = []
  for (const row of rows ?? []) {
    const links = [row.nav_links, row.info_links, row.social_links].flatMap(list => (Array.isArray(list) ? (list as FooterLink[]) : []))
    const linked = links.some(l => l?.enabled === true && typeof l.url === 'string' && l.url.trim().startsWith('/') && normalizeInternalPath(l.url.trim()) === address)
    if (linked) locales.push(row.locale as string)
  }
  return { locales }
}

/**
 * Task 1078: the database refused a page write because an enabled footer link names the page (the trigger `pages_footer_guard`, a footer saved after the check above):
 * `page_in_footer` with the languages read again, `transient` when that read fails; `null` for any other write error.
 */
async function pageInFooterRefusal(db: ReturnType<typeof createAdminClient>, id: number, error: { code?: string; message?: string }): Promise<{ error: string; locales?: string[] } | null> {
  // the message is compared, never returned (SEC-X-SRV-NO-DB-MESSAGE)
  const refusedByTrigger = error.code === '23514' && error.message === 'page_in_footer'
  if (!refusedByTrigger) return null
  const footer = await footerLocalesLinking(db, id)
  return footer === 'transient' ? { error: 'transient' } : { error: 'page_in_footer', locales: footer.locales }
}

export async function updatePage(
  id: number,
  data: { title?: string; slug?: string; content?: PageContent; is_published?: boolean }
): Promise<{ error?: string; locales?: string[] }> {
  await assertPermission('legal.manage')
  if (data.slug !== undefined) {
    const slugResult = validateSlug(data.slug)
    if (!slugResult.ok) return { error: slugResult.reason }
    const db = createAdminClient()
    const { data: existing } = await db.from('pages').select('id').eq('slug', data.slug).neq('id', id).maybeSingle()
    if (existing) return { error: 'slug_already_used' }
  }
  const db = createAdminClient()
  // Task 990: a page an enabled footer link names is not unpublished or renamed (the link would answer 404); a failed read refuses; nothing is written
  if (data.is_published === false || data.slug !== undefined) {
    const { data: stored, error: storedError } = await db.from('pages').select('id, slug').eq('id', id).maybeSingle()
    if (storedError) { console.error('updatePage: page read failed', { error: storedError, id }); return { error: 'transient' } }
    if (stored && (data.is_published === false || data.slug !== stored.slug)) {
      const footer = await footerLocalesLinking(db, id, stored.slug as string)
      if (footer === 'transient') return { error: 'transient' }
      if (footer.locales.length > 0) return { error: 'page_in_footer', locales: footer.locales }
    }
  }
  // R5: a page cannot publish with an empty Albanian body. "Effective" content is the
  // supplied `data.content` when present; when `is_published: true` arrives without
  // `content`, read the row's stored content first — never assume it is non-empty.
  if (data.is_published === true) {
    let sqBody = data.content?.sq?.body
    if (sqBody === undefined) {
      const { data: existingRow } = await db.from('pages').select('content').eq('id', id).maybeSingle()
      const existingContent = existingRow?.content as PageContent | undefined
      sqBody = existingContent?.sq?.body
    }
    if (isCmsBodyEmpty(sqBody)) {
      return { error: 'sq_body_required' }
    }
  }
  const patch: Record<string, unknown> = { ...pickFields(data, ['title', 'slug', 'content', 'is_published']), updated_at: new Date().toISOString() }
  if (data.content?.sq?.title) patch.title = data.content.sq.title
  const { error } = await db.from('pages').update(patch).eq('id', id)
  if (error) {
    const refused = await pageInFooterRefusal(db, id, error)
    if (refused) return refused
    console.error('updatePage failed', { error, id }); return { error: 'save_error' }
  }
  await expirePublic('pages')
  revalidatePath('/[locale]/admin/pages', 'page')
  return {}
}

export async function deletePage(id: number): Promise<{ error?: string; locales?: string[] }> {
  await assertPermission('legal.manage')
  const db = createAdminClient()
  // Task 990: a page an enabled footer link names is not deleted; a failed read refuses (fail closed)
  const footer = await footerLocalesLinking(db, id)
  if (footer === 'transient') return { error: 'transient' }
  if (footer.locales.length > 0) return { error: 'page_in_footer', locales: footer.locales }
  const { error } = await db.from('pages').delete().eq('id', id)
  if (error) {
    const refused = await pageInFooterRefusal(db, id, error)
    if (refused) return refused
    console.error('deletePage failed', { error, id }); return { error: 'delete_error' }
  }
  await expirePublic('pages')
  revalidatePath('/[locale]/admin/pages', 'page')
  return {}
}

// ── User Profile Management ──────────────────────────────────────────────────

export type ProfileType = 'admin' | 'moderator' | 'private' | 'agent' | 'developer'

function profileTypeToDb(type: ProfileType): { role: UserRole; user_type: UserType } {
  switch (type) {
    case 'admin':     return { role: 'admin',     user_type: 'private' }
    case 'moderator': return { role: 'moderator', user_type: 'private' }
    case 'agent':     return { role: 'agent',     user_type: 'agent' }
    case 'developer': return { role: 'user',      user_type: 'developer' }
    default:          return { role: 'user',      user_type: 'private' }
  }
}

function profileTypeFromDb(role: UserRole, user_type: string): ProfileType {
  if (role === 'admin') return 'admin'
  if (role === 'moderator') return 'moderator'
  if (role === 'agent') return 'agent'
  if (user_type === 'developer') return 'developer'
  return 'private'
}

/**
 * The website of a business profile as it may be stored: an https address (a bare host becomes https), or null for nothing.
 * Security (Task 923 Revision 7, S9): the value is later output as a link, so a `javascript:` / `data:` value is refused (`'invalid'`), never stored.
 * Task 956 AC13: the scheme is never asked for. `lero.al`, `https://lero.al` and `http://lero.al` are stored alike as `https://lero.al/` (the `users` CHECK of hardening v8b holds `https://`
 * addresses only, so an `http://` address is read as https, as a bare host is); saving the field again with what the form shows (`lero.al`) stores the same string.
 */
function normalizeWebsite(raw: string | undefined, isBusiness: boolean): string | null | 'invalid' {
  if (!isBusiness || !raw?.trim()) return null
  const safe = safeExternalUrl(raw.trim().replace(/^http:\/\//i, 'https://'), ['https:'])
  // Task 923 R100: the stored address is held to the length the `users` CHECK of hardening v8b allows, measured AFTER normalisation (a bare host gains `https://` and a slash)
  return safe !== null && safe.length <= MAX_PROFILE_WEBSITE_LENGTH ? safe : 'invalid'
}

const COMPANY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Task 994: an agent's company is one of the list. The id comes from the browser, so it is a selector only: it must be an id of the stored form and name a company that is
 * Active or Verified, or the company the account already holds (a Pending, Suspended or Archived company stays on the account it was linked to until staff change it).
 * Returns the id to store, `null` for no company, or `'invalid'`.
 */
async function agentCompanyChoice(db: ReturnType<typeof createAdminClient>, requested: unknown, storedCompanyId: string | null): Promise<string | null | 'invalid'> {
  if (requested === undefined || requested === null) return null
  if (typeof requested !== 'string' || !COMPANY_UUID_RE.test(requested)) return 'invalid'
  if (requested === storedCompanyId) return requested
  const { data, error } = await db.from('companies').select('id, status').eq('id', requested).maybeSingle()
  if (error || !data || !isListedCompanyStatus(data.status)) return 'invalid'
  return requested
}

export async function updateUserProfileFull(
  userId: string,
  data: {
    firstName: string
    lastName?: string
    profileType: ProfileType
    phone: string
    whatsapp?: string
    locationId: number
    companyName?: string
    /** Task 994: an agent's company, a pick from the list (`companies.id`); ignored for every other profile type */
    companyId?: string | null
    companyLogoUrl?: string
    website?: string
    position?: string
    yearStarted?: number | null
    status: 'active' | 'blocked' | 'inactive'
    blockReason?: string
    /** ISO date string for temporary suspension expiry; null = permanent block. Only relevant when status = 'blocked'. */
    suspendedUntil?: string | null
  }
): Promise<{ error?: string }> {
  // The role comes from requireViewer() (Task 923 R44): a blocked, deactivated, deleted or missing account of any role is refused here too.
  const viewer = await requireViewer()
  if (!viewer.ok) return { error: viewer.reason === 'lookup_failed' ? 'Forbidden' : 'Unauthorized' }
  if (viewer.role !== 'admin' && viewer.role !== 'moderator') {
    return { error: 'Forbidden' }
  }
  const me = { id: viewer.userId }
  const myProfile = { role: viewer.role }
  // Task 923 R75: the full profile form needs `users.edit` (a moderator without it cannot save it); the status rule below (R66 (b)) is on top of it
  if (!(await roleHasPermission(viewer.role, 'users.edit'))) return { error: 'Forbidden' }

  // numbers in the stored form only (Task 923 Revision 7, S54)
  if (!isE164(data.phone) || (data.whatsapp && !isE164(data.whatsapp))) return { error: 'invalid_phone' }
  // Task 923 R100: the name and the last name are stored trimmed and at most as long as the `users` CHECK of hardening v8b allows (checked before anything is read or written)
  if (typeof data.firstName !== 'string' || !isProfileNameWithinBound(data.firstName) || !isProfileNameWithinBound(data.lastName)) return { error: 'name_too_long' }
  // Rank (Task 923 Revision 7, finding S44): an administrator account is edited only by an administrator, and only an administrator can make someone one.
  if (!(await actorMayActOn(me.id, userId))) return { error: 'Forbidden' }
  if (data.profileType === 'admin' && myProfile.role !== 'admin') return { error: 'Forbidden' }
  // The arguments of a Server Action come from any caller; the status decides who may sign in (owner decision D9), so it is checked before anything is written.
  // eslint-disable-next-line no-restricted-syntax -- user status, not listing status
  if (data.status !== 'active' && data.status !== 'blocked' && data.status !== 'inactive') return { error: 'invalid_status' }
  // A staff member cannot cut off their own access: the Auth ban would end this very session at once and nobody could undo it from this account.
  // eslint-disable-next-line no-restricted-syntax -- user status, not listing status
  if (userId === me.id && data.status !== 'active') return { error: 'Forbidden' }
  // Task 923 R71 (j): a dated block is saved only with an end that parses and lies in the future. An end in the past used to be saved as "blocked" while the Auth ban
  // was lifted at once (accountAccess.ts), so the screen said blocked and the person could sign in. Checked before anything is read or written.
   
  if (data.status === 'blocked' && data.suspendedUntil != null) {
    const end = typeof data.suspendedUntil === 'string' ? Date.parse(data.suspendedUntil) : Number.NaN
    if (!Number.isFinite(end) || end <= Date.now()) return { error: 'invalid_suspension' }
  }

  const isBusiness = ['agent', 'developer'].includes(data.profileType)
  const website = normalizeWebsite(data.website, isBusiness)
  if (website === 'invalid') return { error: 'invalid_website' }
  // Task 956 F8: the company name and the position are stored only for a business profile, as sent; each is held to the `users` CHECK of hardening v8b, with its own field error
  if (isBusiness && !isProfileCompanyFieldWithinBound(data.companyName)) return { error: 'company_name_too_long' }
  if (isBusiness && !isProfileCompanyFieldWithinBound(data.position)) return { error: 'position_too_long' }
  // Task 923 R100: a company logo is an address on this project's Cloudinary (`isTrustedImageUrl`), as the `users` CHECK of hardening v8b requires. The form only ever sends the
  // address the upload route returned, so another address comes from a hostile request and gets the plain failure answer.
  const companyLogoUrl = isBusiness ? (data.companyLogoUrl || null) : null
  if (companyLogoUrl !== null && !isTrustedImageUrl(companyLogoUrl)) return { error: 'update_failed' }

  const db = createAdminClient()
  const { data: oldUser, error: oldUserError } = await db.from('users').select('role, user_type, status, company_id').eq('id', userId).single()
  if (oldUserError || !oldUser) {
    console.error('updateUserProfileFull: the account could not be read', { code: oldUserError?.code, userId })
    return { error: 'update_failed' }
  }
  // Task 994: an agent's company is one of the list; every other profile type holds none
  const companyChoice = data.profileType === 'agent' ? await agentCompanyChoice(db, data.companyId, (oldUser.company_id as string | null) ?? null) : null
  if (companyChoice === 'invalid') return { error: 'invalid_company' }
  // Task 923 R66 (b): deactivating or reactivating an account needs `users.soft_delete` on every path, as deactivateUser / reactivateUser do. This form used to set
  // `inactive` (and lift it) for any moderator, so the permission could be skipped by going through the full profile form.
  // eslint-disable-next-line no-restricted-syntax -- user status, not listing status
  if (oldUser.status !== data.status && (data.status === 'inactive' || oldUser.status === 'inactive')) {
    if (!(await hasPermission('users.soft_delete').catch(() => false))) return { error: 'Forbidden' }
  }

  const update: Record<string, unknown> = {
    name: data.firstName.trim(),
    last_name: data.lastName?.trim() ?? null,
    phone: data.phone,
    whatsapp: data.whatsapp || null,
    location_id: data.locationId,
    status: data.status,
    block_reason: data.status === 'blocked' ? (data.blockReason ?? null) : null,
    suspended_until: data.status === 'blocked' ? (data.suspendedUntil ?? null) : null,
    company_name: isBusiness ? (data.companyName ?? null) : null,
    company_id: companyChoice,
    company_logo_url: companyLogoUrl,
    website,
    position: isBusiness ? (data.position ?? null) : null,
    year_started: isBusiness ? (data.yearStarted ?? null) : null,
  }

  const canChangeRole = await roleHasPermission(myProfile.role as string, 'users.change_role')
  if (canChangeRole) {
    const { role, user_type } = profileTypeToDb(data.profileType)
    update.role = role
    update.user_type = user_type

    if (oldUser) {
      const oldType = profileTypeFromDb(oldUser.role as UserRole, oldUser.user_type)
      if (oldType !== data.profileType) {
        // Task 923 R71 (c): a PostgREST error is RETURNED, never thrown, so a try / catch around the call never saw it and the audit row was lost silently
        const { error: logError } = await db.from('user_change_log').insert({
          user_id: userId,
          changed_by: me.id,
          field_name: 'profile_type',
          old_value: oldType,
          new_value: data.profileType,
        })
        if (logError) console.error('updateUserProfileFull: user_change_log insert failed', { userId, changedBy: me.id, code: logError.code })
      }
    }
  }

  const { error } = await db.from('users').update(update).eq('id', userId)
  if (error) {
    console.error('updateUserProfileFull failed', { error, userId })
    return { error: 'update_failed' }
  }

  // Write status change history if status changed
  if (oldUser && oldUser.status !== data.status) {
    const { error: historyError } = await db.from('user_status_history').insert({
      user_id: userId,
      old_status: oldUser.status,
      new_status: data.status,
      reason: data.status === 'blocked' ? (data.blockReason ?? null) : null,
      changed_by: me.id,
    })
    if (historyError) console.error('updateUserProfileFull: user_status_history insert failed', { userId, changedBy: me.id, code: historyError.code })
  }

  // Access follows the saved status in Supabase Auth (owner decision D9): a blocked / inactive account is banned at once, an active one is unbanned. The status
  // is saved first, so the database already refuses the account's writes; if the ban cannot be set the administrator is told, never shown a success.
  const access = await syncAccountAccess(userId, data.status, update.suspended_until)

  revalidatePath('/[locale]/admin/users/[id]', 'page')
  revalidatePath('/[locale]/admin/users', 'page')
  return access.ok ? {} : { error: 'access_sync_failed' }
}

export async function createAdminUser(data: {
  firstName: string
  lastName?: string
  email: string
  profileType: ProfileType
  phone: string
  whatsapp?: string
  locationId: number
  companyName?: string
  /** Task 994: an agent's company, a pick from the list; ignored for every other profile type */
  companyId?: string | null
  website?: string
  position?: string
  yearStarted?: number | null
}): Promise<{ userId?: string; error?: string }> {
  // Task 956 F13: a caller without `users.create` is answered with the code the banner translates (`forbidden`), not a thrown error the form never catches; the Auth admin API is not reached
  if (!(await hasPermission('users.create'))) return { error: 'forbidden' }
  if (!isE164(data.phone) || (data.whatsapp && !isE164(data.whatsapp))) return { error: 'invalid_phone' }
  // Task 923 R100: the name and the last name are stored trimmed and at most as long as the `users` CHECK of hardening v8b allows; checked before the Auth account is created
  if (typeof data.firstName !== 'string' || !isProfileNameWithinBound(data.firstName) || !isProfileNameWithinBound(data.lastName)) return { error: 'name_too_long' }
  // only an administrator creates an administrator account (Task 923 Revision 7, finding S44)
  if (data.profileType === 'admin') {
    const viewer = await requireViewer()
    if (!viewer.ok || viewer.role !== 'admin') return { error: 'forbidden' }
  }
  // Task 923 R71 (b): a moderator or administrator account is a role change, so it needs `users.change_role` as well (updateUserProfileFull already asks for it). `users.create`
  // alone used to be enough to make a moderator account.
  if (data.profileType === 'admin' || data.profileType === 'moderator') {
    if (!(await hasPermission('users.change_role').catch(() => false))) return { error: 'forbidden' }
  }
  const isBusiness = ['agent', 'developer'].includes(data.profileType)
  const website = normalizeWebsite(data.website, isBusiness)
  if (website === 'invalid') return { error: 'invalid_website' }
  // Task 956 F8: as in updateUserProfileFull, checked before the Auth account is created
  if (isBusiness && !isProfileCompanyFieldWithinBound(data.companyName)) return { error: 'company_name_too_long' }
  if (isBusiness && !isProfileCompanyFieldWithinBound(data.position)) return { error: 'position_too_long' }
  const db = createAdminClient()
  const { role, user_type } = profileTypeToDb(data.profileType)
  // Task 994: an agent's company is one of the list, checked before the Auth account is created
  const companyChoice = data.profileType === 'agent' ? await agentCompanyChoice(db, data.companyId, null) : null
  if (companyChoice === 'invalid') return { error: 'invalid_company' }

  // Task 923 R159 (R66 (i), owner D93): a staff-made account is created by an invitation. The e-mailed link signs the person in and opens the set-password page; no temporary password exists.
  const { data: authData, error: authError } = await db.auth.admin.inviteUserByEmail(data.email, {
    data: { name: data.firstName.trim() },
    redirectTo: trustedRedirectUrl(`${trustedAppOrigin(null)}/auth/callback?next=/sq/auth/reset-password`),
  })

  if (authError) {
    console.error('createAdminUser auth failed', { error: authError })
    const msg = authError.message.toLowerCase()
    if (msg.includes('already') || msg.includes('exists')) return { error: 'email_already_exists' }
    return { error: 'create_failed' }
  }

  const { error: profileError } = await db.from('users').upsert({
    id: authData.user.id,
    name: data.firstName.trim(),
    last_name: data.lastName?.trim() ?? null,
    phone: data.phone,
    whatsapp: data.whatsapp || null,
    role,
    user_type,
    location_id: data.locationId,
    // eslint-disable-next-line no-restricted-syntax -- UserStatus initial value in user upsert, not ListingStatus; applyListingTransition not applicable here
    status: 'active',
    is_verified: false,
    company_name: isBusiness ? (data.companyName ?? null) : null,
    company_id: companyChoice,
    website,
    position:     isBusiness ? (data.position ?? null) : null,
    year_started: isBusiness ? (data.yearStarted ?? null) : null,
  })

  if (profileError) {
    console.error('createAdminUser profile failed', { error: profileError })
    await db.auth.admin.deleteUser(authData.user.id).catch(() => {})
    return { error: 'create_profile_failed' }
  }

  revalidatePath('/[locale]/admin/users', 'page')
  return { userId: authData.user.id }
}

export async function deactivateUser(userId: string, reason: string): Promise<{ error?: string }> {
  const allowed = await hasPermission('users.soft_delete').catch(() => false)
  if (!allowed) return { error: 'forbidden' }
  if (!reason.trim()) return { error: 'reason_required' }
  const me = await getUser()
  if (!me) return { error: 'Unauthorized' }
  if (!(await actorMayActOn(me.id, userId))) return { error: 'forbidden' }
  // A staff member cannot cut off their own access (the Auth ban would end this session at once).
  if (userId === me.id) return { error: 'forbidden' }

  const db = createAdminClient()
  const { data: current } = await db.from('users').select('status').eq('id', userId).single()
  // eslint-disable-next-line no-restricted-syntax -- user status, not listing status
  const { error } = await db.from('users').update({ status: 'inactive' }).eq('id', userId)
  if (error) { console.error('deactivateUser failed', { error, userId }); return { error: 'update_failed' } }

  // Task 923 R71 (c): the audit row's error is read (it is returned, never thrown) and logged with the ids
  const { error: historyError } = await db.from('user_status_history').insert({
    user_id: userId,
    old_status: current?.status ?? null,
    new_status: 'inactive',
    reason: reason.trim(),
    changed_by: me.id,
  })
  if (historyError) console.error('deactivateUser: user_status_history insert failed', { userId, changedBy: me.id, code: historyError.code })

  // A deactivated account has no access (owner decision D9): ban it in Auth now that the status is saved.
  const access = await syncAccountAccess(userId, 'inactive', null)

  revalidatePath('/[locale]/admin/users/[id]', 'page')
  revalidatePath('/[locale]/admin/users', 'page')
  return access.ok ? {} : { error: 'access_sync_failed' }
}

export async function reactivateUser(userId: string, reason: string): Promise<{ error?: string }> {
  const allowed = await hasPermission('users.soft_delete').catch(() => false)
  if (!allowed) return { error: 'forbidden' }
  if (!reason.trim()) return { error: 'reason_required' }
  const me = await getUser()
  if (!me) return { error: 'Unauthorized' }
  if (!(await actorMayActOn(me.id, userId))) return { error: 'forbidden' }

  const db = createAdminClient()
  const { data: current } = await db.from('users').select('status').eq('id', userId).single()
  // eslint-disable-next-line no-restricted-syntax -- user status, not listing status
  const { error } = await db.from('users').update({ status: 'active' }).eq('id', userId)
  if (error) { console.error('reactivateUser failed', { error, userId }); return { error: 'update_failed' } }

  // Task 923 R71 (c): the audit row's error is read (it is returned, never thrown) and logged with the ids
  const { error: historyError } = await db.from('user_status_history').insert({
    user_id: userId,
    old_status: current?.status ?? null,
    new_status: 'active',
    reason: reason.trim(),
    changed_by: me.id,
  })
  if (historyError) console.error('reactivateUser: user_status_history insert failed', { userId, changedBy: me.id, code: historyError.code })

  // Reactivation lifts the Auth ban set by a block or a deactivation (owner decision D9).
  const access = await syncAccountAccess(userId, 'active', null)

  revalidatePath('/[locale]/admin/users/[id]', 'page')
  revalidatePath('/[locale]/admin/users', 'page')
  return access.ok ? {} : { error: 'access_sync_failed' }
}

export async function hardDeleteUser(userId: string): Promise<{ error?: string }> {
  const allowed = await hasPermission('users.hard_delete').catch(() => false)
  if (!allowed) return { error: 'forbidden' }
  const me = await getUser()
  if (!me) return { error: 'Unauthorized' }
  // Task 923 R71 (h): the rank rule passes for an administrator's own id, so the only check left was no check: nobody deletes their own account from the panel
  if (userId === me.id) return { error: 'forbidden' }
  // The rank rule reads the actor's role in the same query as the target's; an unknown role refuses (Task 923 R71 (h)).
  const rank = await rankCheck(me.id, userId)
  if (!rank.allowed || !rank.actorRole) return { error: 'forbidden' }

  // Task 923 R142: one complete deletion for every role and path (owner decision D30): the account, its listings and their files go, nothing is archived first.
  const result = await deleteAccount(userId, { reason: 'staff' })
  if (!result.ok) return { error: 'delete_failed' }

  // Task 964 R1-2: the cascade of the account deletion removed the person's listings, so they leave the sitemap files at once (never after a refused deletion)
  updateTag(PUBLIC_LISTINGS_CACHE_TAG)
  // Task 1157: the guest pages' cached listings expire with it
  await expirePublic('listings')
  revalidatePath('/[locale]/admin/users', 'page')
  revalidatePath('/[locale]/admin/listings', 'page')
  return {}
}

export async function removeUserAvatar(userId: string): Promise<{ error?: string }> {
  const actor = await resolveAdminActor('users.edit')
  if (!(await actorMayActOn(actor.userId, userId))) return { error: 'forbidden' }
  const db = createAdminClient()
  const { error } = await db.from('users').update({ avatar_url: null }).eq('id', userId)
  if (error) {
    console.error('removeUserAvatar failed', { error, userId })
    return { error: 'delete_failed' }
  }
  revalidatePath('/[locale]/admin/users/[id]', 'page')
  return {}
}

export async function addLocation(data: {
  name_al: string
  region_id: number
}): Promise<{ id?: number; error?: string }> {
  // Task 923 R66 (c): a write to `locations` needs `locations.manage` on every path; this one used to ask only for a staff role
  await assertPermission('locations.manage')
  const db = createAdminClient()
  const slug = `${data.name_al.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${Date.now()}`

  const { data: loc, error } = await db
    .from('locations')
    .insert({ name_al: data.name_al, type: 'city', slug, parent_id: data.region_id, region_id: data.region_id })
    .select('id')
    .single()

  if (error) {
    console.error('addLocation failed', { error })
    return { error: 'add_failed' }
  }
  await expirePublic('locations')

  revalidatePath('/[locale]/admin/users', 'page')
  return { id: loc.id }
}

export async function approveLocationRequest(
  userId: string,
  locationId: number
): Promise<{ error?: string }> {
  await assertAdminAccess('locations.manage')
  const db = createAdminClient()
  const { error } = await db
    .from('users')
    .update({ location_id: locationId, location_request: null })
    .eq('id', userId)

  if (error) {
    console.error('approveLocationRequest failed', { error, userId })
    return { error: 'confirm_failed' }
  }

  revalidatePath('/[locale]/admin/users/[id]', 'page')
  revalidatePath('/[locale]/admin/users', 'page')
  revalidatePath('/[locale]/admin', 'page')
  return {}
}

export async function rejectLocationRequest(userId: string): Promise<{ error?: string }> {
  await assertAdminAccess('locations.manage')
  const db = createAdminClient()
  const { error } = await db.from('users').update({ location_request: null }).eq('id', userId)

  if (error) {
    console.error('rejectLocationRequest failed', { error, userId })
    return { error: 'reject_failed' }
  }

  revalidatePath('/[locale]/admin/users/[id]', 'page')
  revalidatePath('/[locale]/admin/users', 'page')
  revalidatePath('/[locale]/admin', 'page')
  return {}
}

// ── Support tickets ───────────────────────────────────────────────────────────

const FULL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function searchUsersForPicker(query: string): Promise<{
  id: string; name: string | null; last_name: string | null; phone: string | null;
  role: string; status: string | null; company_name: string | null;
}[]> {
  await assertAdminAccess('page.support')     // Task 1007: the picker is read by the support page, so a moderator needs the page switched on too
  await assertAdminAccess('support.manage')   // the picker belongs to the support tickets (it finds the requester and the reported user)
  const q = query.trim()
  if (q.length < 2) return []
  const db = createAdminClient()

  if (FULL_UUID.test(q)) {
    const { data } = await db
      .from('users')
      .select('id, name, last_name, phone, role, status, company_name')
      .eq('id', q)
      .is('deleted_at', null)
      .limit(1)
    return data ?? []
  }

  const { data } = await db
    .from('users')
    .select('id, name, last_name, phone, role, status, company_name')
    .is('deleted_at', null)
    .or(orContains(['name', 'last_name', 'phone', 'company_name'], q))
    .order('name', { ascending: true })
    .limit(8)
  return data ?? []
}

// sq-fallback strings for the `title`/`body` columns (Owner decision 2, Task 319).
// The viewer-locale rendering comes from `notifications.support_*` template keys
// (messages/{sq,en,uk,it}.json), resolved at render time by NotificationItem.
const SUPPORT_NOTIFY_SQ = {
  created_title: 'Ankesë për llogarinë tuaj',
  created_body: 'Administratori ka hapur një ankesë lidhur me llogarinë tuaj. Ekipi ynë do ta shqyrtojë.',
  resolved_title: 'Çështja juaj u zgjidh',
  resolved_body: 'Ankesa lidhur me llogarinë tuaj u shqyrtua dhe u zgjidh nga ekipi ynë.',
  closed_title: 'Çështja juaj u mbyll',
  closed_body: 'Ankesa lidhur me llogarinë tuaj u mbyll nga ekipi ynë.',
}

const VALID_TICKET_TYPES = ['support', 'user_complaint'] as const

const VALID_COMPLAINT_TYPES = [
  'fraud_or_scam', 'fake_listing_or_profile', 'harassment_or_abuse',
  'inappropriate_content', 'spam', 'payment_or_deposit_issue',
  'duplicate_or_impersonation', 'other',
] as const

export async function createSupportTicket({
  ticketType,
  requesterUserId,
  reportedUserId,
  complaintType,
  subject,
  reason,
}: {
  ticketType: string
  requesterUserId: string
  reportedUserId?: string
  complaintType?: string
  subject: string
  reason: string
}): Promise<{ id?: string; error?: string }> {
  const actor = await resolveAdminActor('support.manage')
  if (!(VALID_TICKET_TYPES as readonly string[]).includes(ticketType)) return { error: 'ticket_type_invalid' }
  if (!requesterUserId.trim()) return { error: 'requester_required' }
  if (ticketType === 'user_complaint') {
    if (!reportedUserId?.trim()) return { error: 'reported_required' }
    if (!complaintType?.trim()) return { error: 'complaint_type_required' }
    if (!(VALID_COMPLAINT_TYPES as readonly string[]).includes(complaintType)) return { error: 'complaint_type_invalid' }
  }
  if (!subject.trim()) return { error: 'subject_required' }
  if (!reason.trim()) return { error: 'reason_required' }

  const db = createAdminClient()

  // Verify required users exist
  const userIdsToCheck = [requesterUserId]
  if (ticketType === 'user_complaint' && reportedUserId) userIdsToCheck.push(reportedUserId)
  const { data: users } = await db.from('users').select('id').in('id', userIdsToCheck)
  const foundIds = (users ?? []).map(u => u.id)
  if (!foundIds.includes(requesterUserId)) return { error: 'requester_not_found' }
  if (ticketType === 'user_complaint' && reportedUserId && !foundIds.includes(reportedUserId)) {
    return { error: 'reported_not_found' }
  }

  const insertData: Record<string, unknown> = {
    user_id: requesterUserId,
    subject: subject.trim(),
    reason: reason.trim(),
    created_by_admin_id: actor.userId,
    ticket_type: ticketType,
    status: 'open',
  }
  if (ticketType === 'user_complaint') {
    insertData.reported_user_id = reportedUserId
    insertData.complaint_type = complaintType
  }

  const { data: ticket, error } = await db
    .from('support_tickets')
    .insert(insertData)
    .select('id')
    .single()

  if (error || !ticket) {
    console.error('createSupportTicket failed', { error })
    return { error: 'create_failed' }
  }

  // Record creation event
  try {
    await db.from('support_ticket_events').insert({
      ticket_id: ticket.id,
      actor_user_id: actor.userId,
      actor_role: actor.role,
      event_type: 'created',
      new_status: 'open',
      note: reason.trim(),
    })
  } catch {}

  // Notify the reported user (user_complaint only)
  if (ticketType === 'user_complaint' && reportedUserId) try {
    await createNotification({
      userId: reportedUserId,
      type: 'support_reply',
      templateId: 'support_created',
      templateParams: {},
      title: SUPPORT_NOTIFY_SQ.created_title,
      body: SUPPORT_NOTIFY_SQ.created_body,
    })
  } catch {}

  revalidatePath('/[locale]/admin/support', 'page')
  return { id: ticket.id }
}

const VALID_TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const
export async function updateTicketStatus(
  ticketId: string,
  newStatus: string,
  note?: string,
): Promise<{ error?: string }> {
  if (!(VALID_TICKET_STATUSES as readonly string[]).includes(newStatus)) {
    return { error: 'invalid_status' }
  }
  const actor = await resolveAdminActor('support.manage')
  const db = createAdminClient()

  const { data: ticket, error: fetchError } = await db
    .from('support_tickets')
    .select('status, reported_user_id')
    .eq('id', ticketId)
    .single()

  if (fetchError || !ticket) return { error: 'not_found' }
  if (ticket.status === newStatus) return {}

  /* eslint-disable no-restricted-syntax */ // support_tickets status, not listing status
  const { error } = await db
    .from('support_tickets')
    .update({ status: newStatus })
    .eq('id', ticketId)
  /* eslint-enable no-restricted-syntax */

  if (error) {
    console.error('updateTicketStatus failed', { error, ticketId })
    return { error: 'update_failed' }
  }

  // Record status change event
  try {
    await db.from('support_ticket_events').insert({
      ticket_id: ticketId,
      actor_user_id: actor.userId,
      actor_role: actor.role,
      event_type: 'status_changed',
      old_status: ticket.status,
      new_status: newStatus,
      note: note?.trim() || null,
    })
  } catch {}

  // Notify reported user when ticket is resolved or closed
  if (ticket.reported_user_id && (newStatus === 'resolved' || newStatus === 'closed')) {
    try {
      await createNotification({
        userId: ticket.reported_user_id,
        type: 'report_outcome',
        templateId: newStatus === 'resolved' ? 'support_resolved' : 'support_closed',
        templateParams: {},
        title: newStatus === 'resolved' ? SUPPORT_NOTIFY_SQ.resolved_title : SUPPORT_NOTIFY_SQ.closed_title,
        body: newStatus === 'resolved' ? SUPPORT_NOTIFY_SQ.resolved_body : SUPPORT_NOTIFY_SQ.closed_body,
      })
    } catch {}
  }

  revalidatePath('/[locale]/admin/support', 'page')
  return {}
}
