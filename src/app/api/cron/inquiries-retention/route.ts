/**
 * GET /api/cron/inquiries-retention — Task 1049 (O1049-1), daily `45 4 * * *` (vercel.json).
 *
 * A conversation of the Support or Sales page is deleted 180 days after its last message, of the customer or of staff, whatever its status, with its replies (`ON DELETE CASCADE`) and the files
 * of its folder in the private mail bucket. Then the folders of the bucket whose conversation is gone are emptied (a failed discard or a failed second emptying of Task 1048 leaves them).
 * In this order:
 *  1. The caller: `verifyCronRequest`. 2. The listing of the mail bucket: unreadable → 500 `storage_unreadable`, nothing is read or deleted. 3. The conversations whose row is 180 days old, oldest
 *  first, at most 1000 read. 4. For each, until 100 are deleted: a reply of the last 180 days keeps it (read for that one conversation right before its delete); the delete carries the status that
 *  was read, which an incoming answer changes first. 5. The folder of each conversation this run deleted; then the other folders whose newest file is over 24 hours old (a young folder without a row
 *  may be a mail being received) and whose row is absent in a read made after the listing, at most 100 — none when the read fails or the table shows no row. 6. One line and the answer: counts only.
 * The job is idempotent: a run that fails halfway leaves rows or folders the next run finds again. Vercel does not retry a failed run and may start one twice (/docs/cron-jobs/manage-cron-jobs).
 *
 * Authentication: Vercel injects Authorization: Bearer ${CRON_SECRET}; an unset secret refuses every call (401).
 */
import { NextRequest, NextResponse } from 'next/server'
import { monitorCronJob } from '@/lib/cron/monitorCronJob'
import { verifyCronRequest } from '@/lib/cron/verifyCronRequest'
import { createAdminClient } from '@/lib/supabase/admin'
import { deleteMailFolder, listMailFolders } from '@/lib/media/r2'

const DAY_MS = 86_400_000
const RETENTION_MS = 180 * DAY_MS
/** a folder without a row is touched only when its newest file is older than this: a mail puts its files first and its row after them */
const FOLDER_MIN_AGE_MS = 24 * 3_600_000
const READ_LIMIT = 1000
const MAX_DELETES = 100
const MAX_FOLDERS = 100
const IDS_PER_READ = 100

interface Counts {
  checked: number
  deleted: number
  foldersEmptied: number
  errors: number
  listingComplete: boolean
}

/** a line that says which step failed and with which code or name, never what it held */
function logFailure(step: string, code: unknown): void {
  console.error('[cron/inquiries-retention] a step failed', { step, code: typeof code === 'string' ? code : 'unknown' })
}

export async function GET(request: NextRequest) {
  const auth = verifyCronRequest(request)

  if (!auth.ok) return auth.response

  return monitorCronJob('inquiries-retention', () => run())
}

async function run() {
  let listing: Awaited<ReturnType<typeof listMailFolders>>
  try {
    listing = await listMailFolders()
  } catch (err) {
    logFailure('list', err instanceof Error ? err.name : 'threw')
    return NextResponse.json({ error: 'storage_unreadable' }, { status: 500 })
  }

  const counts: Counts = { checked: 0, deleted: 0, foldersEmptied: 0, errors: 0, listingComplete: listing.complete }
  const admin = createAdminClient()
  const now = Date.now()
  const cutoff = new Date(now - RETENTION_MS).toISOString()

  const { data: silent, error: readError } = await admin
    .from('contact_inquiries')
    .select('id, status')
    .lte('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(READ_LIMIT)
  if (readError || !silent) {
    logFailure('read', readError?.code)
    return NextResponse.json({ error: 'read_failed' }, { status: 500 })
  }

  const deletedIds = new Set<string>()
  for (const row of silent) {
    if (deletedIds.size >= MAX_DELETES) break
    counts.checked += 1
    const { data: recent, error: replyError } = await admin
      .from('contact_inquiry_replies')
      .select('id')
      .eq('inquiry_id', row.id)
      .gte('created_at', cutoff)
      .limit(1)
    if (replyError || !recent) {
      counts.errors += 1
      logFailure('replies', replyError?.code)
      continue
    }
    if (recent.length > 0) continue
    const { data: removed, error: deleteError } = await admin
      .from('contact_inquiries')
      .delete()
      .eq('id', row.id)
      .eq('status', row.status)
      .select('id')
    if (deleteError) {
      counts.errors += 1
      logFailure('delete', deleteError.code)
      continue
    }
    if (removed && removed.length > 0) {
      deletedIds.add(row.id)
      counts.deleted += 1
    }
  }

  /** one folder after another; a folder that fails is counted and the next one follows */
  async function empty(id: string): Promise<void> {
    try {
      await deleteMailFolder(id)
      counts.foldersEmptied += 1
    } catch (err) {
      counts.errors += 1
      logFailure('folder', err instanceof Error ? err.name : 'threw')
    }
  }

  // the database answered with the row of these conversations, so nothing more is asked about their folders
  for (const folder of listing.folders) {
    if (deletedIds.has(folder.id)) await empty(folder.id)
  }

  const candidates = listing.folders.filter((folder) => !deletedIds.has(folder.id) && now - folder.newest > FOLDER_MIN_AGE_MS)
  if (candidates.length > 0) {
    const orphans: string[] = []
    const { data: anyRow, error: probeError } = await admin.from('contact_inquiries').select('id').limit(1)
    if (probeError || !anyRow || anyRow.length === 0) {
      counts.errors += 1
      logFailure('rows', probeError?.code ?? 'no_rows_visible')
    } else {
      let readable = true
      for (let from = 0; from < candidates.length && orphans.length < MAX_FOLDERS; from += IDS_PER_READ) {
        const chunk = candidates.slice(from, from + IDS_PER_READ).map((folder) => folder.id)
        const { data: existing, error: existError } = await admin.from('contact_inquiries').select('id').in('id', chunk)
        if (existError || !existing) {
          readable = false
          counts.errors += 1
          logFailure('rows', existError?.code)
          break
        }
        const present = new Set(existing.map((row) => row.id))
        for (const id of chunk) if (!present.has(id)) orphans.push(id)
      }
      if (readable) for (const id of orphans.slice(0, MAX_FOLDERS)) await empty(id)
    }
  }

  console.info('[cron/inquiries-retention] complete (counts only)', counts)
  return NextResponse.json(counts)
}
