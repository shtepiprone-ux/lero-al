/**
 * GET /api/cron/r2-cleanup — Task 1278, daily `15 6 * * *` (vercel.json).
 *
 * Deletes from R2 the listing photos no row names: a photo uploaded to a form that was never saved, and one whose delete failed. In this order:
 *  1. The caller: `verifyCronRequest`. 2. The listing of the photos in the listing bucket: from a random key to the end, then from the beginning up to that key, at most 50 pages, so no
 *  set of files that are kept or skipped hides the rest; an unreadable page → 500 `storage_unreadable`, nothing is deleted. 3. The photos are grouped by folder; only a folder whose newest
 *  object is over 7 days old is a candidate (a form is filled in and saved long before that). 4. Every `listing_images.url` on the media host, 500 a page, by id; a read that fails, or no
 *  row at all, deletes nothing. 5. At most 100 photos no row names go to `deleteListingPhotos`, which checks every table again, follows `CLOUDINARY_DELETE_MODE`, deletes both objects and
 *  purges the CDN. 6. One line and the answer: counts only, no key and no id.
 * The job is idempotent: what a run leaves in the bucket, a later run finds again; a purge that failed is counted in `errors` and is not repeated (O1038-5). Vercel does not retry a failed
 * run and may start one twice (/docs/cron-jobs/manage-cron-jobs).
 *
 * Authentication: Vercel injects Authorization: Bearer ${CRON_SECRET}; an unset secret refuses every call (401).
 */
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { monitorCronJob } from '@/lib/cron/monitorCronJob'
import { verifyCronRequest } from '@/lib/cron/verifyCronRequest'
import { deleteListingPhotos } from '@/lib/media/listingPhoto'
import { listPhotoPage, publicUrl } from '@/lib/media/r2'
import { createAdminClient } from '@/lib/supabase/admin'
import { MEDIA_HOST, parseR2ListingPhotoUrl } from '@/lib/uploads/imageUrl'

/** a photo is a candidate only when its newest object is older than this */
const MIN_AGE_MS = 7 * 86_400_000
const MAX_PAGES = 50
const ROWS_PER_READ = 500
const MAX_DELETES = 100
/** the `like` pattern of a row on the media host: made from a constant of the code, never from anyone's text */
const ON_MEDIA_HOST = `https://${MEDIA_HOST}/%`

interface Photo {
  ext: 'webp' | 'jpg'
  /** when the newest of the photo's two objects was written, ms */
  newest: number
}

interface Listing {
  photos: Map<string, Photo>
  complete: boolean
  errors: number
}

/** a line that says which step failed and with which code or name, never what it held */
function logFailure(step: string, code: unknown): void {
  console.error('[cron/r2-cleanup] a step failed', { step, code: typeof code === 'string' ? code : 'unknown' })
}

/** the photos by folder: the keys after `start` to the end of the bucket, then from its beginning up to `start`, each key once */
async function listPhotos(start: string): Promise<Listing> {
  const photos = new Map<string, Photo>()
  let after: string | null = start
  let wrapped = false
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { photos: listed, truncated, last } = await listPhotoPage(after)
    for (const { key, folder, ext, date } of listed) {
      if (wrapped && key > start) continue
      photos.set(folder, { ext, newest: Math.max(photos.get(folder)?.newest ?? 0, date) })
    }
    // more keys follow but none can be asked after the last one: the list cannot go on
    if (truncated && last === null) {
      logFailure('list', 'last_key')
      return { photos, complete: false, errors: 1 }
    }
    if (!wrapped && !truncated) {
      wrapped = true
      after = null
      continue
    }
    if (wrapped && (!truncated || (last as string) > start)) return { photos, complete: true, errors: 0 }
    after = last
  }
  return { photos, complete: false, errors: 0 }
}

/** the folders of the photos the rows of `listing_images` name on the media host, or null when the rows cannot all be read or none is seen */
async function usedFolders(): Promise<Set<string> | null> {
  const admin = createAdminClient()
  const used = new Set<string>()
  for (let from = 0; ; from += ROWS_PER_READ) {
    const { data, error } = await admin.from('listing_images').select('url').like('url', ON_MEDIA_HOST).order('id').range(from, from + ROWS_PER_READ - 1)
    if (error || !data || (from === 0 && data.length === 0)) {
      logFailure('rows', error?.code ?? 'no_rows_visible')
      return null
    }
    for (const row of data) {
      const parts = parseR2ListingPhotoUrl(row.url)
      if (parts) used.add(parts.folder)
    }
    if (data.length < ROWS_PER_READ) return used
  }
}

export async function GET(request: NextRequest) {
  const auth = verifyCronRequest(request)

  if (!auth.ok) return auth.response

  return monitorCronJob('r2-cleanup', () => run())
}

async function run() {
  let listing: Listing
  try {
    listing = await listPhotos(randomUUID())
  } catch (err) {
    logFailure('list', err instanceof Error ? err.name : 'threw')
    return NextResponse.json({ error: 'storage_unreadable' }, { status: 500 })
  }

  const counts = {
    scanned: listing.photos.size,
    unreferenced: 0,
    deleted: 0,
    kept: 0,
    errors: listing.errors,
    listingComplete: listing.complete,
    dryRun: process.env.CLOUDINARY_DELETE_MODE !== 'enabled',
  }

  const used = await usedFolders()
  if (!used) {
    counts.errors += 1
  } else {
    const now = Date.now()
    // a photo a row names is left out before the limit, so it never takes one of the places
    const unused = [...listing.photos].filter(([folder, photo]) => now - photo.newest > MIN_AGE_MS && !used.has(folder))
    counts.unreferenced = unused.length
    if (unused.length > 0) {
      const urls = unused.slice(0, MAX_DELETES).map(([folder, photo]) => publicUrl(`${folder}/full.${photo.ext}`))
      const summary = await deleteListingPhotos(urls, 'r2_unreferenced')
      counts.deleted = summary.removed
      counts.kept = summary.kept
      counts.dryRun = summary.dryRun
      counts.errors += summary.failed + (summary.purge !== 'not_run' && summary.purge.outcome === 'purge_failed' ? 1 : 0)
    }
  }

  console.info('[cron/r2-cleanup] complete (counts only)', counts)
  return NextResponse.json(counts)
}
