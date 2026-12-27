import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { Box } from '@mantine/core'
import { MantinePageHeaderWithActions } from '@/design-system/mantine/patterns/MantinePageHeaderWithActions'
import { isAppLocale } from '@/i18n/uiLocale'
import { requireViewer } from '@/lib/auth/requireViewer'
import { createClient } from '@/lib/supabase/server'
import { getListingAccessState } from '@/modules/listings/lib/listingAccessState'
import { NotificationsPageView } from '@/modules/notifications/components/NotificationsPageView'
import { listingSlugOfHref, notificationHref } from '@/modules/notifications/lib/notificationHref'
import type { Notification } from '@/types/database'

interface Props {
  params:       Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const PER_PAGE = 20
// The columns of the drawer's read (`useNotifications.ts`), so both show the same row.
const COLUMNS = 'id, user_id, type, title, body, link, is_read, created_at, template_id, template_params'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function generateMetadata({ params }: Pick<Props, 'params'>) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'notifications' })
  return { title: `${t('page_title')} | Lero.al` }
}

export default async function NotificationsPage({ params, searchParams }: Props) {
  const { locale } = await params
  if (!isAppLocale(locale)) notFound()   // the redirect below is built from it
  const sp = await searchParams

  // Before any read (Task 993, T2): a guest is sent to sign-in; a failed lookup of the account is neither a guest nor a viewer, so nothing is read.
  const viewer = await requireViewer()
  if (!viewer.ok && viewer.reason === 'unauthenticated') redirect(`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/notifications`)}&session=lost`)

  const t = await getTranslations({ locale, namespace: 'notifications' })
  const heading = <MantinePageHeaderWithActions title={t('page_title')} />
  const frame = (content: ReactNode) => <Box className="container-wide" py="xl">{heading}{content}</Box>

  if (!viewer.ok) {
    return frame(<NotificationsPageView failed notifications={[]} total={0} page={1} perPage={PER_PAGE} idGiven={false} selected={null} now={new Date().toISOString()} />)
  }

  // A `?page=` whose first row index is not a safe integer is not a page number (Task 993 Revision 1 F5): it would build an unusable range.
  const rawPage = sp.page
  const parsedPage = typeof rawPage === 'string' && /^\d+$/.test(rawPage) ? parseInt(rawPage, 10) : 1
  const page = Number.isSafeInteger(parsedPage * PER_PAGE) ? Math.max(1, parsedPage) : 1
  const idGiven = sp.id !== undefined
  const id = typeof sp.id === 'string' && UUID.test(sp.id) ? sp.id : null

  // Both reads go through the viewer's own session, under the row security of `notifications` (`auth.uid() = user_id`): an id that is not theirs returns no row.
  const supabase = await createClient()
  const from = (page - 1) * PER_PAGE
  const [list, row] = await Promise.all([
    supabase
      .from('notifications')
      .select(COLUMNS, { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, from + PER_PAGE - 1),
    id
      ? supabase.from('notifications').select(COLUMNS).eq('id', id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  // One time for the server's markup and the browser (Task 1237 R1-4). Read after the rows, so a row stored while they were read is not later than it.
  const now = new Date().toISOString()

  // PostgREST answers 416 `PGRST103` for a range past the last row (a stale or edited link): not a failure. Back to the first page, keeping a valid `id`; on the first page
  // the same address would loop, so there it is a failed read like any other.
  if (list.error?.code === 'PGRST103' && page > 1) {
    redirect(`/${locale}/notifications${id ? `?id=${encodeURIComponent(id)}` : ''}`)
  }
  if (list.error) {
    console.error('[notifications] page read failed', list.error)
    return frame(<NotificationsPageView failed notifications={[]} total={0} page={page} perPage={PER_PAGE} idGiven={idGiven} selected={null} now={now} />)
  }
  if (row.error) console.error('[notifications] page row read failed', row.error)

  const selected = row.error ? null : (row.data as Notification | null)
  // Task 1108: only for the selected row, and only when its link names a listing: does that listing still exist? The slug comes from the viewer's own row, read under row security;
  // `getListingAccessState` answers `missing` for a failed read too, so the pane never offers a link it could not check. It returns no listing field: one boolean reaches the view.
  const listingSlug = selected ? listingSlugOfHref(notificationHref(selected.link, locale)) : null
  const selectedLinkGone = listingSlug !== null && (await getListingAccessState(listingSlug)) === 'missing'

  return frame(
    <NotificationsPageView
      failed={false}
      notifications={(list.data ?? []) as Notification[]}
      total={list.count ?? 0}
      page={page}
      perPage={PER_PAGE}
      idGiven={idGiven}
      selected={selected}
      selectedLinkGone={selectedLinkGone}
      now={now}
    />,
  )
}
