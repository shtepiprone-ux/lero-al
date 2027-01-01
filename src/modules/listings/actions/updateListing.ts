'use server'

import { revalidatePath, updateTag } from 'next/cache'
import { PUBLIC_LISTINGS_CACHE_TAG } from '@/modules/listings/lib/cacheTags'
import { expirePublic } from '@/lib/cache/publicData'
import { createClient } from '@/lib/supabase/server'
import { getUser } from '@/lib/auth/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getBlockedError } from '@/lib/auth/blockCheck'
import { requireViewer } from '@/lib/auth/requireViewer'
import { roleHasPermission } from '@/lib/auth/permissions'
import { listingSchema } from '@/modules/listings/validations'
import type { ListingImage } from '@/modules/listings/components/ImageUpload'
import type { ListingInput } from '@/modules/listings/validations'
import { checkEditPermission } from '@/modules/listings/domain/listingPermissions'
import { computeNextPriceOld } from '@/modules/listings/domain/priceOld'
import { isListingVisible } from '@/modules/listings/domain/listingSemanticHelpers'
import type { ListingStatus } from '@/types/database'
import { routing } from '@/i18n/routing'
import { deleteListingPhotos, verifyListingPhotos } from '@/lib/media/listingPhoto'
import { isValidImagePayload, parseR2ListingPhotoUrl } from '@/lib/uploads/imageUrl'
import { applyListingTransitionByStatus } from '@/modules/listings/actions/applyListingTransition'

interface UpdateListingPayload extends ListingInput {
  images: ListingImage[]
}

/**
 * The optional columns the listing form sends (`ListingFormShell.tsx`, `submitPayload`). postgrest-js drops a key whose value is `undefined` (`@supabase/postgrest-js/dist/index.mjs:264`), so a field the
 * person emptied kept its stored value and a parking kind changed from underground kept its floor (`listings_parking_floor_check`). Each is written as `null` when the payload leaves it empty
 * (Review 4 F28, owner decision O957-13: "Clear in the database"); `purchase_conditions` is an array and empties to `[]`. A column the form never sends (`is_premium`, `lat`, `lng`) is not listed
 * here and so is not touched, and `multi_storey_building` (a nullable column; the form always sends a boolean, `types/form.ts:29`) keeps its value.
 */
const FORM_OPTIONAL_COLUMNS = [
  'description', 'condition', 'wall_type', 'heating', 'parking_type', 'parking_floor', 'rooms', 'bedrooms', 'bathrooms', 'toilets', 'area_gross', 'area_net',
  'floor', 'total_floors', 'land_legal_status', 'land_zoning', 'land_development_potential', 'offer_type', 'year_built', 'location_id', 'address',
] as const satisfies readonly (keyof ListingInput)[]

/**
 * The property type and the currency of a listing must be ACTIVE rows of their catalogues (Task 923 R100), the way the cabinet checks the preferred currency
 * (`updateCabinetProfile`): hardening v8b's CHECKs accept nothing else, so a value the staff switched off is refused here with a fixed code, never with the database's own
 * message. Both catalogues are public tables, read with the caller's own session. A catalogue that cannot be read refuses: nothing is written on a guess. A catalogue
 * with no active row at all has nothing to check against and lets the database decide. The same check, with the same answers, is in `createListing`.
 */
async function catalogueRefusal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  propertyType: string,
  currency: string,
): Promise<'invalid_property_type' | 'invalid_currency' | null> {
  const [types, currencies] = await Promise.all([
    supabase.from('property_types').select('slug').eq('is_active', true),
    supabase.from('currencies').select('code').eq('is_active', true),
  ])
  if (types.error) console.error('updateListing: the property types could not be read', { code: types.error.code })
  if (currencies.error) console.error('updateListing: the currencies could not be read', { code: currencies.error.code })
  if (types.error) return 'invalid_property_type'
  if (currencies.error) return 'invalid_currency'
  const activeTypes = new Set((types.data ?? []).map((r) => r.slug as string))
  if (activeTypes.size > 0 && !activeTypes.has(propertyType)) return 'invalid_property_type'
  const activeCurrencies = new Set((currencies.data ?? []).map((r) => r.code as string))
  if (activeCurrencies.size > 0 && !activeCurrencies.has(currency)) return 'invalid_currency'
  return null
}

