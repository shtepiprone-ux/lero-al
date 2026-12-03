/**
 * Task 1108 AC1: a deleted listing takes the links of its notifications, in the REAL development database (the trigger `listings_clear_notification_links` of
 * `supabase/sql_migrations/task1108/task1108.sql`), whoever deletes the row — here the service role, which no application check stands in front of.
 *  - SEC-1108-LINK-CLEAR: two notifications of a synthetic listing (the relative form and the absolute `/sq/` form the cron jobs wrote) have `link` null after the listing row is deleted;
 *  - SEC-1108-LINK-KEEP: in the same run a notification of another synthetic listing whose slug starts with the deleted slug (relative and absolute form), a saved-search link
 *    (`/listings?...`) and a link without a listing keep their links, and no notification row is deleted.
 * Needs task1108.sql applied by the owner (until then the CLEAR case fails: the database leaves the links as they were).
 * Synthetic rows only, every slug and title starting with the run prefix, so that `removeRun` and the CI sweep remove them.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> TURNSTILE_SECRET_KEY= npm run test:security-integration -- src/tests/integration/notificationListingLink.integration.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

const SITE = 'https://lero.al'

let run: Run
let owner: SyntheticUser
let deleted: { id: string; slug: string }
let longer: { id: string; slug: string }
const ids: Record<'relative' | 'absolute' | 'longerRelative' | 'longerAbsolute' | 'search' | 'cabinet', string> = {
  relative: '', absolute: '', longerRelative: '', longerAbsolute: '', search: '', cabinet: '',
}

async function notify(tag: string, link: string): Promise<string> {
  const row = await run.admin.from('notifications')
    .insert({ user_id: owner.id, type: 'marketing', title: `${run.RUN} ${tag}`, body: `${run.RUN} body`, link })
    .select('id').single()
  if (row.error || !row.data) throw new Error(`fixture: could not create the notification ${tag}`)
  return row.data.id as string
}
const linkOf = async (id: string) => {
  const row = await run.admin.from('notifications').select('id, link').eq('id', id).maybeSingle()
  expect(row.error, `the notification ${id} is read`).toBeNull()
  return row.data as { id: string; link: string | null } | null
}

beforeAll(async () => {
  run = createRun()
  owner = await run.makeUser('own')
  deleted = await run.makeListing(owner.id, 'active', 'a')
  longer = await run.makeListing(owner.id, 'active', 'a-b')   // its slug starts with the deleted one: `<RUN>-a-b` against `<RUN>-a`
  ids.relative = await notify('relative', `/listings/${deleted.slug}`)
  ids.absolute = await notify('absolute', `${SITE}/sq/listings/${deleted.slug}`)
  ids.longerRelative = await notify('longer-relative', `/listings/${longer.slug}`)
  ids.longerAbsolute = await notify('longer-absolute', `${SITE}/sq/listings/${longer.slug}`)
  ids.search = await notify('search', '/listings?city=tirane')
  ids.cabinet = await notify('cabinet', '/cabinet?tab=searches')
})

afterAll(async () => {
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

describe('listings_clear_notification_links (AC1)', () => {
  it('[SEC-1108-LINK-CLEAR] [SEC-1108-LINK-KEEP] deleting a listing clears only the links that name it, and deletes no notification', async () => {
    // before the deletion: every link is as written
    expect((await linkOf(ids.relative))?.link).toBe(`/listings/${deleted.slug}`)
    expect((await linkOf(ids.absolute))?.link).toBe(`${SITE}/sq/listings/${deleted.slug}`)

    const removed = await run.admin.from('listings').delete().eq('id', deleted.id)
    expect(removed.error, 'the listing is deleted').toBeNull()

    // CLEAR: both forms of the deleted listing's link are null; the rows stay
    expect(await linkOf(ids.relative), 'the relative link of the deleted listing').toEqual({ id: ids.relative, link: null })
    expect(await linkOf(ids.absolute), 'the absolute link of the deleted listing').toEqual({ id: ids.absolute, link: null })

    // KEEP: a longer slug that starts with the deleted one, the saved-search link and a link without a listing are untouched
    expect(await linkOf(ids.longerRelative), 'a listing whose slug starts with the deleted one (relative)').toEqual({ id: ids.longerRelative, link: `/listings/${longer.slug}` })
    expect(await linkOf(ids.longerAbsolute), 'a listing whose slug starts with the deleted one (absolute)').toEqual({ id: ids.longerAbsolute, link: `${SITE}/sq/listings/${longer.slug}` })
    expect(await linkOf(ids.search), 'the saved-search link').toEqual({ id: ids.search, link: '/listings?city=tirane' })
    expect(await linkOf(ids.cabinet), 'the cabinet link').toEqual({ id: ids.cabinet, link: '/cabinet?tab=searches' })

    const still = await run.admin.from('listings').select('id').eq('id', longer.id)
    expect(still.data?.length, 'the other listing is not deleted').toBe(1)
  })
})
