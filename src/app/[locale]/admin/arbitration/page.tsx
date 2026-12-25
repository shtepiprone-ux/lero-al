import { getTranslations } from 'next-intl/server'
import { requireStaffPage } from '@/lib/auth/staff'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAdminLocale } from '@/lib/admin/getAdminLocale'
import { AdminPageHeader } from '@/components/admin/AdminPageHeader'
import { AdminPageFrame } from '@/components/admin/AdminPageFrame'
import { AdminArbitrationManager, type ArbitrationRow } from '@/components/admin/AdminArbitrationManager'
import type { ArbitrationStatusValue } from '@/design-system/mantine/badgeTones'

interface ReadRow {
  id: string
  chat_id: string
  status: ArbitrationStatusValue
  started_by: string | null
  created_at: string
  chat: { listing_title: string; owner_id: string | null; visitor_id: string | null; owner: { name: string | null } | null; visitor: { name: string | null } | null } | null
}

export async function generateMetadata() {
  await requireStaffPage({ page: 'page.arbitration' })
  await getAdminLocale()
  const t = await getTranslations('admin.pages')
  return { title: `${t('arbitration_title')} — Admin` }
}

export default async function AdminArbitrationPage() {
  // the viewer is checked before the first read of any kind: the layout is not a guard for the page below it
  await requireStaffPage({ page: 'page.arbitration' })
  const locale = await getAdminLocale()
  const t = await getTranslations('admin.pages')

  // the list holds no reason, no decision and no message: opening one reads those through `openArbitrationChat`, which records the read
  const { data, count, error } = await createAdminClient()
    .from('chat_arbitrations')
    .select(
      'id, chat_id, status, started_by, created_at, chat:chats(listing_title, owner_id, visitor_id, owner:users!chats_owner_id_fkey(name), visitor:users!chats_visitor_id_fkey(name))',
      { count: 'exact' }
    )
    .order('created_at', { ascending: false })
    .limit(200)
  // a failed read is never an empty list
  if (error || !data) {
    console.error('[admin-arbitration]', { outcome: 'list_read_failed' })
    throw new Error('arbitration_list_read_failed')
  }

  const rows: ArbitrationRow[] = (data as unknown as ReadRow[]).map((item) => ({
    id: item.id,
    chatId: item.chat_id,
    status: item.status,
    listingTitle: item.chat?.listing_title ?? '—',
    visitorName: item.chat?.visitor?.name ?? null,
    ownerName: item.chat?.owner?.name ?? null,
    startedBy: item.started_by === null ? null : item.started_by === item.chat?.visitor_id ? 'visitor' : item.started_by === item.chat?.owner_id ? 'owner' : null,
    createdAt: item.created_at,
  }))

  return (
    <AdminPageFrame>
      <AdminPageHeader title={t('arbitration_title')} subtitle={t('arbitration_subtitle', { count: count ?? 0 })} />
      <AdminArbitrationManager rows={rows} locale={locale} now={new Date().toISOString()} />
    </AdminPageFrame>
  )
}