export async function updateListing(
  listingId: string,
  payload: UpdateListingPayload,
): Promise<{ slug: string; status: ListingStatus } | { error: string }> {
  const user = await getUser()
  if (!user) return { error: 'unauthenticated' }
  const blockError = await getBlockedError(user.id)
  if (blockError) return { error: blockError }

  const supabase = await createClient()

  const { data: existing } = await supabase
    .from('listings')
    .select('id, slug, user_id, status, price, price_old, currency')
    .eq('id', listingId)
    .single()

  if (!existing) return { error: 'not_found' }

  // Fetch role only when the caller is not the owner (avoids unnecessary query for owners)
  // The role comes from requireViewer() (Task 923 R44); a failed lookup gives no role, so no staff right.
  let userRole: string | null = null
  if (existing.user_id !== user.id) {
    const viewer = await requireViewer()
    userRole = viewer.ok ? viewer.role : null
  }

  const check = checkEditPermission(user.id, {
    user_id: existing.user_id,
    status: existing.status as ListingStatus,
  }, userRole)

  if (!check.ok) return { error: check.reason }

  // Who writes (Task 923 R71 (e), R69 (a)): the owner keeps the session's client. A staff member editing ANOTHER person's listing writes with the service role,
  // here, after the permission check above: the row-level policies speak for the owner, so a staff edit through the session was refused silently (the images) and,
  // once the staff write policy on listings is narrowed to reading, would be refused for the listing row too.
  const isOwner = existing.user_id === user.id
  // Task 923 R75: a moderator editing ANOTHER person's listing needs the `listings.moderate` key (an administrator holds every key)
  if (!isOwner && !(await roleHasPermission(userRole ?? '', 'listings.moderate'))) return { error: 'forbidden' }
  const writer = isOwner ? supabase : createAdminClient()

  const parsed = listingSchema.safeParse(payload)
  if (!parsed.success) return { error: 'validation_failed' }
  // an image address from the browser is output in <img src> on public pages: only a photo in the folder of the LISTING OWNER is accepted, also when staff edit it
  // (Task 923 Revision 7, S21; Task 957); one whose path names a listing must name this one (Task 1278)
  if (!isValidImagePayload(payload.images, existing.user_id, existing.id as string)) return { error: 'invalid_image' }
  const refusal = await catalogueRefusal(supabase, parsed.data.property_type, parsed.data.currency)
  if (refusal) return { error: refusal }

  // An R2 photo that is not on the listing yet is read back before anything is written (Task 1038): both objects exist, are small enough, are of the type of their extension and really are
  // that image, in the folder of the LISTING OWNER. A photo the listing already holds was checked when it was attached. A failed read of the current photos refuses.
  const r2Urls = payload.images.map((img) => img.url).filter((url) => parseR2ListingPhotoUrl(url) !== null)
  if (r2Urls.length > 0) {
    const { data: current, error: currentError } = await writer.from('listing_images').select('url').eq('listing_id', listingId)
    if (currentError || !current) {
      console.error('Failed to read listing images', { error: currentError, listingId })
      return { error: 'images_failed' }
    }
    const held = new Set(current.map((row) => row.url))
    if (!(await verifyListingPhotos(r2Urls.filter((url) => !held.has(url)), existing.user_id))) return { error: 'images_invalid' }
  }

  // Moderation of an edit (Task 923 R74, owner decision D53): the OWNER's edit of an ACTIVE listing is published only after staff approve it. The listing moves to
  // `pending` FIRST, through the one status gateway (its compare-and-set holds, R67 (e)), and only then is the content written, so no moment exists in which new content
  // is visible. A failed move writes nothing and returns `transition_failed`; a content write that fails afterwards leaves the listing `pending` (it never goes back to
  // `active` by itself). At any other status the edit is saved with the status unchanged and no transition; a staff edit keeps the status too.
  let resultingStatus = existing.status as ListingStatus
  if (isOwner && isListingVisible(existing.status as ListingStatus)) {
    // the source `edit_moderation` is what lets an owner's edit reach `pending`: the owner may not choose that status (O957-10), the server moves the listing (D53)
    const moved = await applyListingTransitionByStatus(listingId, 'pending', { userId: user.id, role: null, source: 'edit_moderation' })
    if (!moved.ok) {
      console.error('updateListing: the move to review failed, nothing was written', { listingId, reason: moved.reason })
      return { error: 'transition_failed' }
    }
    resultingStatus = moved.nextStatus
  }

  const { error: updateError } = await writer
    .from('listings')
    .update({
      ...parsed.data,
      ...Object.fromEntries(FORM_OPTIONAL_COLUMNS.map(column => [column, parsed.data[column] ?? null])),
      purchase_conditions: parsed.data.purchase_conditions ?? [],
      // price_old is server-owned (Sprint 88 D88-2/D88-3): a client value never reaches the DB.
      price_old: computeNextPriceOld({
        prev: { price: existing.price, priceOld: existing.price_old, currency: existing.currency },
        next: { price: parsed.data.price, currency: parsed.data.currency },
      }),
    })
    .eq('id', listingId)

  if (updateError) {
    console.error('Failed to update listing', { error: updateError, listingId })
    return { error: 'update_failed' }
  }

  // Task 964 R1-2: the row was written, so `updated_at` (and the slug) a sitemap shows changed: the sitemap files expire at once, never after a refused or failed write
  updateTag(PUBLIC_LISTINGS_CACHE_TAG)
  // Task 1157: the guest pages' cached listings expire with it
  await expirePublic('listings')

  // Capture the old image rows before wiping: their URLs feed the H.5 Cloudinary cleanup below, and the whole rows restore the gallery if the new rows cannot be
  // written (Task 923 R67 (a)). A failed read refuses before anything is deleted: without the old rows a failure could not be undone.
  const { data: oldImages, error: oldImagesError } = await writer
    .from('listing_images')
    .select('*')
    .eq('listing_id', listingId)
  if (oldImagesError || !oldImages) {
    console.error('Failed to read listing images', { error: oldImagesError, listingId })
    return { error: 'images_failed' }
  }
  const oldUrls = oldImages.map(i => i.url)

  const { error: deleteError } = await writer.from('listing_images').delete().eq('listing_id', listingId)
  if (deleteError) {
    console.error('Failed to clear listing images', { error: deleteError, listingId })
    return { error: 'images_failed' }
  }

  if (payload.images.length > 0) {
    const imageRows = payload.images.map(img => ({
      listing_id: listingId,
      url: img.url,
      is_cover: img.is_cover,
      order: img.order,
    }))
    const { error: imgError } = await writer.from('listing_images').insert(imageRows)
    if (imgError) {
      console.error('Failed to update listing images', { error: imgError, listingId })
      // The gallery was emptied above: put the previous rows back, run NO Cloudinary cleanup (the files the old rows point at must stay), and report the failure.
      if (oldImages.length > 0) {
        const { error: restoreError } = await writer.from('listing_images').insert(oldImages)
        if (restoreError) console.error('Failed to restore listing images', { error: restoreError, listingId, rows: oldImages.length })
      }
      // Task 1157: a guest read while the gallery was empty would stay cached for an hour: the cached listings expire again once the old rows are back
      await expirePublic('listings')
      return { error: 'images_failed' }
    }
  }

  // Task 1157: the gallery is written after the first expiry above, so a guest read in between could cache the listing without its photos: they expire again
  await expirePublic('listings')

  // H.5: delete the files of images that are no longer in the listing (a Cloudinary asset, or both objects of an R2 photo and then their CDN purge, Task 1038).
  // New images are now in DB — the reference check of the delete will skip any that are re-used.
  // DB update is fully committed before any delete (order enforced by await above).
  const newUrlSet = new Set(payload.images.map(i => i.url))
  const orphanedUrls = oldUrls.filter(url => !newUrlSet.has(url))

  if (orphanedUrls.length > 0) {
    const cleanup = await deleteListingPhotos(orphanedUrls, 'listing_image_removed').catch(err => ({ errors: [err] }))
    for (const err of cleanup.errors) console.error('[updateListing] image cleanup failed:', err)
  }

  // Invalidate the listing detail page AND the public listings index for every
  // active locale so that navigating back shows updated price/title immediately.
  // Also invalidate /cabinet so the SSR snapshot picks up the new cover image
  // (realtime UPDATE events only carry scalar fields, never joined relations).
  for (const locale of routing.locales) {
    revalidatePath(`/${locale}/listings/${existing.slug}`, 'page')
    revalidatePath(`/${locale}/listings`, 'page')
  }
  revalidatePath('/cabinet')

  return { slug: existing.slug, status: resultingStatus }
}
