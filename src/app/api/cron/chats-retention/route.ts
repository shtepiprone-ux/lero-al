/**
 * GET /api/cron/chats-retention — Task 1239 (O1234-4, O1234-12, O1234-13), daily `15 5 * * *` (vercel.json).
 *
 * A chat is deleted for good six calendar months after its last activity, unless its arbitration is unfinished, with its messages, files, arbitrations, staff log and bell entries, and the files
 * of its folder in the private mail bucket. Then the folders of chats that are gone are emptied (a failed emptying of an earlier run, or a file stored for a chat that was never written).
 * In this order:
 *  1. The caller: `verifyCronRequest`. 2. The listing of the chats' folders: unreadable → 500 `storage_unreadable`, nothing is read or deleted. 3. `chats_expired_delete`, which picks and deletes
 *  the due chats in one statement, 100 a call, until it returns fewer, at most 3 calls; a failed call ends the calls. 4. The folder of each chat this run deleted with files. 5. The other listed
 *  folders whose newest file is over 24 hours old (the first file of a new chat is stored before its chat) and whose chat is absent in a read made after the listing, at most 100 — none when the
 *  read fails or the table shows no row. 6. One line and the answer: counts only.
 * The job is idempotent: a run that fails halfway leaves chats or folders the next run finds again. Vercel does not retry a failed run and may start one twice (/docs/cron-jobs/manage-cron-jobs).
 *
 * Authentication: Vercel injects Authorization: Bearer ${CRON_SECRET}; an unset secret refuses every call (401).
 */
import { NextRequest, NextResponse } from 'next/server'
import { monitorCronJob } from '@/lib/cron/monitorCronJob'
import { verifyCronRequest } from '@/lib/cron/verifyCronRequest'
import { createAdminClient } from '@/lib/supabase/admin'
import { deleteChatFolder, listChatFolders } from '@/lib/media/r2'

const DELETE_LIMIT = 100
const DELETE_CALLS = 3
/** a folder without a chat is touched only when its newest file is older than this: a new chat's first file is stored before the chat */
const FOLDER_MIN_AGE_MS = 24 * 3_600_000
const MAX_FOLDERS = 100
const IDS_PER_READ = 100

interface DeletedChat {
  chat_id: string
  had_files: boolean
}

interface Counts {
  deleted: number
  foldersEmptied: number
  errors: number
  listingComplete: boolean
}

/** a line that says which step failed and with which code or name, never what it held */
function logFailure(step: string, code: unknown): void {
  console.error('[cron/chats-retention] a step failed', { step, code: typeof code === 'string' ? code : 'unknown' })
}

export async function GET(request: NextRequest) {
  const auth = verifyCronRequest(request)

  if (!auth.ok) return auth.response

  return monitorCronJob('chats-retention', () => run())
}

async function run() {
  let listing: Awaited<ReturnType<typeof listChatFolders>>
  try {
    listing = await listChatFolders()
  } catch (err) {
    logFailure('list', err instanceof Error ? err.name : 'threw')
    return NextResponse.json({ error: 'storage_unreadable' }, { status: 500 })
  }

  const counts: Counts = { deleted: 0, foldersEmptied: 0, errors: 0, listingComplete: listing.complete }
  const admin = createAdminClient()
  const now = Date.now()

  const withFiles = new Set<string>()
  for (let call = 0; call < DELETE_CALLS; call += 1) {
    const { data, error } = await admin.rpc('chats_expired_delete', { p_limit: DELETE_LIMIT })
    if (error || !data) {
      counts.errors += 1
      logFailure('delete', error?.code)
      break
    }
    const deleted = data as DeletedChat[]
    counts.deleted += deleted.length
    for (const chat of deleted) if (chat.had_files) withFiles.add(chat.chat_id)
    if (deleted.length < DELETE_LIMIT) break
  }

  /** one folder after another; a folder that fails is counted and the next one follows */
  async function empty(id: string): Promise<void> {
    try {
      await deleteChatFolder(id)
      counts.foldersEmptied += 1
    } catch (err) {
      counts.errors += 1
      logFailure('folder', err instanceof Error ? err.name : 'threw')
    }
  }

  // the function answered that these chats are deleted and had files, so nothing more is asked about their folders
  for (const id of withFiles) await empty(id)

  const candidates = listing.folders.filter((folder) => !withFiles.has(folder.id) && now - folder.newest > FOLDER_MIN_AGE_MS)
  if (candidates.length > 0) {
    const orphans: string[] = []
    const { data: anyRow, error: probeError } = await admin.from('chats').select('id').limit(1)
    if (probeError || !anyRow || anyRow.length === 0) {
      counts.errors += 1
      logFailure('rows', probeError?.code ?? 'no_rows_visible')
    } else {
      let readable = true
      for (let from = 0; from < candidates.length && orphans.length < MAX_FOLDERS; from += IDS_PER_READ) {
        const chunk = candidates.slice(from, from + IDS_PER_READ).map((folder) => folder.id)
        const { data: existing, error: existError } = await admin.from('chats').select('id').in('id', chunk)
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

  console.info('[cron/chats-retention] complete (counts only)', counts)
  return NextResponse.json(counts)
}
