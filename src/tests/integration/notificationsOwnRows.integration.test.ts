/**
 * Real-boundary control for the notifications page (Task 993 AC2, authorization matrix row SEC-993-NOTIF-READ-DENY): the row security of `notifications`
 * (`auth.uid() = user_id` for SELECT and UPDATE, `supabase/catalog.json`) holds whatever id a caller names.
 *  - SEC-993-NOTIF-OWN-ALLOW: a signed-in person reads their own notification by its id (the page's `?id=` read) and finds it in their list;
 *  - SEC-993-NOTIF-READ-DENY: another signed-in person's session, naming that id, reads no row, finds it in no list and updates no row (the stored row stays unread);
 *    an anonymous client reads nothing.
 * Synthetic rows only (the run prefix is in every title), verified clean-up (`removeRun` deletes the run's notifications with its users).
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/tests/integration/notificationsOwnRows.integration.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRun, type Run, type SyntheticUser } from '@/tests/integration/fixtures'

let run: Run
let owner: SyntheticUser
let stranger: SyntheticUser
let ownerNotificationId: string
let strangerNotificationId: string

const COLUMNS = 'id, user_id, type, title, body, link, is_read, created_at, template_id, template_params'

beforeAll(async () => {
  run = createRun()
  owner = await run.makeUser('notif-owner', { role: 'user' })
  stranger = await run.makeUser('notif-stranger', { role: 'user' })
  const rows = await run.admin.from('notifications')
    .insert([
      { user_id: owner.id, type: 'marketing', title: `${run.RUN} owner notification`, body: `${run.RUN} owner body`, is_read: false },
      { user_id: stranger.id, type: 'marketing', title: `${run.RUN} stranger notification`, body: `${run.RUN} stranger body`, is_read: false },
    ])
    .select('id, user_id')
  if (rows.error || !rows.data || rows.data.length !== 2) throw new Error('fixture: could not create the synthetic notifications')
  ownerNotificationId = rows.data.find(row => row.user_id === owner.id)!.id
  strangerNotificationId = rows.data.find(row => row.user_id === stranger.id)!.id
})
afterAll(async () => {
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

const isRead = async (id: string) => (await run.admin.from('notifications').select('is_read').eq('id', id).single()).data?.is_read

describe('notifications — own rows', () => {
  it('[SEC-993-NOTIF-OWN-ALLOW] a signed-in person reads their own notification by id and finds it in their list', async () => {
    const byId = await owner.client.from('notifications').select(COLUMNS).eq('id', ownerNotificationId).maybeSingle()
    expect(byId.error).toBeNull()
    expect(byId.data?.id).toBe(ownerNotificationId)
    const list = await owner.client.from('notifications').select(COLUMNS, { count: 'exact' }).order('created_at', { ascending: false }).range(0, 19)
    expect(list.error).toBeNull()
    expect((list.data ?? []).map(row => row.id)).toContain(ownerNotificationId)
    expect((list.data ?? []).every(row => row.user_id === owner.id)).toBe(true)
  })

  it('[SEC-993-NOTIF-READ-DENY] another person\'s session naming the id reads no row and finds it in no list', async () => {
    const byId = await stranger.client.from('notifications').select(COLUMNS).eq('id', ownerNotificationId).maybeSingle()
    expect(byId.error).toBeNull()
    expect(byId.data).toBeNull()
    const list = await stranger.client.from('notifications').select(COLUMNS, { count: 'exact' }).order('created_at', { ascending: false }).range(0, 19)
    expect(list.error).toBeNull()
    expect((list.data ?? []).map(row => row.id)).not.toContain(ownerNotificationId)
    expect((list.data ?? []).map(row => row.id)).toContain(strangerNotificationId)
    expect((list.data ?? []).every(row => row.user_id === stranger.id)).toBe(true)
  })

  it('[SEC-993-NOTIF-READ-DENY] another person\'s session updates no row of the owner\'s notification by its id; the stored row stays unread', async () => {
    const update = await stranger.client.from('notifications').update({ is_read: true }).eq('id', ownerNotificationId).eq('is_read', false).select('id')
    expect(update.error).toBeNull()
    expect(update.data).toEqual([])
    expect(await isRead(ownerNotificationId)).toBe(false)
  })

  it('[SEC-993-NOTIF-READ-DENY] an anonymous client reads nothing of either row', async () => {
    const anonymous = run.anonymousClient()
    const rows = await anonymous.from('notifications').select('id').in('id', [ownerNotificationId, strangerNotificationId])
    expect(rows.data ?? []).toEqual([])
  })

  it('[SEC-993-NOTIF-OWN-ALLOW] the owner marks their own notification read (the pane\'s mark), and only that row changes', async () => {
    const update = await owner.client.from('notifications').update({ is_read: true }).eq('id', ownerNotificationId).eq('is_read', false).select('id')
    expect(update.error).toBeNull()
    expect(update.data).toHaveLength(1)
    expect(await isRead(ownerNotificationId)).toBe(true)
    expect(await isRead(strangerNotificationId)).toBe(false)
  })
})
