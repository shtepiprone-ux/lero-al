import { getTranslations } from 'next-intl/server'
import { requireStaffPage } from '@/lib/auth/staff'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAdminLocale } from '@/lib/admin/getAdminLocale'
import { AdminPageHeader } from '@/components/admin/AdminPageHeader'
import { AdminPageFrame } from '@/components/admin/AdminPageFrame'
import { AdminLocationsManager, type Location } from '@/components/admin/AdminLocationsManager'
import { orContains } from '@/lib/postgrest/escape'

/** `main`'s 200 rows, now a page: the rest are reached by `?page=` and `?q=` (owner O1152-16, Task 1152 Revision 1: 216 locations, 16 never listed). */
const PER_PAGE = 200

// Task 988: the tab title is the page heading in the admin language; the viewer is checked first, as in the page (Task 923 R68 (a))
export async function generateMetadata() {
  await requireStaffPage({ page: 'page.locations' })
  await getAdminLocale()
  const t = await getTranslations('admin.pages')
  return { title: `${t('locations_title')} — Admin` }
}

export default async function AdminLocationsPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | undefined>> }) {
  // Task 923 R68 (a): the viewer is checked before the first read of any kind: the layout is not a guard for the page below it
  await requireStaffPage({ page: 'page.locations' })
  await getAdminLocale()
  const t = await getTranslations('admin.pages')
  const sp = await searchParams
  const type = sp.type ?? ''
  // The raw search text goes back to the field (with its spaces, as `/admin/listings`); the trimmed one is searched, kept a value of the filter (S8).
  const q = sp.q ?? ''
  const qTrimmed = q.trim()
  const page = Math.max(1, Math.trunc(Number(sp.page)) || 1)
  const from = (page - 1) * PER_PAGE

  const db = createAdminClient()
  let query = db
    .from('locations')
    .select('id, name_al, name_en, name_uk, name_it, type, slug, parent_id, image_url, is_featured, display_order', { count: 'exact' })
    .order('type').order('name_al').range(from, from + PER_PAGE - 1)

  if (type) query = query.eq('type', type)
  if (qTrimmed) query = query.or(orContains(['name_al', 'name_en', 'name_uk', 'name_it'], qTrimmed))

  const { data: locations, count } = await query

  const { data: parents } = await db
    .from('locations')
    .select('id, name_al, type')
    .in('type', ['region', 'city'])
    .order('name_al')

  return (
    <AdminPageFrame>
      <AdminPageHeader title={t('locations_title')} subtitle={t('locations_subtitle', { count: count ?? 0 })} />
      <AdminLocationsManager
        locations={(locations ?? []) as Location[]}
        parents={(parents ?? []) as Location[]}
        activeType={type}
        searchQuery={q}
        page={page}
        total={count ?? 0}
        perPage={PER_PAGE}
      />
    </AdminPageFrame>
  )
}
